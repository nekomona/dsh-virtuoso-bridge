/** Resource predicates for `wait_for_resource` tasks. */

export const RESOURCE_METRICS = ['load1', 'load5', 'memFreeBytes', 'diskFreeBytes', 'diskFreeRatio', 'quotaState']
export const PATH_METRICS = new Set(['diskFreeBytes', 'diskFreeRatio'])
export const TEXT_METRICS = new Set(['quotaState'])
export const PREDICATE_OPS = ['>=', '>', '<=', '<', '==']

function compare(op, left, right) {
  switch (op) {
    case '>=': return left >= right
    case '>': return left > right
    case '<=': return left <= right
    case '<': return left < right
    case '==': return left === right
    default: return false
  }
}

/**
 * Checks a submitted predicate and returns the normalized form the scheduler
 * evaluates. Nothing here reads a server: validation happens at submit time so
 * a malformed condition never becomes a watching task.
 */
export function validatePredicate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'a predicate object with metric, op and value is required' }
  }
  const metric = String(input.metric ?? '')
  if (!RESOURCE_METRICS.includes(metric)) {
    return { ok: false, error: `unknown metric ${metric || '(missing)'}; expected one of ${RESOURCE_METRICS.join(', ')}` }
  }
  const op = String(input.op ?? '')
  if (!PREDICATE_OPS.includes(op)) {
    return { ok: false, error: `unknown operator ${op || '(missing)'}; expected one of ${PREDICATE_OPS.join(', ')}` }
  }
  const path = typeof input.path === 'string' ? input.path.trim() : ''
  if (PATH_METRICS.has(metric) && !path.startsWith('/')) {
    return { ok: false, error: `metric ${metric} needs an absolute path` }
  }
  if (TEXT_METRICS.has(metric)) {
    const value = typeof input.value === 'string' ? input.value.trim() : ''
    if (!value) return { ok: false, error: `metric ${metric} needs a text value` }
    if (op !== '==') return { ok: false, error: `metric ${metric} is text and only supports ==` }
    return { ok: true, predicate: { metric, path: '', op, value } }
  }
  const value = Number(input.value)
  if (!Number.isFinite(value)) return { ok: false, error: `metric ${metric} needs a finite number` }
  return { ok: true, predicate: { metric, path: PATH_METRICS.has(metric) ? path : '', op, value } }
}

/** Reads one metric out of a probe sample; undefined when it was not reported. */
export function readMetric(metrics, predicate) {
  if (!metrics || typeof metrics !== 'object' || !predicate || typeof predicate !== 'object') return undefined
  const metric = String(predicate.metric ?? '')
  if (!PATH_METRICS.has(metric)) return metrics[metric]
  const entry = metrics.disks?.[predicate.path]
  if (!entry || typeof entry !== 'object') return undefined
  return metric === 'diskFreeBytes' ? entry.freeBytes : entry.freeRatio
}

/**
 * Compares one probe sample against a predicate. An unavailable metric is not
 * met and says why, so a probe that omits a metric can never satisfy a watch.
 */
export function evaluatePredicate(predicate, metrics) {
  const metric = String(predicate?.metric ?? '')
  const op = String(predicate?.op ?? '')
  const observed = readMetric(metrics, predicate)
  if (observed === undefined || observed === null) {
    return { met: false, observed: null, reason: `metric ${metric || '(unknown)'} was not reported` }
  }
  if (TEXT_METRICS.has(metric)) {
    if (op !== '==') return { met: false, observed, reason: `operator ${op} cannot compare text` }
    return { met: String(observed) === String(predicate.value), observed, reason: '' }
  }
  const left = Number(observed)
  const right = Number(predicate?.value)
  if (!Number.isFinite(left) || !Number.isFinite(right)) {
    return { met: false, observed, reason: `metric ${metric} is not a number` }
  }
  return { met: compare(op, left, right), observed, reason: '' }
}

/** One line naming the condition, for a brief and for the dashboard. */
export function describePredicate(predicate) {
  if (!predicate || typeof predicate !== 'object') return 'an unknown condition'
  const metric = String(predicate.metric ?? '')
  const target = predicate.path ? `${metric} on ${predicate.path}` : metric
  const value = typeof predicate.value === 'string' ? `"${predicate.value}"` : String(predicate.value)
  return `${target} ${predicate.op ?? '?'} ${value}`
}
