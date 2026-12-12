/**
 * Pure helpers for persistent mode. No Harness imports here so the state machine
 * stays testable outside a running Host.
 */

/** Render the model-visible continuation prompt for one round. */
export function renderRoundPrompt(state, round, now = Date.now()) {
  const elapsedMinutes = Math.max(0, Math.round((now - state.startedAt) / 60000))
  const remainingMinutes = Math.max(0, Math.round(state.maxMinutes - elapsedMinutes))
  return [
    {
      type: 'text',
      text: `<persistent_round>
Objective: ${JSON.stringify(state.objective)}
Round: ${round}/${state.maxRounds}
Elapsed: ${elapsedMinutes}m of a ${state.maxMinutes}m budget (${remainingMinutes}m left)

Continue working toward the objective in this same session. Treat the current workspace, tool results, and durable session state as authoritative; inspect them instead of assuming earlier narration is still current.

This round should produce concrete, verifiable progress. Prefer running commands, tests, or checks over describing what you would do. Keep changes inside what the objective and the user's standing instructions authorize.

End the round in exactly one of these ways:
- The whole objective is achieved and verified: call persistent_finish with a short summary of what was done and how it was verified.
- You are blocked on a decision that only the user can make: call persistent_stop with the reason, and ask the question in your closing message.
- Otherwise: end the round normally. Persistent mode will start the next round by itself.

Do not call persistent_start again. Do not stop merely because this round's step is complete.
</persistent_round>`,
    },
  ]
}

/** Pure budget evaluation; returns a stop reason or undefined when another round may start. */
export function nextRoundDecision(state, round, now = Date.now()) {
  if (state.status !== 'active') return 'inactive'
  if (state.inflight !== undefined) return 'inflight'
  if (round > state.maxRounds) return 'round-limit'
  const elapsedMinutes = (now - state.startedAt) / 60000
  if (elapsedMinutes >= state.maxMinutes) return 'time-limit'
  if (state.consecutiveErrors >= state.maxConsecutiveErrors) return 'error'
  return undefined
}

/** Compact JSON snapshot shared by every tool result. */
export function renderStatus(state, now = Date.now()) {
  if (state === undefined) return JSON.stringify({ status: 'idle' })
  const elapsedMinutes = Math.max(0, Math.round((now - state.startedAt) / 60000))
  return JSON.stringify({
    status: state.status,
    objective: state.objective,
    round: state.rounds,
    max_rounds: state.maxRounds,
    elapsed_minutes: elapsedMinutes,
    max_minutes: state.maxMinutes,
    rounds_left: Math.max(0, state.maxRounds - state.rounds),
    minutes_left: Math.max(0, Math.round(state.maxMinutes - elapsedMinutes)),
    ...(state.reason === undefined ? {} : { reason: state.reason }),
  })
}
