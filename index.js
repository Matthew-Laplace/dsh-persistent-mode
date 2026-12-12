/**
 * Persistent mode for DeepSeek Harness.
 *
 * The model can open one run toward an objective. While the run is active and the
 * agent is idle, this plugin queues one continuation turn after another until the
 * model finishes, stops, or the configured budget runs out.
 *
 * @module dsh-persistent-mode
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { nextRoundDecision, renderRoundPrompt, renderStatus } from './lib/state.js'
import { runTeam, teamGuard, teamRuntime } from './lib/team.js'
import { rest, withActivity } from './lib/activity.js'

export const name = 'persistent-mode'

export const inject = ['agents', 'tools']

export const Config = z.object({
  defaultMaxRounds: z.number().step(1).min(1).default(50).description('Round cap for persistent_start calls that omit max_rounds.'),
  defaultMaxMinutes: z.number().min(0.001).default(120).description('Wall-clock cap for persistent_start calls that omit max_minutes.'),
  maxConsecutiveErrors: z.number().step(1).min(1).default(3).description('Pause the run after this many consecutive failed rounds.'),
  maxParallelAgents: z.number().step(1).min(1).default(4).description('Maximum simultaneous read-only specialists per batch.'),
})

const SOURCE_KIND = 'persistent'

export function apply(ctx, config) {
  /** Per-agent run state. Process-local; a restarted Host starts with no active run. */
  const states = new Map()
  const workers = new Map()
  ctx.tools.guard(exec => teamGuard(workers, exec))

  function stateFor(agent) {
    let state = states.get(agent)
    if (state === undefined) {
      state = {
        agent,
        objective: '',
        status: 'idle',
        rounds: 0,
        maxRounds: config.defaultMaxRounds,
        maxMinutes: config.defaultMaxMinutes,
        maxConsecutiveErrors: config.maxConsecutiveErrors,
        startedAt: 0,
        consecutiveErrors: 0,
        reason: undefined,
        inflight: undefined,
      }
      states.set(agent, state)
    }
    return state
  }

  function settle(state, status, reason) {
    state.status = status
    state.reason = reason
    state.inflight = undefined
    state.activity?.controller.abort()
  }

  function live(state) {
    return ctx.agents.get(state.agent.id) === state.agent
  }

  /** Queue one continuation turn when every condition still holds. */
  function drive(state) {
    if (!live(state)) {
      states.delete(state.agent)
      return
    }
    const agent = state.agent
    if (state.status !== 'active' || state.inflight !== undefined || state.activity) return
    if (agent.status !== 'idle') return
    if (agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0) return

    const round = state.rounds + 1
    const decision = nextRoundDecision(state, round)
    if (decision !== undefined) {
      settle(state, 'paused', decision)
      return
    }

    const message = createUserMessage({
      content: renderRoundPrompt(state, round),
      source: { kind: SOURCE_KIND, round },
    })
    state.inflight = { messageId: message.id, round }
    state.rounds = round
    try {
      agent.followup(message)
    } catch (error) {
      state.rounds -= 1
      ctx.logger?.warn(`persistent-mode: could not queue round ${round}: ${error instanceof Error ? error.message : String(error)}`)
      settle(state, 'paused', 'queue-failed')
      return
    }
  }

  /** Require a direct human message in the current open turn. */
  function requireHumanTurn(agent) {
    if (agent.session.header.delegationDepth > 0 || agent.options.subagentDepth > 0) {
      throw new Error('Only the lead can start or resume persistent mode')
    }
    if (agent.status !== 'running' || ctx.agents.currentInitiator() !== agent) {
      throw new Error('Requires the calling agent inside its active turn')
    }
    const boundary = ctx.agents.turnBoundaryOf(agent.session)
    if (boundary.openTurnStartSeq === null) throw new Error('Requires an open turn')
    const events = agent.session.snapshotEvents()
    for (let seq = boundary.openTurnStartSeq + 1; seq < events.length; seq += 1) {
      const event = events[seq]
      if (event !== undefined && event.type === 'user/message' && event.data.source.kind === 'user') return
    }
    throw new Error('Requires a direct human message in the current turn')
  }

  function requireAgent(exec) {
    const agent = exec.agent
    if (agent === undefined) throw new Error('persistent mode tools require a calling agent')
    if (ctx.agents.get(agent.id) !== agent) throw new Error('persistent mode tools require the live calling agent')
    stateFor(agent)
    return agent
  }

  const jsonOutput = {
    schema: { type: 'string' },
    render: (_args, value) => [{ type: 'text', text: value }],
  }

  ctx.tools.register(
    defineTool({
      name: 'persistent_start',
      description:
        'Start continuous work only on a direct user request. Continue across idle turns until verified, stopped or out of budget. Set max_agents only for explicitly requested team work. The lead owns all changes and verification.',
      parameters: {
        objective: {
          type: 'string',
          required: true,
          description: 'The concrete end state to reach. Include acceptance evidence the rounds must produce.',
        },
        max_rounds: {
          type: 'number',
          description: 'Round cap. Defaults to the profile setting; use a small number for exploratory work.',
        },
        max_minutes: {
          type: 'number',
          description: 'Wall-clock cap in minutes. Defaults to the profile setting.',
        },
        max_agents: {
          type: 'integer',
          description: 'Total persistent_team worker attempts for this run. Omit or set 0 for solo work. Reserve an attempt for independent review if requested.',
        },
      },
      output: jsonOutput,
      execute(args, exec) {
        const agent = requireAgent(exec)
        const state = stateFor(agent)
        if (state.status === 'active' || state.activity) throw new Error('A persistent run is already active')
        requireHumanTurn(agent)
        const rounds = args.max_rounds ?? config.defaultMaxRounds
        const minutes = args.max_minutes ?? config.defaultMaxMinutes
        const agents = args.max_agents ?? 0
        if (!args.objective.trim()) throw new Error('An objective is required')
        if (!Number.isSafeInteger(rounds) || rounds < 1 || !(minutes > 0) || !Number.isFinite(minutes * 60000) ||
            !Number.isSafeInteger(agents) || agents < 0) throw new Error('Invalid persistent budget')
        if (agents) teamRuntime(ctx, exec)
        state.objective = args.objective
        state.status = 'active'
        state.rounds = 0
        state.maxRounds = rounds
        state.maxMinutes = minutes
        state.maxAgents = agents
        state.agentsUsed = 0
        state.maxParallelAgents = config.maxParallelAgents
        state.lastBatch = undefined
        state.startedAt = Date.now()
        state.consecutiveErrors = 0
        state.reason = undefined
        state.inflight = undefined
        return renderStatus(state)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_team',
      description:
        'Run independent read-only specialists concurrently in an opted-in persistent run. Include paths and scope in each assignment. Waits for all results. Check failures and verify evidence yourself. Use a fresh reviewer after changes. Do not poll or duplicate the assignments.',
      parameters: {
        tasks: {
          type: 'array', required: true, description: 'One assignment per role, within the reported parallel and total budgets.',
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              role: { type: 'string', required: true, description: 'Distinct specialist or reviewer label.' },
              task: { type: 'string', required: true, description: 'Self-contained read-only scope, question and evidence required.' },
            },
          },
        },
      },
      output: jsonOutput,
      async execute({ tasks }, exec) {
        const state = stateFor(requireAgent(exec))
        if (!state.maxAgents) throw new Error('Team work was not enabled at start')
        const runtime = teamRuntime(ctx, exec)
        const batch = await withActivity(state, 'team', exec.signal,
          signal => runTeam(runtime, state, tasks, workers, signal))
        if (batch.reports.some(r => r.cleanup_failed)) settle(state, 'paused', 'worker-cleanup-failed')
        return JSON.stringify(batch)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_wait',
      description: 'Rest before rechecking external work. Wakes on inbox input or timer. No model polling. Check the actual job again afterwards.',
      parameters: {
        seconds: { type: 'integer', required: true, description: 'Positive seconds to wait within the run budget.' },
        reason: { type: 'string', required: true, description: 'What is pending and what to check next.' },
      },
      output: jsonOutput,
      async execute({ seconds, reason }, exec) {
        const agent = requireAgent(exec)
        return JSON.stringify(await withActivity(stateFor(agent), 'waiting', exec.signal,
          (signal, activity) => rest(agent, seconds, reason, signal, activity)))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_pause',
      description: 'Pause automatic rounds without discarding the objective. The wall clock keeps running.',
      parameters: { reason: { type: 'string', required: true, description: 'Why pause and where to resume.' } },
      output: jsonOutput,
      execute({ reason }, exec) {
        const state = stateFor(requireAgent(exec))
        if (state.status !== 'active' || !reason.trim()) throw new Error('Requires an active run and a reason')
        settle(state, 'paused', reason)
        return renderStatus(state)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_resume',
      description: 'Resume a paused run on direct human request. Preserve the original objective and remaining budgets.',
      parameters: {},
      output: jsonOutput,
      execute(_args, exec) {
        const agent = requireAgent(exec)
        requireHumanTurn(agent)
        const state = stateFor(agent)
        if (state.status !== 'paused' || state.activity) throw new Error('Requires a paused run')
        if (state.rounds >= state.maxRounds || Date.now() >= state.startedAt + state.maxMinutes * 60000) {
          throw new Error('Budget exhausted. Request a new run from the user.')
        }
        state.status = 'active'
        state.consecutiveErrors = 0
        state.reason = undefined
        return renderStatus(state)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_status',
      description: 'Read the persistent mode run for this session: status, objective, round progress, and remaining budget.',
      parameters: {},
      output: jsonOutput,
      execute(_args, exec) {
        return renderStatus(states.get(requireAgent(exec)))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_finish',
      description:
        'End the active persistent run because the objective is achieved and verified. Report evidence in the summary. The run stops after the current turn.',
      parameters: {
        summary: { type: 'string', required: true, description: 'What was achieved and how it was verified.' },
      },
      output: jsonOutput,
      execute(args, exec) {
        const state = stateFor(requireAgent(exec))
        if (state.status !== 'active' || state.activity || !args.summary.trim()) {
          throw new Error('Finishing requires an active run, no pending activity and a verification summary')
        }
        settle(state, 'done', `finished: ${args.summary}`)
        return renderStatus(state)
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'persistent_stop',
      description:
        'Stop the active persistent run without claiming the objective is complete, for example when a decision needs the user or the remaining work is out of scope.',
      parameters: {
        reason: { type: 'string', required: true, description: 'Why the run stops and what the user must decide or do next.' },
      },
      output: jsonOutput,
      execute(args, exec) {
        const state = stateFor(requireAgent(exec))
        if (!['active', 'paused'].includes(state.status)) throw new Error('no persistent run to stop')
        settle(state, 'stopped', args.reason)
        return renderStatus(state)
      },
    }),
  )

  ctx.effect(function* () {
    ctx.on('agent/status', ({ agent, status }) => {
      if (status !== 'idle') return
      const state = states.get(agent)
      if (state !== undefined) drive(state)
    })

    ctx.on('session/event', (session, event) => {
      if (event.type !== 'turn/end') return
      const agent = ctx.agents.get(session.id)
      if (agent === undefined) return
      const state = states.get(agent)
      if (state?.status !== 'active') return
      state.inflight = undefined

      const kind = event.data.reason.kind
      if (kind === 'error') {
        state.consecutiveErrors += 1
        if (state.consecutiveErrors >= config.maxConsecutiveErrors) settle(state, 'paused', 'error')
        return
      }
      state.consecutiveErrors = 0
      if (kind === 'max-tokens') settle(state, 'paused', 'max-tokens')
      else if (kind === 'aborted') settle(state, 'paused', 'cancelled')
    })

    ctx.on('agent/inbox/inserted', ({ agent }) => {
      states.get(agent)?.activity?.wake?.()
    })

    ctx.on('agent/inbox/discarded', ({ agent, message }) => {
      const state = states.get(agent)
      if (state?.inflight?.messageId === message.id) settle(state, 'paused', 'discarded')
    })

    ctx.on('agent/disposed', ({ agent }) => {
      states.get(agent)?.activity?.controller.abort()
      states.delete(agent)
    })

    yield () => {
      for (const state of states.values()) state.activity?.controller.abort()
      states.clear()
    }
  })
}
