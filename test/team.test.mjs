import test from 'node:test'
import assert from 'node:assert/strict'
import { runTeam, teamGuard, teamRuntime } from '../lib/team.js'
import { withActivity, rest } from '../lib/activity.js'
import { renderStatus, renderRoundPrompt } from '../lib/state.js'

const tasks = [{ role: 'design', task: 'Inspect design' }, { role: 'review', task: 'Find a counterexample' }]
const fresh = () => ({
  agent: { inbox: { nextTurn: [], nextStep: [] } }, objective: 'Check design',
  status: 'active', startedAt: Date.now(), maxMinutes: 1, maxRounds: 5,
  rounds: 1, agentsUsed: 0, maxAgents: 3, maxParallelAgents: 2,
})
const controller = () => new AbortController()
const completed = text => ({ stopReason: 'completed', output: [{ type: 'text', text }] })

test('two concurrent children return in assignment order without polluting later prompts', async () => {
  const state = fresh()
  const children = new Map()
  const calls = []
  const disposed = []
  const runtime = {
    async startActivation(spec) {
      const { promise, resolve } = Promise.withResolvers()
      calls.push({ spec, resolve })
      return { name: spec.label, result: promise, dispose() { disposed.push(spec.label) } }
    },
  }
  const result = runTeam(runtime, state, tasks, children, controller().signal)
  assert.equal(calls.length, 2)
  assert.equal(children.size, 2)
  for (const { spec } of calls) {
    assert.equal(spec.parent, state.agent)
    assert.equal(spec.delivery, 'caller')
    assert.equal(spec.provider, 'spawn')
    assert.equal(spec.maxDepth, 1)
    assert.ok(spec.prompt[0].text.includes(spec.label))
  }
  calls[1].resolve(completed('second output'))
  calls[0].resolve(completed('first output'))
  const batch = await result
  assert.equal(batch.needs_attention, false)
  assert.deepEqual(batch.reports.map(r => r.output), ['first output', 'second output'])
  assert.equal(batch.agents_left, 1)
  assert.equal(children.size, 0)
  assert.deepEqual(disposed.sort(), ['design', 'review'])
  assert.equal(JSON.parse(renderStatus(state)).last_batch.length, 2)
  const prompt = renderRoundPrompt(state, 2)[0].text
  assert.match(prompt, /Remaining worker attempts: 1/)
  assert.doesNotMatch(prompt, /second output/)
})

test('only tracked children are restricted and denials survive a normal final answer', async () => {
  const children = new Map()
  const runtime = {
    async startActivation({ childId }) {
      const agent = { id: childId }
      for (const name of ['read', 'grep', 'glob', 'read_image']) assert.equal(teamGuard(children, { agent, name }), undefined)
      for (const name of ['write', 'bash', 'subagent', 'persistent_start', 'run_code']) {
        assert.match(teamGuard(children, { agent, name }), /only read/)
        assert.equal(teamGuard(children, { agent: { id: 'other' }, name }), undefined)
      }
      return { result: Promise.resolve(completed('done')), dispose() {} }
    },
  }
  const result = await runTeam(runtime, fresh(), tasks.slice(0, 1), children, controller().signal)
  assert.equal(result.needs_attention, true)
  assert.deepEqual(result.reports[0].denied_tools, ['write', 'bash', 'subagent', 'persistent_start', 'run_code'])
})

test('reject the entire invalid batch before starting any children', async () => {
  const state = fresh()
  const invalid = [[], [...tasks, ...tasks], [tasks[0], tasks[0]], [{ role: 'test', task: ' ' }]]
  for (const batch of invalid) await assert.rejects(runTeam({}, state, batch, new Map(), controller().signal))
  assert.equal(state.agentsUsed, 0)
  state.agentsUsed = 2
  await assert.rejects(runTeam({}, state, tasks, new Map(), controller().signal), /budget/)
  assert.equal(state.agentsUsed, 2)
})

test('failed admission and partial results are charged and never silently retried', async () => {
  const state = fresh()
  const runtime = {
    async startActivation({ label }) {
      if (label === 'design') throw Object.assign(new Error('private payload'), { code: 'LIMIT' })
      return { result: { ...completed('partial'), stopReason: 'error' }, dispose() {} }
    },
  }
  const result = await runTeam(runtime, state, tasks, new Map(), controller().signal)
  assert.deepEqual(result.reports.map(r => r.status), ['start-failed', 'error'])
  assert.equal(result.reports[0].code, 'LIMIT')
  assert.doesNotMatch(JSON.stringify(result), /private payload/)
  assert.equal(result.reports[1].output, 'partial')
  assert.equal(result.needs_attention, true)
  assert.equal(state.agentsUsed, 2)
})

test('empty or rejected outputs and teardown failures are visible', async () => {
  const runtime = {
    async startActivation({ label }) {
      return {
        result: label === 'design' ? Promise.resolve(completed('  ')) : Promise.reject(new Error('capture failed')),
        dispose() { if (label === 'design') throw new Error('failed') },
      }
    },
  }
  const children = new Map()
  const result = await runTeam(runtime, fresh(), tasks, children, controller().signal)
  assert.deepEqual(result.reports.map(r => r.status), ['empty', 'result-failed'])
  assert.equal(result.needs_attention, true)
  assert.equal(result.reports[0].cleanup_failed, true)
  assert.equal(children.size, 1)
})

test('cancellation during startup disposes every admitted worker exactly once', async () => {
  const stop = controller()
  const state = fresh()
  const children = new Map()
  let disposals = 0
  const runtime = {
    async startActivation() {
      const { promise, resolve } = Promise.withResolvers()
      return { result: promise, dispose() { disposals++; resolve(completed('partial')) } }
    },
  }
  const batch = withActivity(state, 'team', stop.signal, signal => runTeam(runtime, state, tasks, children, signal))
  stop.abort()
  assert.deepEqual((await batch).reports.map(r => r.status), ['cancelled', 'cancelled'])
  assert.equal(disposals, 2)
  assert.equal(children.size, 0)
  assert.equal(state.status, 'paused')
  assert.equal(state.activity, undefined)
})

test('do not substitute a fork, an absent tool, or a disabled delegation service', () => {
  const spawn = { inheritsParentContext: false, prepareContinuable() {} }
  const runtime = { getProvider: () => spawn, resolveMaxDepth: () => 1 }
  const ctx = { get: () => runtime, tools: { executable: () => true } }
  assert.equal(teamRuntime(ctx, {}), runtime)
  assert.throws(() => teamRuntime({ ...ctx, get: () => undefined }, {}))
  assert.throws(() => teamRuntime({ ...ctx, tools: { executable: () => undefined } }, {}))
  runtime.resolveMaxDepth = () => 0
  assert.throws(() => teamRuntime(ctx, {}))
  runtime.resolveMaxDepth = () => 1
  spawn.inheritsParentContext = true
  assert.throws(() => teamRuntime(ctx, {}))
})

test('a wait yields to input and prevents overlapping work', async () => {
  const state = fresh()
  const wait = () => withActivity(state, 'waiting', controller().signal,
    (signal, activity) => rest(state.agent, 30, 'check job', signal, activity))
  const pending = wait()
  await assert.rejects(wait(), /available/)
  state.activity.wake()
  assert.deepEqual(await pending, { woke: 'inbox', check: 'check job' })
  state.agent.inbox.nextTurn.push({})
  assert.equal((await wait()).woke, 'inbox')
  assert.equal(state.activity, undefined)
})

test('deadline interrupts a wait and preserves the pause reason', async () => {
  const state = { ...fresh(), maxMinutes: 0.001 }
  await assert.rejects(withActivity(state, 'waiting', controller().signal,
    (signal, activity) => rest(state.agent, 30, 'check job', signal, activity)), { name: 'AbortError' })
  assert.equal(state.reason, 'time-limit')
  assert.equal(state.status, 'paused')
  assert.equal(state.activity, undefined)
})
