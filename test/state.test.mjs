import test from 'node:test'
import assert from 'node:assert/strict'
import { nextRoundDecision, renderRoundPrompt, renderStatus } from '../lib/state.js'

function makeState(overrides = {}) {
  return {
    objective: 'Ship the changelog',
    status: 'active',
    rounds: 0,
    maxRounds: 5,
    maxMinutes: 60,
    startedAt: 1_000_000,
    consecutiveErrors: 0,
    maxConsecutiveErrors: 3,
    reason: undefined,
    inflight: undefined,
    ...overrides,
  }
}

test('an active run with budget left admits the next round', () => {
  assert.equal(nextRoundDecision(makeState(), 1, 1_000_000), undefined)
})

test('a run in flight admits nothing until the turn ends', () => {
  const state = makeState({ inflight: { messageId: 'm1', round: 1 } })
  assert.equal(nextRoundDecision(state, 2, 1_000_000), 'inflight')
})

test('the round cap stops continuation', () => {
  const state = makeState({ rounds: 5 })
  assert.equal(nextRoundDecision(state, 6, 1_000_000), 'round-limit')
})

test('the wall-clock budget stops continuation', () => {
  const state = makeState()
  assert.equal(nextRoundDecision(state, 1, 1_000_000 + 60 * 60_000), 'time-limit')
})

test('the error threshold stops continuation', () => {
  const state = makeState({ consecutiveErrors: 3 })
  assert.equal(nextRoundDecision(state, 1, 1_000_000), 'error')
})

test('a settled run admits nothing', () => {
  assert.equal(nextRoundDecision(makeState({ status: 'done' }), 1, 1_000_000), 'inactive')
})

test('the round prompt names the objective, round, and budget', () => {
  const state = makeState({ maxMinutes: 30 })
  const [part] = renderRoundPrompt(state, 2, 1_000_000)
  assert.equal(part.type, 'text')
  assert.match(part.text, /Objective: "Ship the changelog"/)
  assert.match(part.text, /Round: 2\/5/)
  assert.match(part.text, /0m of a 30m budget \(30m left\)/)
  assert.match(part.text, /persistent_finish/)
  assert.match(part.text, /persistent_stop/)
})

test('status reports remaining budgets and the stop reason', () => {
  const done = renderStatus(makeState({ status: 'stopped', rounds: 2, reason: 'needs a decision' }), 1_000_000)
  const parsed = JSON.parse(done)
  assert.equal(parsed.status, 'stopped')
  assert.equal(parsed.round, 2)
  assert.equal(parsed.rounds_left, 3)
  assert.equal(parsed.reason, 'needs a decision')
})

test('status without a run is idle', () => {
  assert.deepEqual(JSON.parse(renderStatus(undefined)), { status: 'idle' })
})
