/** One armed timer that samples every watching task on its own interval. */
import { staleReasonFor } from './stale.js'
import { enrichSpectre } from './spectre.js'
import { describePredicate, evaluatePredicate, readMetric } from './predicates.js'

/** Reconstruct the comparison set from durable successful runs, never other hosts or sub-instances. */
export async function enrichSample(ledger, task, status, now) {
  const workload = task.request.spectre.workload
  const history = workload ? (await ledger.list(task.connectionId)).filter((prior) =>
    prior.id !== task.id && prior.terminal?.criterion === 'finished' &&
    prior.subInstanceId === task.subInstanceId && prior.request?.spectre?.workload === workload) : []
  enrichSpectre(task, status, now, history)
}

export const MIN_POLL_INTERVAL_MS = 10_000
export const MAX_POLL_INTERVAL_MS = 3_600_000
export const DEFAULT_POLL_INTERVAL_MS = 60_000
export const MAX_CONCURRENT_SAMPLES = 4
export const MAX_SAMPLES_PER_CONNECTION = 2
export const MAX_CONSECUTIVE_ERRORS = 3
export const DEFERRED_RETRY_MS = 1_000
export const SIMULATION_CRITERIA = ['finished', 'failed']

const MAX_TEXT = 2_000

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

function text(value, limit = MAX_TEXT) {
  return String(value ?? '').slice(0, limit)
}

/** A submit may narrow the finishing criteria but never add one. */
export function normalizeCriteria(input) {
  if (!Array.isArray(input)) return [...SIMULATION_CRITERIA]
  const narrowed = [...new Set(input.map((value) => String(value ?? '')).filter((value) => SIMULATION_CRITERIA.includes(value)))]
  return narrowed.length ? narrowed : [...SIMULATION_CRITERIA]
}

export function normalizePollInterval(input, fallback = DEFAULT_POLL_INTERVAL_MS) {
  const value = Number(input)
  if (!Number.isFinite(value)) return fallback
  return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, Math.floor(value)))
}

/** A fixed cadence while a sample is on time, and no catch-up burst when it is not. */
function nextDueAt(dueAt, intervalMs, now) {
  const next = dueAt + intervalMs
  return next > now ? next : now + intervalMs
}

function verdictFor(task, status) {
  if (task.kind === 'wait_for_resource') {
    return { criterion: 'resource-met', met: evaluatePredicate(task.request?.predicate, status?.metrics).met }
  }
  const criteria = normalizeCriteria(task.request?.criteria)
  const state = String(status?.state ?? '')
  return { criterion: criteria.includes(state) ? state : '', met: criteria.includes(state) }
}

function formatObserved(predicate, metrics) {
  const metric = String(predicate?.metric ?? '') || 'the metric'
  const observed = readMetric(metrics, predicate)
  if (observed === undefined || observed === null) return `${metric} was not reported`
  return `${metric} = ${typeof observed === 'string' ? observed : String(observed)}`
}

function formatDetails(details) {
  if (details === undefined || details === null || details === '') return ''
  let rendered
  try {
    rendered = typeof details === 'string' ? details : JSON.stringify(details)
  } catch {
    rendered = String(details)
  }
  return text(rendered)
}

/**
 * The text an agent is woken with. It describes only the task and the sample
 * that satisfied it, never how many samples were taken, so the same outcome
 * always reads the same however long the watch ran.
 */
export function briefText(task, criterion, status) {
  const lines = []
  if (criterion === 'resource-met') lines.push(`Task ${task.id} is satisfied: the server resource condition held.`)
  else if (criterion === 'failed') lines.push(`Task ${task.id} is satisfied: the watched simulation failed.`)
  else lines.push(`Task ${task.id} is satisfied: the watched simulation finished.`)
  lines.push(`Connection: ${task.connectionId}`)
  if (task.subInstanceId) lines.push(`Instance: ${task.subInstanceId}`)
  if (criterion === 'resource-met') {
    const predicate = task.request?.predicate
    lines.push(`Condition: ${describePredicate(predicate)}`)
    lines.push(`Observed: ${formatObserved(predicate, status?.metrics)}`)
  } else {
    lines.push(`Simulation: ${text(task.request?.label) || text(task.request?.checker) || 'the watched simulation'}`)
    lines.push(`Summary: ${text(status?.summary) || 'the checker reported no summary'}`)
    const details = formatDetails(status?.details)
    if (details) lines.push(`Details: ${details}`)
  }
  lines.push('The watch has stopped; this task takes no further samples.')
  return lines.join('\n')
}

export class WatchScheduler {
  constructor({
    ledger,
    sample,
    connections = () => [],
    context,
    notify,
    log,
    now = () => Date.now(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    maxConcurrent = MAX_CONCURRENT_SAMPLES,
    maxPerConnection = MAX_SAMPLES_PER_CONNECTION,
  } = {}) {
    this.ledger = ledger
    this.sample = sample
    this.connections = connections
    this.context = context
    this.notify = notify
    this.log = log
    this.now = now
    this.setTimer = setTimer
    this.clearTimer = clearTimer
    this.maxConcurrent = maxConcurrent
    this.maxPerConnection = maxPerConnection
    this.timer = undefined
    this.armedFor = undefined
    this.armChain = Promise.resolve()
    this.disposed = false
    this.inFlight = new Set()
    this.inFlightByConnection = new Map()
    this.active = 0
    this.stats = { ticks: 0, sampled: 0, failed: 0, briefs: 0, skippedInFlight: 0, skippedCap: 0, stale: 0 }
  }

  /** Arms the timer for the earliest watching task; a due task ticks at once. */
  start() {
    return this.#arm()
  }

  /** Re-reads the ledger after a submit, cancel or clean and re-arms if needed. */
  refresh() {
    this.#clear()
    return this.#arm()
  }

  dispose() {
    this.disposed = true
    this.#clear()
  }

  async tick() {
    if (this.disposed) return
    this.stats.ticks += 1
    const now = this.now()
    const launched = []
    for (const connectionId of await this.#connectionIds()) {
      let tasks
      try {
        tasks = await this.ledger.list(connectionId)
      } catch (error) {
        this.#log('warn', `could not read the task ledger for ${connectionId}: ${messageOf(error)}`)
        continue
      }
      let perConnection = this.inFlightByConnection.get(connectionId) ?? 0
      // Share only within this connection and tick, never across poll intervals.
      const probes = new Map()
      for (const task of tasks) {
        if (task.state !== 'watching' || task.nextSampleAt > now) continue
        if (this.inFlight.has(`${connectionId}::${task.id}`)) {
          this.stats.skippedInFlight += 1
          this.#log('debug', `skipping ${task.id}: a sample is still running`)
          continue
        }
        const reason = await this.#staleReason(connectionId, task, now)
        if (reason) {
          await this.#markStale(connectionId, task, reason)
          continue
        }
        if (this.active >= this.maxConcurrent || perConnection >= this.maxPerConnection) {
          this.stats.skippedCap += 1
          this.#log('debug', `deferring ${task.id}: the sample budget is full`)
          continue
        }
        this.inFlight.add(`${connectionId}::${task.id}`)
        perConnection += 1
        this.inFlightByConnection.set(connectionId, perConnection)
        this.active += 1
        launched.push(this.#sampleTask(connectionId, task, probes))
      }
    }
    await Promise.allSettled(launched)
    await this.#arm()
  }

  // -- internals ----------------------------------------------------------

  #log(level, message) {
    this.log?.(level, message)
  }

  #emit(event) {
    try {
      this.notify?.(event)
    } catch (error) {
      this.#log('warn', `a watch listener failed: ${messageOf(error)}`)
    }
  }

  #clear() {
    if (this.timer) this.clearTimer(this.timer)
    this.timer = undefined
    this.armedFor = undefined
  }

  #arm() {
    this.armChain = this.armChain
      .then(() => this.#armNow())
      .catch((error) => this.#log('warn', `could not arm the watch timer: ${messageOf(error)}`))
    return this.armChain
  }

  async #armNow() {
    if (this.disposed) return
    const earliest = await this.#earliestDue()
    if (this.disposed) return
    if (earliest === undefined) {
      this.#clear()
      return
    }
    // Work that was deferred while a sample was running must not spin the timer.
    const notBefore = this.active > 0 ? this.now() + DEFERRED_RETRY_MS : 0
    const due = Math.max(earliest, notBefore)
    if (this.timer && this.armedFor !== undefined && this.armedFor <= due) return
    this.#clear()
    const timer = this.setTimer(() => {
      this.timer = undefined
      this.armedFor = undefined
      return this.tick().catch((error) => this.#log('warn', `a watch tick failed: ${messageOf(error)}`))
    }, Math.max(0, due - this.now()))
    this.timer = timer
    this.armedFor = due
    timer?.unref?.()
  }

  async #earliestDue() {
    let earliest
    for (const connectionId of await this.#connectionIds()) {
      let tasks
      try {
        tasks = await this.ledger.list(connectionId)
      } catch {
        continue
      }
      for (const task of tasks) {
        if (task.state !== 'watching') continue
        const due = Number(task.nextSampleAt)
        if (!Number.isFinite(due)) continue
        if (earliest === undefined || due < earliest) earliest = due
      }
    }
    return earliest
  }

  async #connectionIds() {
    const ids = new Set()
    try {
      for (const value of (await this.connections()) ?? []) {
        const id = typeof value === 'string' ? value : value?.id
        if (id) ids.add(String(id))
      }
    } catch (error) {
      this.#log('warn', `could not list the connections to watch: ${messageOf(error)}`)
    }
    try {
      for (const id of await this.ledger.connectionIds()) ids.add(id)
    } catch {
      // A ledger directory that cannot be read simply contributes no ids.
    }
    return [...ids]
  }

  async #staleReason(connectionId, task, now) {
    if (!this.context) return ''
    let observed
    try {
      observed = (await this.context(connectionId, task)) ?? {}
    } catch (error) {
      this.#log('warn', `could not read the watch context for ${task.id}: ${messageOf(error)}`)
      return ''
    }
    return staleReasonFor(task, { now, ...observed })
  }

  async #markStale(connectionId, task, reason) {
    this.stats.stale += 1
    this.#log('warn', `task ${task.id} on ${connectionId} is stale: ${reason}`)
    try {
      await this.ledger.patch(connectionId, task.id, { state: 'stale', staleReason: reason, nextSampleAt: 0, samplingAt: 0 })
    } catch (error) {
      this.#log('warn', `could not mark ${task.id} stale: ${messageOf(error)}`)
    }
    this.#emit({ type: 'task', connectionId, taskId: task.id })
  }

  async #sampleTask(connectionId, task, probes) {
    const key = `${connectionId}::${task.id}`
    const startedAt = this.now()
    let outcome
    try {
      await this.ledger.patch(connectionId, task.id, { samplingAt: startedAt })
      if (typeof this.sample !== 'function') throw new Error('no sampler is configured')
      outcome = await this.sample(structuredClone(task), connectionId, probes)
    } catch (error) {
      outcome = { ok: false, error: messageOf(error) }
    }
    const durationMs = Math.max(0, this.now() - startedAt)
    this.inFlight.delete(key)
    this.active = Math.max(0, this.active - 1)
    const remaining = (this.inFlightByConnection.get(connectionId) ?? 1) - 1
    if (remaining > 0) this.inFlightByConnection.set(connectionId, remaining)
    else this.inFlightByConnection.delete(connectionId)
    this.stats.sampled += 1
    if (this.disposed) return
    try {
      await this.#record(connectionId, task, outcome, startedAt, durationMs)
    } catch (error) {
      this.#log('warn', `could not record the sample for ${task.id}: ${messageOf(error)}`)
    }
  }

  async #record(connectionId, task, outcome, startedAt, durationMs) {
    const current = await this.ledger.get(connectionId, task.id)
    // A task cancelled or satisfied while its sample ran no longer records.
    if (!current || current.state !== 'watching') return
    if (current.request?.spectre && outcome?.ok === true) {
      try {
        await enrichSample(this.ledger, current, outcome.status, startedAt)
      } catch (error) {
        outcome = { ok: false, error: messageOf(error) }
      }
    }
    const ok = outcome?.ok === true
    const error = ok ? '' : text(outcome?.error) || 'the sample failed'
    let updated
    try {
      updated = await this.ledger.appendSample(connectionId, task.id, {
        at: startedAt,
        ok,
        status: ok ? (outcome.status ?? null) : null,
        error,
        durationMs,
      })
    } catch (failure) {
      if (/no longer samples/.test(messageOf(failure))) return
      throw failure
    }
    const patch = { samplingAt: 0, nextSampleAt: nextDueAt(updated.nextSampleAt, updated.pollIntervalMs, this.now()) }
    if (!ok) {
      this.stats.failed += 1
      patch.consecutive = 0
      patch.consecutiveErrors = updated.consecutiveErrors + 1
      patch.lastError = error
      if (patch.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        patch.state = 'error'
        patch.nextSampleAt = 0
      }
      await this.ledger.patch(connectionId, task.id, patch)
      this.#emit({ type: 'task', connectionId, taskId: task.id })
      return
    }
    const verdict = verdictFor(updated, outcome.status)
    patch.consecutiveErrors = 0
    patch.lastError = ''
    patch.consecutive = verdict.criterion === 'resource-met' && verdict.met ? updated.consecutive + 1 : 0
    const fires = verdict.met
      && (verdict.criterion !== 'resource-met' || patch.consecutive >= updated.requiredConsecutive)
    await this.ledger.patch(connectionId, task.id, patch)
    if (!fires) {
      this.#emit({ type: 'task', connectionId, taskId: task.id })
      return
    }
    const brief = await this.ledger.createBrief(connectionId, {
      taskId: task.id,
      criterion: verdict.criterion,
      body: briefText(updated, verdict.criterion, outcome.status),
    })
    this.stats.briefs += 1
    this.#emit({ type: 'brief', connectionId, taskId: task.id, brief })
  }
}
