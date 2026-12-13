/** Durable per-connection task, brief and delivery records for the watcher. */
import fsp from 'node:fs/promises'
import path from 'node:path'
import { id as newId, writeJson } from '../util.js'

export const LEDGER_VERSION = 1
export const TASK_KINDS = ['wait_for_resource', 'wait_for_simulation']
export const TASK_STATES = ['watching', 'satisfied', 'delivered', 'undelivered', 'error', 'stale', 'cancelled']
export const BRIEF_STATES = ['pending', 'leased', 'acked', 'undelivered']
export const CRITERIA = ['finished', 'failed', 'resource-met']
export const TERMINAL_TASK_STATES = new Set(['delivered', 'undelivered', 'error', 'stale', 'cancelled'])
export const DEFAULT_LEASE_MS = 300_000
export const DEFAULT_RETENTION_MS = 7 * 86_400_000
export const DEFAULT_MAX_ATTEMPTS = 3

const MAX_SAMPLES = 20
const MAX_DELIVERIES = 100
const MAX_REJECTED = 100
const SAMPLE_FLUSH_MS = 250
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/

function clampInt(value, min, max, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.floor(parsed)))
}

function text(value, limit = 4000) {
  return String(value ?? '').slice(0, limit)
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeOrigin(input) {
  const origin = isRecord(input) ? input : {}
  return {
    kind: text(origin.kind, 40) || 'unknown',
    agentId: text(origin.agentId, 200),
    sessionId: text(origin.sessionId, 200),
    client: text(origin.client, 200),
    ...(origin.kind === 'mcp' && origin.keyId ? { keyId: text(origin.keyId, 80) } : {}),
  }
}

function normalizeTerminal(input) {
  if (!isRecord(input)) return null
  return {
    criterion: text(input.criterion, 40),
    at: clampInt(input.at, 0, Number.MAX_SAFE_INTEGER, 0),
    sampleIndex: clampInt(input.sampleIndex, 0, Number.MAX_SAFE_INTEGER, 0),
  }
}

export function normalizeTask(input, connectionId, now) {
  if (!isRecord(input)) return undefined
  const id = text(input.id, 80)
  const kind = text(input.kind, 40)
  const state = text(input.state, 40)
  if (!ID_PATTERN.test(id) || !TASK_KINDS.includes(kind) || !TASK_STATES.includes(state)) return undefined
  const samples = Array.isArray(input.samples) ? input.samples.filter(isRecord).slice(-MAX_SAMPLES) : []
  return {
    id,
    connectionId,
    subInstanceId: text(input.subInstanceId, 80),
    kind,
    state,
    createdAt: clampInt(input.createdAt, 0, Number.MAX_SAFE_INTEGER, now),
    updatedAt: clampInt(input.updatedAt, 0, Number.MAX_SAFE_INTEGER, now),
    origin: normalizeOrigin(input.origin),
    request: isRecord(input.request) ? input.request : {},
    pollIntervalMs: clampInt(input.pollIntervalMs, 1_000, 3_600_000, 60_000),
    nextSampleAt: clampInt(input.nextSampleAt, 0, Number.MAX_SAFE_INTEGER, now),
    consecutive: clampInt(input.consecutive, 0, 1_000, 0),
    requiredConsecutive: clampInt(input.requiredConsecutive, 1, 10, 2),
    consecutiveErrors: clampInt(input.consecutiveErrors, 0, 1_000, 0),
    samplingAt: clampInt(input.samplingAt, 0, Number.MAX_SAFE_INTEGER, 0),
    samples,
    lastError: text(input.lastError, 2000),
    staleReason: text(input.staleReason, 200),
    briefIds: Array.isArray(input.briefIds) ? input.briefIds.map((value) => text(value, 80)).filter(Boolean) : [],
    terminal: normalizeTerminal(input.terminal),
  }
}

export function normalizeBrief(input, now) {
  if (!isRecord(input)) return undefined
  const id = text(input.id, 80)
  const taskId = text(input.taskId, 80)
  const criterion = text(input.criterion, 40)
  const state = text(input.state, 40)
  if (!ID_PATTERN.test(id) || !ID_PATTERN.test(taskId) || !CRITERIA.includes(criterion) || !BRIEF_STATES.includes(state)) {
    return undefined
  }
  const lease = isRecord(input.lease)
    ? {
      id: text(input.lease.id, 80),
      owner: text(input.lease.owner, 200),
      expiresAt: clampInt(input.lease.expiresAt, 0, Number.MAX_SAFE_INTEGER, 0),
    }
    : null
  return {
    id,
    taskId,
    criterion,
    state,
    createdAt: clampInt(input.createdAt, 0, Number.MAX_SAFE_INTEGER, now),
    body: text(input.body, 16_000),
    attempts: clampInt(input.attempts, 0, 1_000, 0),
    lease: state === 'leased' ? lease : null,
    lastFailure: text(input.lastFailure, 500),
    ackedAt: clampInt(input.ackedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    recoveredAt: clampInt(input.recoveredAt, 0, Number.MAX_SAFE_INTEGER, 0),
    ...(input.codexReserved === true ? { codexReserved: true } : {}),
  }
}

export function normalizeDelivery(input, now) {
  if (!isRecord(input)) return undefined
  const briefId = text(input.briefId, 80)
  if (!ID_PATTERN.test(briefId)) return undefined
  return {
    briefId,
    channel: text(input.channel, 60),
    target: text(input.target, 200),
    at: clampInt(input.at, 0, Number.MAX_SAFE_INTEGER, now),
    outcome: text(input.outcome, 40) || 'unknown',
    error: text(input.error, 1000),
  }
}

function emptyDoc(connectionId) {
  return {
    version: LEDGER_VERSION,
    connectionId,
    updatedAt: 0,
    tasks: [],
    briefs: [],
    deliveries: [],
    rejected: [],
    loadErrors: [],
  }
}

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

export class TaskLedger {
  constructor({ dataDir, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, log } = {}) {
    this.dir = path.join(String(dataDir ?? '.'), 'tasks')
    this.now = now
    this.setTimer = setTimer
    this.clearTimer = clearTimer
    this.log = log
    this.docs = new Map()
    this.loads = new Map()
    this.chains = new Map()
    this.timers = new Map()
    this.scheduled = new Set()
    this.dirty = new Set()
  }

  file(connectionId) {
    const key = String(connectionId ?? '')
    if (!ID_PATTERN.test(key)) throw new Error('invalid connection id')
    return path.join(this.dir, `${key}.json`)
  }

  async open(connectionId) {
    const key = String(connectionId ?? '')
    this.file(key)
    if (this.docs.has(key)) return this.docs.get(key)
    let load = this.loads.get(key)
    if (!load) {
      load = this.#read(key).then(
        (doc) => {
          this.docs.set(key, doc)
          this.loads.delete(key)
          return doc
        },
        (error) => {
          this.loads.delete(key)
          throw error
        },
      )
      this.loads.set(key, load)
    }
    return load
  }

  async #read(connectionId) {
    const file = this.file(connectionId)
    let raw
    try {
      raw = await fsp.readFile(file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      return emptyDoc(connectionId)
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      // A truncated file is evidence, not garbage: keep it beside the fresh
      // document instead of overwriting the only copy.
      await fsp.rename(file, `${file}.rejected`).catch(() => {})
      const doc = emptyDoc(connectionId)
      doc.loadErrors.push({ reason: 'unparsable', at: this.now() })
      return doc
    }
    return this.#repair(connectionId, parsed)
  }

  #repair(connectionId, raw) {
    const now = this.now()
    const doc = emptyDoc(connectionId)
    if (!isRecord(raw)) {
      doc.loadErrors.push({ reason: 'not-a-record', at: now })
      return doc
    }
    doc.version = clampInt(raw.version, 0, Number.MAX_SAFE_INTEGER, LEDGER_VERSION)
    for (const [key, kind] of [['tasks', 'task'], ['briefs', 'brief'], ['deliveries', 'delivery']]) {
      if (raw[key] === undefined) continue
      if (!Array.isArray(raw[key])) {
        doc.rejected.push({ kind, reason: 'not-a-list', at: now })
      }
    }
    for (const item of Array.isArray(raw.tasks) ? raw.tasks : []) {
      const task = normalizeTask(item, connectionId, now)
      if (!task) {
        doc.rejected.push({ kind: 'task', reason: 'unparsable', at: now })
        continue
      }
      if (task.state === 'watching') {
        task.nextSampleAt = now
        if (task.samplingAt) {
          task.lastError = 'sample interrupted by a host restart'
          task.samplingAt = 0
        }
      }
      doc.tasks.push(task)
    }
    for (const item of Array.isArray(raw.briefs) ? raw.briefs : []) {
      const brief = normalizeBrief(item, now)
      if (!brief) {
        doc.rejected.push({ kind: 'brief', reason: 'unparsable', at: now })
        continue
      }
      if (brief.state === 'leased') {
        // A lease belongs to the process that took it; after a restart nobody
        // holds it, so the brief goes back to the claimable set.
        brief.state = 'pending'
        brief.lease = null
        brief.recoveredAt = now
      }
      doc.briefs.push(brief)
    }
    for (const item of Array.isArray(raw.deliveries) ? raw.deliveries : []) {
      const delivery = normalizeDelivery(item, now)
      if (delivery) doc.deliveries.push(delivery)
    }
    if (doc.deliveries.length > MAX_DELIVERIES) doc.deliveries.splice(0, doc.deliveries.length - MAX_DELIVERIES)
    for (const item of Array.isArray(raw.rejected) ? raw.rejected : []) {
      if (isRecord(item)) doc.rejected.push({ kind: text(item.kind, 40), id: text(item.id, 80), reason: text(item.reason, 200), at: clampInt(item.at, 0, Number.MAX_SAFE_INTEGER, now) })
    }
    this.#trimRejected(doc)
    return doc
  }

  #trimRejected(doc) {
    if (doc.rejected.length > MAX_REJECTED) doc.rejected.splice(0, doc.rejected.length - MAX_REJECTED)
  }

  // -- reads --------------------------------------------------------------

  async list(connectionId) {
    const doc = await this.open(connectionId)
    return structuredClone(doc.tasks)
  }

  async get(connectionId, taskId) {
    const doc = await this.open(connectionId)
    const task = doc.tasks.find((item) => item.id === String(taskId ?? ''))
    return task ? structuredClone(task) : undefined
  }

  async briefs(connectionId, taskId = '') {
    const doc = await this.open(connectionId)
    const wanted = String(taskId ?? '')
    return structuredClone(doc.briefs.filter((brief) => !wanted || brief.taskId === wanted))
  }

  async snapshot(connectionId) {
    const doc = await this.open(connectionId)
    return structuredClone(doc)
  }

  async pendingBriefCount(connectionId) {
    const doc = await this.open(connectionId)
    return doc.briefs.filter((brief) => brief.state === 'pending').length
  }

  /** Every connection that has a ledger file, so a removed connection is still cleaned. */
  async connectionIds() {
    const entries = await fsp.readdir(this.dir, { withFileTypes: true }).catch(() => [])
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name.slice(0, -'.json'.length))
      .filter((name) => ID_PATTERN.test(name))
  }

  // -- tasks --------------------------------------------------------------

  async submit(connectionId, input) {
    const doc = await this.open(connectionId)
    const now = this.now()
    const task = normalizeTask(
      { ...(isRecord(input) ? input : {}), id: isRecord(input) && input.id ? input.id : newId('task_'), state: 'watching', createdAt: now, updatedAt: now },
      connectionId,
      now,
    )
    if (!task) throw new Error('invalid task record')
    doc.tasks.push(task)
    await this.#flush(doc)
    return structuredClone(task)
  }

  async patch(connectionId, taskId, patch) {
    const doc = await this.open(connectionId)
    const task = this.#task(doc, taskId)
    const next = isRecord(patch) ? patch : {}
    if (next.state !== undefined) {
      const state = String(next.state)
      if (!TASK_STATES.includes(state) || state === 'satisfied') throw new Error(`invalid task state ${state}`)
      if (state === 'watching' && task.state !== 'watching') throw new Error('a task never returns to watching')
      task.state = state
    }
    if (next.request !== undefined && isRecord(next.request)) task.request = next.request
    if (next.pollIntervalMs !== undefined) task.pollIntervalMs = clampInt(next.pollIntervalMs, 1_000, 3_600_000, task.pollIntervalMs)
    if (next.nextSampleAt !== undefined) task.nextSampleAt = clampInt(next.nextSampleAt, 0, Number.MAX_SAFE_INTEGER, task.nextSampleAt)
    if (next.consecutive !== undefined) task.consecutive = clampInt(next.consecutive, 0, 1_000, task.consecutive)
    if (next.requiredConsecutive !== undefined) task.requiredConsecutive = clampInt(next.requiredConsecutive, 1, 10, task.requiredConsecutive)
    if (next.consecutiveErrors !== undefined) task.consecutiveErrors = clampInt(next.consecutiveErrors, 0, 1_000, task.consecutiveErrors)
    if (next.samplingAt !== undefined) task.samplingAt = clampInt(next.samplingAt, 0, Number.MAX_SAFE_INTEGER, task.samplingAt)
    if (next.lastError !== undefined) task.lastError = text(next.lastError, 2000)
    if (next.staleReason !== undefined) task.staleReason = text(next.staleReason, 200)
    if (next.terminal !== undefined) task.terminal = normalizeTerminal(next.terminal)
    task.updatedAt = this.now()
    await this.#flush(doc)
    return structuredClone(task)
  }

  async appendSample(connectionId, taskId, sample) {
    const doc = await this.open(connectionId)
    const task = this.#task(doc, taskId)
    if (task.state !== 'watching') throw new Error(`task ${task.id} is ${task.state} and no longer samples`)
    const now = this.now()
    task.samples.push({
      at: clampInt(sample?.at, 0, Number.MAX_SAFE_INTEGER, now),
      ok: sample?.ok === true,
      status: isRecord(sample?.status) ? sample.status : null,
      error: text(sample?.error, 2000),
      durationMs: clampInt(sample?.durationMs, 0, 3_600_000, 0),
    })
    if (task.samples.length > MAX_SAMPLES) task.samples.splice(0, task.samples.length - MAX_SAMPLES)
    task.updatedAt = now
    this.dirty.add(doc.connectionId)
    this.#schedule(doc)
    return structuredClone(task)
  }

  async cancel(connectionId, taskId) {
    const doc = await this.open(connectionId)
    const task = this.#task(doc, taskId)
    const now = this.now()
    task.state = 'cancelled'
    task.nextSampleAt = 0
    task.samplingAt = 0
    task.updatedAt = now
    // A cancelled watch must never wake anyone, but its brief stays in the file
    // as evidence rather than disappearing.
    for (const brief of doc.briefs) {
      if (brief.taskId !== task.id || brief.state === 'acked') continue
      doc.rejected.push({ kind: 'brief', id: brief.id, reason: 'task cancelled', at: now })
      brief.state = 'undelivered'
      brief.lease = null
    }
    this.#trimRejected(doc)
    await this.#flush(doc)
    return structuredClone(task)
  }

  async remove(connectionId, taskId) {
    const doc = await this.open(connectionId)
    const task = this.#task(doc, taskId)
    if (!TERMINAL_TASK_STATES.has(task.state)) throw new Error(`task ${task.id} is ${task.state}; cancel it before cleaning`)
    await this.#removeTasks(doc, new Set([task.id]))
    return { removed: task.id }
  }

  /** Select and remove in one ledger mutation, independent of dashboard limits. */
  async removeHistory(connectionId) {
    const doc = await this.open(connectionId)
    const ids = new Set(doc.tasks.filter(task => TERMINAL_TASK_STATES.has(task.state)).map(task => task.id))
    for (const brief of doc.briefs) {
      if (brief.state === 'pending' || brief.state === 'leased') ids.delete(brief.taskId)
    }
    if (ids.size) await this.#removeTasks(doc, ids)
    return [...ids]
  }

  async #removeTasks(doc, ids) {
    const briefIds = new Set(doc.briefs.filter(brief => ids.has(brief.taskId)).map(brief => brief.id))
    doc.tasks = doc.tasks.filter(task => !ids.has(task.id))
    doc.briefs = doc.briefs.filter(brief => !ids.has(brief.taskId))
    doc.deliveries = doc.deliveries.filter(delivery => !briefIds.has(delivery.briefId))
    await this.#flush(doc)
  }

  // -- briefs -------------------------------------------------------------

  async createBrief(connectionId, { taskId, criterion, body } = {}) {
    const doc = await this.open(connectionId)
    const task = this.#task(doc, taskId)
    const wanted = String(criterion ?? '')
    if (!CRITERIA.includes(wanted)) throw new Error(`unknown criterion ${wanted}`)
    const existing = doc.briefs.find((brief) => brief.taskId === task.id && brief.criterion === wanted)
    if (existing) return structuredClone(existing)
    const now = this.now()
    const brief = normalizeBrief(
      { id: newId('brief_'), taskId: task.id, criterion: wanted, state: 'pending', createdAt: now, body },
      now,
    )
    doc.briefs.push(brief)
    task.briefIds.push(brief.id)
    task.state = 'satisfied'
    task.terminal = { criterion: wanted, at: now, sampleIndex: task.samples.length }
    task.updatedAt = now
    await this.#flush(doc)
    return structuredClone(brief)
  }

  async claim(connectionId, { taskId = '', owner = '', leaseMs = DEFAULT_LEASE_MS, maxAttempts = DEFAULT_MAX_ATTEMPTS } = {}) {
    const doc = await this.open(connectionId)
    const now = this.now()
    if (this.#reap(doc, now, maxAttempts)) await this.#flush(doc)
    const wanted = String(taskId ?? '')
    const claimed = []
    for (const brief of doc.briefs) {
      if (brief.state !== 'pending') continue
      if (wanted && brief.taskId !== wanted) continue
      brief.state = 'leased'
      brief.lease = {
        id: newId('lease_'),
        owner: text(owner, 200),
        expiresAt: now + clampInt(leaseMs, 1_000, 3_600_000, DEFAULT_LEASE_MS),
      }
      claimed.push(brief)
    }
    if (claimed.length) await this.#flush(doc)
    return claimed.map((brief) => ({
      briefId: brief.id,
      taskId: brief.taskId,
      criterion: brief.criterion,
      body: brief.body,
      attempts: brief.attempts,
      leaseId: brief.lease.id,
      leaseExpiresAt: brief.lease.expiresAt,
    }))
  }

  async ack(connectionId, { briefId, leaseId } = {}) {
    const doc = await this.open(connectionId)
    const brief = doc.briefs.find((item) => item.id === String(briefId ?? ''))
    if (!brief) return { ok: false, reason: 'unknown brief' }
    if (brief.state === 'acked') return { ok: true, alreadyAcked: true, brief: structuredClone(brief) }
    if (brief.state !== 'leased' || !brief.lease || brief.lease.id !== String(leaseId ?? '')) {
      return { ok: false, reason: 'lease mismatch' }
    }
    const now = this.now()
    brief.state = 'acked'
    brief.ackedAt = now
    brief.lease = null
    const task = doc.tasks.find((item) => item.id === brief.taskId)
    if (task) {
      task.state = 'delivered'
      task.updatedAt = now
    }
    await this.#flush(doc)
    return { ok: true, brief: structuredClone(brief) }
  }

  /** Reserve once before spawning; durable even when the delivery ring rolls over. */
  async reserveCodex(connectionId, briefId) {
    const doc = await this.open(connectionId)
    const brief = doc.briefs.find((item) => item.id === briefId)
    if (brief?.state !== 'pending' || brief.codexReserved) return false
    brief.codexReserved = true
    await this.#flush(doc)
    return brief.state === 'pending'
  }

  async recordDelivery(connectionId, entry, { maxAttempts = DEFAULT_MAX_ATTEMPTS } = {}) {
    const doc = await this.open(connectionId)
    const now = this.now()
    const delivery = normalizeDelivery({ at: now, ...(isRecord(entry) ? entry : {}) }, now)
    if (!delivery) throw new Error('invalid delivery record')
    doc.deliveries.push(delivery)
    if (doc.deliveries.length > MAX_DELIVERIES) doc.deliveries.splice(0, doc.deliveries.length - MAX_DELIVERIES)
    if (!['ok', 'queued'].includes(delivery.outcome)) {
      const brief = doc.briefs.find((item) => item.id === delivery.briefId)
      // A late push failure must not revoke the lease of an active pull consumer.
      if (brief?.state === 'pending') this.#failBrief(doc, brief, delivery.error || delivery.outcome, maxAttempts)
    }
    await this.#flush(doc)
    return structuredClone(delivery)
  }

  // -- maintenance --------------------------------------------------------

  async sweep(connectionId, { retentionMs = DEFAULT_RETENTION_MS, maxAttempts = DEFAULT_MAX_ATTEMPTS } = {}) {
    const doc = await this.open(connectionId)
    const now = this.now()
    this.#reap(doc, now, maxAttempts)
    for (const task of doc.tasks) {
      if (task.samples.length > MAX_SAMPLES) task.samples.splice(0, task.samples.length - MAX_SAMPLES)
    }
    if (doc.deliveries.length > MAX_DELIVERIES) doc.deliveries.splice(0, doc.deliveries.length - MAX_DELIVERIES)
    const cutoff = now - clampInt(retentionMs, 0, Number.MAX_SAFE_INTEGER, DEFAULT_RETENTION_MS)
    const removed = []
    doc.tasks = doc.tasks.filter((task) => {
      if (!TERMINAL_TASK_STATES.has(task.state) || task.updatedAt >= cutoff) return true
      if (doc.briefs.some((brief) => brief.taskId === task.id && brief.state !== 'acked')) return true
      removed.push(task.id)
      return false
    })
    const known = new Set(doc.tasks.map((task) => task.id))
    const dropped = new Set()
    doc.briefs = doc.briefs.filter((brief) => {
      if (known.has(brief.taskId)) return true
      dropped.add(brief.id)
      doc.rejected.push({ kind: 'brief', id: brief.id, reason: 'orphan', at: now })
      return false
    })
    if (dropped.size) doc.deliveries = doc.deliveries.filter((delivery) => !dropped.has(delivery.briefId))
    this.#trimRejected(doc)
    await this.#flush(doc)
    return { removed, rejected: doc.rejected.length }
  }

  async flushAll() {
    for (const [key, timer] of this.timers) {
      this.clearTimer(timer)
      this.timers.delete(key)
      this.scheduled.delete(key)
    }
    const pending = []
    for (const [key, doc] of this.docs) {
      if (this.dirty.has(key)) pending.push(this.#flush(doc))
    }
    await Promise.all(pending)
  }

  async dispose() {
    await this.flushAll()
    this.docs.clear()
    this.chains.clear()
  }

  // -- internals ----------------------------------------------------------

  #task(doc, taskId) {
    const task = doc.tasks.find((item) => item.id === String(taskId ?? ''))
    if (!task) throw new Error(`unknown task ${taskId}`)
    return task
  }

  #reap(doc, now, maxAttempts) {
    let changed = false
    for (const brief of doc.briefs) {
      if (brief.state !== 'leased' || !brief.lease) continue
      if (brief.lease.expiresAt > now) continue
      this.#failBrief(doc, brief, 'lease expired', maxAttempts)
      changed = true
    }
    return changed
  }

  #failBrief(doc, brief, reason, maxAttempts) {
    brief.attempts += 1
    brief.lease = null
    brief.lastFailure = text(reason, 500)
    if (brief.attempts >= clampInt(maxAttempts, 1, 1_000, DEFAULT_MAX_ATTEMPTS)) {
      brief.state = 'undelivered'
      const task = doc.tasks.find((item) => item.id === brief.taskId)
      if (task && task.state === 'satisfied') {
        task.state = 'undelivered'
        task.updatedAt = this.now()
      }
      return
    }
    brief.state = 'pending'
  }

  #schedule(doc) {
    const key = doc.connectionId
    if (this.scheduled.has(key)) return
    this.scheduled.add(key)
    const timer = this.setTimer(() => {
      this.scheduled.delete(key)
      this.timers.delete(key)
      return this.#flush(doc).catch((error) => this.log?.('warn', `task ledger flush failed: ${messageOf(error)}`))
    }, SAMPLE_FLUSH_MS)
    this.timers.set(key, timer)
  }

  #flush(doc) {
    const key = doc.connectionId
    const timer = this.timers.get(key)
    if (timer) {
      this.clearTimer(timer)
      this.timers.delete(key)
      this.scheduled.delete(key)
    }
    this.dirty.delete(key)
    const previous = this.chains.get(key) ?? Promise.resolve()
    const run = previous.then(() => {
      doc.updatedAt = this.now()
      return writeJson(this.file(key), doc)
    })
    this.chains.set(key, run.catch(() => {}))
    return run
  }
}
