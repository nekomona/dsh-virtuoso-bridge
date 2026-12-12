/** Stale classification for watch tasks: observed facts in, one reason out. */
export const STALE_REASONS = ['connection-missing', 'connection-disabled', 'runtime-gone', 'checker-missing', 'overdue']
export const MIN_OVERDUE_MS = 15 * 60 * 1000
export const RUNTIME_GONE_INTERVALS = 3

/** A task is overdue once it has missed three intervals, and never sooner than 15 minutes. */
export function overdueAfterMs(task) {
  const interval = Number(task?.pollIntervalMs)
  const scaled = Number.isFinite(interval) && interval > 0 ? 3 * interval : 0
  return Math.max(scaled, MIN_OVERDUE_MS)
}

/**
 * Classify one task. Only a watching task can go stale; every other state is
 * already decided and returns an empty reason.
 *
 * context: { now, connection, runtimeMissingIntervals, checkerAvailable, staleAfterMs }
 */
export function staleReasonFor(task, context = {}) {
  if (!task || task.state !== 'watching') return ''
  const connection = context.connection
  if (!connection) return 'connection-missing'
  if (connection.enabled === false) return 'connection-disabled'
  if (task.kind === 'wait_for_simulation' && context.checkerAvailable === false) return 'checker-missing'
  const missing = Number(context.runtimeMissingIntervals)
  if (Number.isFinite(missing) && missing >= RUNTIME_GONE_INTERVALS) return 'runtime-gone'
  const nextSampleAt = Number(task.nextSampleAt)
  const now = Number(context.now)
  if (!Number.isFinite(nextSampleAt) || !Number.isFinite(now)) return ''
  const limit = Number.isFinite(Number(context.staleAfterMs)) ? Number(context.staleAfterMs) : overdueAfterMs(task)
  return now - nextSampleAt > limit ? 'overdue' : ''
}

/** Classify a list of tasks, keeping the ledger order and skipping healthy ones. */
export function classifyStale(tasks, context = {}) {
  const list = Array.isArray(tasks) ? tasks : []
  const output = []
  for (const task of list) {
    const reason = staleReasonFor(task, context)
    if (reason) output.push({ taskId: task.id, reason })
  }
  return output
}
