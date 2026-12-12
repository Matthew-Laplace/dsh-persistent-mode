import { setTimeout as sleep } from 'node:timers/promises'

const maxTimer = 2 ** 31 - 1

/** Apply the existing wall budget during long tools too. Do not restart it on resume. */
export async function withActivity(state, kind, signal, work) {
  if (state.status !== 'active' || state.activity) throw new Error('Requires an active, available run')
  const deadline = state.startedAt + state.maxMinutes * 60_000
  const controller = new AbortController()
  const activity = { kind, controller }
  state.activity = activity
  const combined = AbortSignal.any([signal, controller.signal])
  let timer
  function arm() {
    const left = deadline - Date.now()
    if (left > 0) timer = setTimeout(arm, Math.min(maxTimer, left))
    else {
      state.status = 'paused'
      state.reason = 'time-limit'
      controller.abort()
    }
  }
  try {
    arm()
    combined.throwIfAborted()
    return await work(combined, activity)
  } finally {
    clearTimeout(timer)
    state.activity = undefined
    if (signal.aborted && state.status === 'active') {
      state.status = 'paused'
      state.reason = 'cancelled'
    }
  }
}

/** Sleep inside the current tool call so headless DSH cannot exit between checks. */
export async function rest(agent, seconds, reason, signal, activity) {
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > Number.MAX_SAFE_INTEGER / 1000) {
    throw new Error('seconds must be a positive whole number of seconds')
  }
  if (!reason.trim()) throw new Error('Describe what to check after waking')
  const wake = new AbortController()
  activity.wake = () => wake.abort()
  const until = Date.now() + seconds * 1000
  const interrupt = AbortSignal.any([signal, wake.signal])
  if (agent.inbox.nextTurn.length || agent.inbox.nextStep.length) activity.wake()
  try {
    for (let left = seconds * 1000; left > 0; left = until - Date.now()) {
      await sleep(Math.min(left, maxTimer), undefined, { signal: interrupt })
    }
  } catch (error) {
    if (signal.aborted || !wake.signal.aborted) throw error
  }
  return { woke: wake.signal.aborted ? 'inbox' : 'timer', check: reason }
}
