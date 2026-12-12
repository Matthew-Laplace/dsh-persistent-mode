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

export const name = 'persistent-mode'

export const inject = ['agents', 'tools']

export const Config = z.object({
  defaultMaxRounds: z.number().default(50).description('Round cap for persistent_start calls that omit max_rounds.'),
  defaultMaxMinutes: z.number().default(120).description('Wall-clock cap for persistent_start calls that omit max_minutes.'),
  maxConsecutiveErrors: z.number().default(3).description('Pause the run after this many consecutive failed rounds.'),
})

const SOURCE_KIND = 'persistent'

export function apply(ctx, config) {
  /** Per-agent run state. Process-local; a restarted Host starts with no active run. */
  const states = new Map()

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
    if (state.status !== 'active' || state.inflight !== undefined) return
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
    try {
      agent.followup(message)
    } catch (error) {
      ctx.logger?.warn(`persistent-mode: could not queue round ${round}: ${error instanceof Error ? error.message : String(error)}`)
      settle(state, 'paused', 'queue-failed')
      return
    }
    state.inflight = { messageId: message.id, round }
    state.rounds = round
  }

  /** Require a direct human message in the current open turn. */
  function requireHumanTurn(agent) {
    if (agent.status !== 'running' || ctx.agents.currentInitiator() !== agent) {
      throw new Error('persistent_start requires the calling agent inside its active turn')
    }
    const boundary = ctx.agents.turnBoundaryOf(agent.session)
    if (boundary.openTurnStartSeq === null) throw new Error('persistent_start requires an open turn')
    const events = agent.session.snapshotEvents()
    for (let seq = boundary.openTurnStartSeq + 1; seq < events.length; seq += 1) {
      const event = events[seq]
      if (event !== undefined && event.type === 'user/message' && event.data.source.kind === 'user') return
    }
    throw new Error('persistent_start requires a direct human message in the current turn')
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
        'Start persistent mode for the current session: after every turn, keep working toward one objective in new turns until the model finishes or stops, or the round/time budget runs out. Requires the user to ask for continuous work in the current turn. Only one run may be active.',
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
      },
      output: jsonOutput,
      execute(args, exec) {
        const agent = requireAgent(exec)
        const state = stateFor(agent)
        if (state.status === 'active') throw new Error('persistent mode is already active; call persistent_status or persistent_stop first')
        requireHumanTurn(agent)
        state.objective = args.objective
        state.status = 'active'
        state.rounds = 0
        state.maxRounds = args.max_rounds ?? config.defaultMaxRounds
        state.maxMinutes = args.max_minutes ?? config.defaultMaxMinutes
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
        if (state.status !== 'active') throw new Error('no active persistent run to finish')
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
        if (state.status !== 'active') throw new Error('no active persistent run to stop')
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
      if (state === undefined) return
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

    ctx.on('agent/inbox/discarded', ({ agent, message }) => {
      const state = states.get(agent)
      if (state?.inflight?.messageId === message.id) state.inflight = undefined
    })

    ctx.on('agent/disposed', ({ agent }) => {
      states.delete(agent)
    })
  })
}
