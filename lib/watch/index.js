/**
 * The task watcher: one durable ledger and one scheduler per Host, plus the
 * surface every delivery channel (DSH tools, MCP, dashboard) calls.
 *
 * The ledger is authoritative. A channel only submits, cancels, claims and
 * acks; nothing here owns a task, and a sample failure is data rather than an
 * exception, so a broken server can never take a Host load down.
 */
import { TaskLedger, TASK_KINDS } from './ledger.js'
import { WatchScheduler, normalizeCriteria, normalizePollInterval } from './scheduler.js'
import { describePredicate, validatePredicate } from './predicates.js'
import { sampleSimulation, submitSimulationTask, submittedSpectre } from './checker.js'
import { authorizeCodexWake, createCodexWaker } from './codex.js'
import { staleReasonFor } from './stale.js'
import { parallelTiming } from './spectre.js'
import { createSessionWaker } from './wake.js'
import { WatchGoalGate } from './goal-gate.js'
import { createBriefNotifier } from './notify.js'
import { resolveScriptPath } from '../script-source.js'
import { fileExistsSync } from '../util.js'

export const MAX_STATE_TASKS = 40
export const MAX_STATE_TASKS_PER_CONNECTION = 20
export const MAX_LIST_TASKS = 50
export const MAX_BRIEF_BODY = 2_000
export const DEFAULT_CHECKER_TIMEOUT_SEC = 120
export const MAX_CHECKER_TIMEOUT_SEC = 3_600
export const DEFAULT_WAIT_MS = 60_000
export const MAX_WAIT_MS = 300_000

const LIVE_RUNTIME_STATES = ['running', 'waiting']
const STATE_REFRESH_MS = 50

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

function text(value, limit = 200) {
  return String(value ?? '').trim().slice(0, limit)
}

function clampInt(value, min, max, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.floor(parsed)))
}

function normalizeOrigin(input) {
  const origin = input && typeof input === 'object' ? input : {}
  return {
    kind: text(origin.kind, 40) || 'unknown',
    agentId: text(origin.agentId, 200),
    sessionId: text(origin.sessionId, 200),
    client: text(origin.client, 200),
    ...(origin.kind === 'mcp' && origin.keyId ? { keyId: text(origin.keyId, 80) } : {}),
  }
}

// Older MCP tasks store the display name in <token display name>_<session id>.
// Never project the transport session id or an unrecognized agent identifier.
function dashboardOrigin({ kind, sessionId, agentId, client, keyId } = {}) {
  if (kind === 'dsh') return { kind, sessionId }
  if (kind !== 'mcp') return { kind: kind || 'unknown' }
  const suffix = '_' + sessionId
  const keyName = sessionId && agentId?.endsWith(suffix) ? agentId.slice(0, -suffix.length) : ''
  return { kind, keyName, keyId: keyId || '', client }
}

// Apply both dashboard limits to active watches first, then recent history.
function queueOrder(left, right) {
  return Number(right.state === 'watching') - Number(left.state === 'watching') || right.createdAt - left.createdAt
}

// Expose bounded progress data, not remote log paths or checker-specific details.
function sampleProgress(status, stoppedAt, samples) {
  const percent = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : undefined
  const seconds = value => Number.isFinite(value) && value >= 0 ? value : undefined
  const details = status?.details
  const timing = row => {
    const fields = {}
    for (const key of ['startedAt', 'endedAt']) {
      if (Number.isSafeInteger(row?.[key]) && row[key] > 0 && row[key] <= 8.64e15) fields[key] = row[key]
    }
    if (seconds(row?.runtimeSeconds) !== undefined) fields.runtimeSeconds = row.runtimeSeconds
    return fields
  }
  const runs = Array.isArray(details?.runs) ? details.runs.slice(0, 16).map(run => {
    const fields = timing(run)
    // Older checkers did not timestamp a finished run without an exit receipt.
    if (!fields.endedAt && (run?.state === 'finished' || run?.state === 'failed')) {
      const first = samples.find(sample => {
        const rows = sample?.status?.details?.runs
        return Array.isArray(rows) && rows.some(row => row?.state === run.state && row.name === run.name &&
          row.log === run.log && row.startedAt === run.startedAt && row.logId === run.logId)
      })
      Object.assign(fields, timing({ endedAt: first?.at }))
    }
    return {
      name: text(run?.name, 80), progress: percent(run?.progress), phase: text(run?.phase, 80) || undefined,
      etaSeconds: seconds(run?.etaSeconds), state: text(run?.state, 40), ...fields,
    }
  }) : undefined
  return {
    ...timing({ endedAt: stoppedAt }),
    ...parallelTiming(runs),
    ...timing(details),
    progress: percent(status?.progress),
    etaSeconds: seconds(details?.etaSeconds),
    phase: text(details?.phase, 80) || undefined,
    runs,
  }
}

/** One bounded row: what a list, the dashboard and a brief view all need. */
function projectTask(task, briefs = []) {
  const last = Array.isArray(task.samples) ? task.samples.at(-1) : undefined
  const brief = briefs.at(-1)
  return {
    connectionId: task.connectionId,
    id: task.id,
    kind: task.kind,
    state: task.state,
    subInstanceId: task.subInstanceId || undefined,
    // Resource probes and local checkers do not attach their session to a bridge.
    ...(task.kind === 'wait_for_simulation' && task.request?.connect === true ? { usesBridge: true } : {}),
    label: text(task.request?.label) || undefined,
    condition: task.kind === 'wait_for_resource' ? describePredicate(task.request?.predicate) : undefined,
    pollIntervalMs: task.pollIntervalMs,
    nextSampleAt: task.nextSampleAt,
    consecutive: task.consecutive,
    requiredConsecutive: task.requiredConsecutive,
    consecutiveErrors: task.consecutiveErrors,
    lastError: task.lastError || undefined,
    staleReason: task.staleReason || undefined,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    sampleCount: Array.isArray(task.samples) ? task.samples.length : 0,
    lastSample: last
      ? {
          at: last.at,
          // Acknowledging a brief changes updatedAt, not the time sampling stopped.
          ...sampleProgress(last.status, task.terminal?.at ?? (task.state !== 'watching' ? last.at : undefined), task.samples),
          ok: last.ok === true,
          summary: text(last.status?.summary, 400) || undefined,
          error: last.error || undefined,
        }
      : undefined,
    brief: brief
      ? {
          id: brief.id,
          criterion: brief.criterion,
          state: brief.state,
          attempts: brief.attempts,
          body: String(brief.body ?? '').slice(0, MAX_BRIEF_BODY),
        }
      : undefined,
  }
}

export class TaskWatcher {
  constructor({
    manager,
    store,
    log,
    dataDir,
    now = () => Date.now(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    ledger,
    scheduler,
    waker,
    codexWaker,
    notifier,
  } = {}) {
    this.manager = manager
    this.store = store
    this.log = log
    this.now = now
    this.setTimer = setTimer
    this.clearTimer = clearTimer
    this.ledger = ledger ?? new TaskLedger({ dataDir, now, setTimer, clearTimer, log })
    this.scheduler = scheduler ?? new WatchScheduler({
      ledger: this.ledger,
      sample: (task, connectionId, probes) => this.#sample(task, connectionId, probes),
      connections: () => this.#connectionIds(),
      context: (connectionId, task) => this.#observe(connectionId, task, { count: true }),
      notify: (event) => this.#onEvent(event),
      log: (level, message) => this.#log(level, message),
      now,
      setTimer,
      clearTimer,
    })
    this.missingRuntimes = new Map()
    this.stateRows = []
    this.dashboardRows = []
    this.goalGate = new WatchGoalGate({ ctx: manager?.ctx, store, log })
    this.goalSessions = new Map()
    this.refreshTail = Promise.resolve()
    this.stateTimer = undefined
    this.waiters = new Set()
    this.listeners = new Set()
    this.disposed = false
    this.codexWaker = codexWaker ?? createCodexWaker({ store, ledger: this.ledger, log })
    this.waker = waker ?? createSessionWaker({
      ctx: manager?.ctx,
      ledger: this.ledger,
      log: (level, message) => this.#log(level, message),
    })
    this.notifier = notifier ?? createBriefNotifier({
      ledger: this.ledger,
      store,
      log: (level, message) => this.#log(level, message),
      setTimer,
      clearTimer,
    })
  }

  /** Arms the scheduler and reads the first state projection. */
  async start() {
    await this.scheduler.start()
    await this.#refreshState({ recover: true })
  }

  async dispose() {
    this.disposed = true
    this.goalGate.dispose()
    if (this.stateTimer) this.clearTimer(this.stateTimer)
    this.stateTimer = undefined
    for (const waiter of [...this.waiters]) waiter.finish('closed')
    this.listeners.clear()
    this.scheduler.dispose()
    await this.ledger.dispose()
  }

  /** Bounded rows for `manager.getState()`; never reads the disk. */
  stateTasks({ includeOrigin = false } = {}) {
    return includeOrigin ? this.dashboardRows : this.stateRows.map(({ origin, ...row }) => row)
  }

  /**
   * Every channel that must react to a sample outcome or a ledger change
   * subscribes here and gets the scheduler events plus a `publish` for every
   * submit, cancel, claim, ack and sweep. Returns the unsubscribe.
   */
  subscribe(listener) {
    if (typeof listener !== 'function') return () => {}
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  // -- tasks ---------------------------------------------------------------

  /**
   * Accepts one watch request. A simulation checker is test-run first: a
   * contract violation is reported as `{ ok: false, error, tail }` and nothing
   * is stored, so a watch that could never report anything never exists.
   */
  async submit({ connection, kind, request = {}, origin, subInstance, pollIntervalMs, id } = {}) {
    const target = this.#connection(connection)
    if (target.enabled === false) throw new Error(`connection ${target.name || target.id} is disabled`)
    if (!TASK_KINDS.includes(kind)) {
      throw new Error(`unknown watch kind ${kind || '(missing)'}; expected one of ${TASK_KINDS.join(', ')}`)
    }
    const wake = authorizeCodexWake(this.store, origin, request.wake)
    const spectre = submittedSpectre(kind, request)
    request = { ...request, wake, spectre }
    const interval = normalizePollInterval(pollIntervalMs ?? request.pollIntervalMs)
    const subInstanceId = subInstance ? this.#subInstanceId(target, subInstance) : ''
    const stored = kind === 'wait_for_resource'
      ? await this.#submitResource(target, { request, origin, subInstanceId, interval, id })
      : await this.#submitSimulation(target, { request, origin, subInstanceId, interval, id })
    if (stored.ok === false) return stored
    if (wake && stored.brief) this.#queueCodex({ connectionId: target.id, taskId: stored.task.id, brief: stored.brief })
    await this.scheduler.refresh()
    await this.#publish()
    return stored
  }

  async list({ connection, state = '', limit = MAX_LIST_TASKS } = {}) {
    const target = this.#connection(connection)
    const [tasks, briefs] = await Promise.all([this.ledger.list(target.id), this.ledger.briefs(target.id)])
    const wanted = text(state, 40)
    const byTask = new Map()
    for (const brief of briefs) {
      const list = byTask.get(brief.taskId) ?? []
      list.push(brief)
      byTask.set(brief.taskId, list)
    }
    const rows = tasks
      .filter((task) => !wanted || task.state === wanted)
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, clampInt(limit, 1, MAX_LIST_TASKS, MAX_LIST_TASKS))
      .map((task) => projectTask(task, byTask.get(task.id) ?? []))
    return {
      ok: true,
      connectionId: target.id,
      tasks: rows,
      pendingBriefs: briefs.filter((brief) => brief.state === 'pending').length,
    }
  }

  async status({ connection, task } = {}) {
    const target = this.#connection(connection)
    const found = await this.ledger.get(target.id, text(task, 80))
    if (!found) throw new Error(`unknown task ${task || '(missing)'} on connection ${target.name || target.id}`)
    return { ok: true, connectionId: target.id, task: found, briefs: await this.ledger.briefs(target.id, found.id) }
  }

  async cancel({ connection, task } = {}) {
    const target = this.#connection(connection)
    const found = await this.ledger.get(target.id, text(task, 80))
    if (!found) throw new Error(`unknown task ${task || '(missing)'} on connection ${target.name || target.id}`)
    const cancelled = await this.ledger.cancel(target.id, found.id)
    this.missingRuntimes.delete(`${target.id}::${found.id}`)
    await this.scheduler.refresh()
    await this.#publish()
    return { ok: true, connectionId: target.id, task: cancelled }
  }

  /** Removes one terminal task and its briefs; a watching task must be cancelled first. */
  async clean({ connection, task } = {}) {
    const target = this.#connection(connection)
    const found = await this.ledger.get(target.id, text(task, 80))
    if (!found) throw new Error(`unknown task ${task || '(missing)'} on connection ${target.name || target.id}`)
    const result = await this.ledger.remove(target.id, found.id)
    this.missingRuntimes.delete(`${target.id}::${found.id}`)
    await this.scheduler.refresh()
    await this.#publish()
    return { ok: true, connectionId: target.id, removed: result.removed }
  }

  /** Explicitly scoped: never default a destructive bulk action to another bridge. */
  async cleanHistory({ connection } = {}) {
    if (typeof connection !== 'string' || !connection.trim()) throw new Error('connection is required to clean history')
    // A deleted profile can still have a dashboard group. Match its exact ID
    // before resolving aliases, never treating an arbitrary path as a ledger.
    const connectionId = (await this.#connectionIds()).includes(connection) ? connection : this.#connection(connection).id
    const removed = await this.ledger.removeHistory(connectionId)
    for (const id of removed) this.missingRuntimes.delete(`${connectionId}::${id}`)
    await this.scheduler.refresh()
    await this.#publish()
    return { ok: true, connectionId, removed: removed.length }
  }

  // -- briefs --------------------------------------------------------------

  /** Leases the pending briefs of one connection; the pull fallback for a wake. */
  async claim({ connection, task = '', owner = '', leaseMs } = {}) {
    const target = this.#connection(connection)
    const claimed = await this.ledger.claim(target.id, {
      taskId: text(task, 80),
      owner: text(owner, 200),
      ...(leaseMs === undefined ? {} : { leaseMs }),
    })
    if (claimed.length) await this.#publish()
    return { ok: true, connectionId: target.id, briefs: claimed }
  }

  async ack({ connection, briefId, leaseId } = {}) {
    const target = this.#connection(connection)
    const result = await this.ledger.ack(target.id, { briefId: text(briefId, 80), leaseId: text(leaseId, 80) })
    if (result.ok) await this.#publish()
    return { ...result, connectionId: target.id }
  }

  /**
   * Long-poll: claim the pending briefs of one connection as soon as one
   * exists. `reason` is `brief`, `timeout` (no brief yet, the task keeps
   * sampling) or `closed` (the caller went away and left no waiter behind).
   */
  async wait({ connection, task = '', timeoutMs = DEFAULT_WAIT_MS, owner = '', leaseMs, signal } = {}) {
    const target = this.#connection(connection)
    const wanted = text(task, 80)
    const deadline = this.now() + clampInt(timeoutMs, 0, MAX_WAIT_MS, DEFAULT_WAIT_MS)
    for (;;) {
      const claimed = await this.claim({ connection: target.id, task: wanted, owner, leaseMs })
      if (claimed.briefs.length) return { ...claimed, reason: 'brief' }
      const remaining = deadline - this.now()
      if (remaining <= 0) return { ok: true, connectionId: target.id, briefs: [], reason: 'timeout' }
      if ((await this.#untilBrief(target.id, wanted, remaining, signal)) === 'closed') {
        return { ok: true, connectionId: target.id, briefs: [], reason: 'closed' }
      }
    }
  }

  /** Pending briefs across every ledger, so a reconnecting client can be told. */
  async pendingBriefCount() {
    let total = 0
    for (const connectionId of await this.#connectionIds()) {
      try {
        total += await this.ledger.pendingBriefCount(connectionId)
      } catch (error) {
        this.#log('warn', `could not count the pending briefs for ${connectionId}: ${messageOf(error)}`)
      }
    }
    return total
  }

  // -- notifier ------------------------------------------------------------

  /** The stored out-of-band notifier, or why it cannot be used. */
  notifierStatus() {
    return this.notifier.status()
  }

  /** Stores or removes the out-of-band notifier; an invalid one is rejected. */
  async configureNotifier(input) {
    const status = await this.notifier.configure(input)
    await this.#publish()
    return status
  }

  /** Delivers the briefs that are still pending, on one connection or on every ledger. */
  async flushNotifier({ connection } = {}) {
    const ids = connection ? [this.#connection(connection).id] : await this.#connectionIds()
    const runs = []
    for (const connectionId of ids) runs.push(await this.notifier.flush(connectionId))
    return { ok: true, runs }
  }

  // -- maintenance ---------------------------------------------------------

  /** Classifies stale tasks now, then trims rings, deliveries and old terminals. */
  async sweep({ connection } = {}) {
    const ids = connection ? [this.#connection(connection).id] : await this.#connectionIds()
    const stale = []
    const removed = []
    for (const connectionId of ids) {
      let tasks
      try {
        tasks = await this.ledger.list(connectionId)
      } catch (error) {
        this.#log('warn', `could not read the task ledger for ${connectionId}: ${messageOf(error)}`)
        continue
      }
      for (const task of tasks) {
        if (task.state !== 'watching') continue
        const observed = await this.#observe(connectionId, task, { count: false })
        const reason = staleReasonFor(task, { now: this.now(), ...observed })
        if (!reason) continue
        await this.ledger.patch(connectionId, task.id, {
          state: 'stale',
          staleReason: reason,
          nextSampleAt: 0,
          samplingAt: 0,
        })
        stale.push({ connectionId, taskId: task.id, reason })
      }
      const result = await this.ledger.sweep(connectionId)
      for (const taskId of result.removed) removed.push({ connectionId, taskId })
    }
    await this.scheduler.refresh()
    await this.#publish()
    return { ok: true, stale, removed }
  }

  // -- internals -----------------------------------------------------------

  #log(level, message) {
    this.log?.(level, `watch: ${message}`)
  }

  #connection(ref) {
    const id = this.manager.connectionRef(ref)
    const connection = this.store.connection(id)
    if (!connection) throw new Error(`unknown connection ${ref ?? id}`)
    return connection
  }

  #subInstanceId(connection, value) {
    const wanted = String(value ?? '').trim()
    const found = (connection.subInstances ?? []).find(
      (item) => item.id === wanted || item.name === wanted || item.workDir === wanted,
    )
    if (!found) throw new Error(`unknown sub-instance ${wanted} for connection ${connection.name || connection.id}`)
    return found.id
  }

  async #connectionIds() {
    const ids = new Set()
    try {
      for (const connection of this.store.snapshot().connections ?? []) {
        if (connection?.id) ids.add(String(connection.id))
      }
    } catch (error) {
      this.#log('warn', `could not list the connections to watch: ${messageOf(error)}`)
    }
    try {
      for (const id of await this.ledger.connectionIds()) ids.add(id)
    } catch {
      // A ledger directory that cannot be read contributes no ids.
    }
    return [...ids]
  }

  /** A runtime this task may sample through, or undefined for a local run. */
  #liveRuntime(connectionId, subInstanceId = '', exact = false) {
    const connection = this.store.connection(connectionId)
    const keys = []
    if (subInstanceId && connection) {
      const sub = (connection.subInstances ?? []).find((item) => item.id === subInstanceId)
      if (sub) keys.push(this.manager.runtimeKeyFor?.(connection, sub))
    }
    if (!exact || !subInstanceId) keys.push(`rt_${connectionId}`)
    for (const key of keys) {
      const runtime = key ? this.manager.runtimes?.get?.(key) : undefined
      if (runtime && (exact ? runtime.state === 'running' : LIVE_RUNTIME_STATES.includes(runtime.state))) return runtime
    }
    return undefined
  }

  #checkerAvailable(task) {
    const filePath = task?.request?.filePath
    if (!filePath) return true
    return fileExistsSync(filePath)
  }

  /**
   * The facts stale classification needs. `count` advances the "consecutive
   * intervals without a runtime" counter, so a sweep can observe without
   * spending an interval.
   */
  async #observe(connectionId, task, { count = false } = {}) {
    const connection = this.store.connection(connectionId)
    const checkerAvailable = task.kind === 'wait_for_simulation' ? this.#checkerAvailable(task) : true
    // A resource probe and a checker that needs no client both sample without a
    // runtime, so only a task that asked for the bridge client can go stale for it.
    const needsRuntime = task.kind === 'wait_for_simulation' && task.request?.connect === true
    const key = `${connectionId}::${task.id}`
    if (!needsRuntime) {
      this.missingRuntimes.delete(key)
      return { connection, runtimeMissingIntervals: 0, checkerAvailable }
    }
    const live = Boolean(this.#liveRuntime(connectionId, task.subInstanceId, !!task.request?.spectre))
    if (live) this.missingRuntimes.delete(key)
    else if (count) {
      // One interval spends one observation. A deferred task stays due and the
      // scheduler re-observes it on every retry tick while a sample is in
      // flight, so counting every look would spend three intervals in seconds.
      const entry = this.missingRuntimes.get(key) ?? { intervals: 0, at: undefined }
      const now = this.now()
      if (entry.at === undefined || now - entry.at >= normalizePollInterval(task?.pollIntervalMs)) {
        entry.intervals += 1
        entry.at = now
        this.missingRuntimes.set(key, entry)
      }
    }
    return { connection, runtimeMissingIntervals: this.missingRuntimes.get(key)?.intervals ?? 0, checkerAvailable }
  }

  async #sample(task, connectionId, probes) {
    if (task.kind === 'wait_for_resource') {
      const predicate = task.request?.predicate
      // One probe already collects all non-disk metrics. Keep distinct paths
      // and deadlines isolated so a stalled mount cannot break other checks.
      const options = {
        paths: predicate?.path ? [predicate.path] : [],
        timeoutSec: clampInt(task.request?.timeoutSec, 5, 300, 20),
      }
      const key = JSON.stringify(options)
      if (!probes.has(key)) probes.set(key, this.manager.probeResources(connectionId, options))
      const result = await probes.get(key)
      return result.ok === true ? { ok: true, status: { metrics: result.metrics } } : { ok: false, error: result.error }
    }
    return sampleSimulation({ run: (options) => this.#runChecker(options, connectionId, task), task })
  }

  #runChecker(options, connectionId, task) {
    const runtime = this.#liveRuntime(connectionId, task?.subInstanceId, !!task?.request?.spectre)
    if (task?.request?.spectre && !runtime) throw new Error('Spectre extractor requires a running bridge runtime on the selected connection')
    return this.manager.runSampleScript({
      code: options.code,
      filePath: options.filePath,
      timeoutSec: clampInt(options.timeoutSec, 5, MAX_CHECKER_TIMEOUT_SEC, DEFAULT_CHECKER_TIMEOUT_SEC),
      description: `watch checker ${task?.id ?? ''}`.trim(),
      connect: task?.request?.connect === true,
      // Samples never share a process with an agent session.
      sessionId: `watch:${connectionId}`,
      ...(runtime ? { runtime: runtime.id } : { local: true }),
    })
  }

  async #submitResource(target, { request, origin, subInstanceId, interval, id }) {
    const validated = validatePredicate(request.predicate)
    if (!validated.ok) throw new Error(validated.error)
    const requiredConsecutive = clampInt(request.requiredConsecutive, 1, 10, 2)
    const task = await this.ledger.submit(target.id, {
      id,
      kind: 'wait_for_resource',
      subInstanceId,
      origin: normalizeOrigin(origin),
      request: {
        ...(request.wake ? { wake: request.wake } : {}),
        predicate: validated.predicate,
        requiredConsecutive,
        label: text(request.label),
        timeoutSec: clampInt(request.timeoutSec, 5, 300, 20),
      },
      pollIntervalMs: interval,
      requiredConsecutive,
      nextSampleAt: this.now() + interval,
    })
    return { ok: true, connectionId: target.id, task }
  }

  async #submitSimulation(target, { request, origin, subInstanceId, interval, id }) {
    const code = typeof request.code === 'string' ? request.code : ''
    const rawPath = typeof request.filePath === 'string' ? request.filePath.trim() : ''
    if (code.trim() && rawPath) throw new Error('pass either code or path to a checker, not both')
    if (!request.spectre && !code.trim() && !rawPath) throw new Error('a checker needs inline code or a path to a Python file')
    const stored = {
      ...(request.wake ? { wake: request.wake } : {}),
      ...(request.spectre ? { extractor: 'spectre', spectre: request.spectre }
        : code.trim() ? { code } : { filePath: resolveScriptPath(rawPath, request.cwd) }),
      label: text(request.label),
      criteria: normalizeCriteria(request.criteria),
      timeoutSec: clampInt(request.timeoutSec, 5, MAX_CHECKER_TIMEOUT_SEC, DEFAULT_CHECKER_TIMEOUT_SEC),
      connect: !!request.spectre || request.connect === true,
    }
    const result = await submitSimulationTask({
      ledger: this.ledger,
      connectionId: target.id,
      request: stored,
      run: (options) => this.#runChecker(options, target.id, { id: 'submit', subInstanceId, request: stored }),
      origin: normalizeOrigin(origin),
      subInstanceId,
      id,
      pollIntervalMs: interval,
    })
    return result.ok === false ? result : { ...result, connectionId: target.id }
  }

  #queueCodex(event) {
    Promise.resolve().then(() => this.codexWaker.deliver(event.connectionId, event))
      .then(() => this.#scheduleStateRefresh())
      .catch((error) => this.#log('warn', 'could not queue Codex wake for ' + event.taskId + ': ' + messageOf(error)))
  }

  #onEvent(event) {
    if (event?.type === 'brief') {
      this.#log('info', `task ${event.taskId} on ${event.connectionId} produced a ${event.brief?.criterion ?? ''} brief`)
      this.#wake(event)
      this.#queueCodex(event)
      this.#notify(event)
      this.#notifyWaiters(event.connectionId, event.taskId)
    }
    this.#fan(event)
    this.#scheduleStateRefresh()
  }

  /** A listener must never fail a tick, a sample or a Host load. */
  #fan(event) {
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch (error) {
        this.#log('warn', `a watch listener failed: ${messageOf(error)}`)
      }
    }
  }

  /** Fire and forget: a wake must never fail a tick, a sample or a Host load. */
  #wake(event) {
    Promise.resolve(this.waker.deliver(event.connectionId, event))
      .then(() => this.#scheduleStateRefresh())
      .catch((error) => this.#log('warn', `could not wake the session for ${event.taskId}: ${messageOf(error)}`))
  }

  /** Fire and forget: a notifier run must never fail a tick, a sample or a Host load. */
  #notify(event) {
    Promise.resolve(this.notifier.deliver(event.connectionId, event))
      .then(() => this.#scheduleStateRefresh())
      .catch((error) => this.#log('warn', `could not notify for ${event.taskId}: ${messageOf(error)}`))
  }

  #scheduleStateRefresh() {
    if (this.disposed || this.stateTimer) return
    this.stateTimer = this.setTimer(() => {
      this.stateTimer = undefined
      return this.#refreshState()
        .then(() => this.manager.emit?.())
        .catch((error) => this.#log('warn', `could not refresh the task state: ${messageOf(error)}`))
    }, STATE_REFRESH_MS)
    this.stateTimer?.unref?.()
  }

  async #publish() {
    this.#notifyWaiters()
    this.#fan({ type: 'publish' })
    await this.#refreshState()
    this.manager.emit?.()
  }

  /**
   * A waiter sleeps until a brief for its connection (and task, when it named
   * one) appears. Every waiter wakes on a brief event and on any ledger
   * mutation, so a brief created without an event is still claimed.
   */
  #untilBrief(connectionId, taskId, timeoutMs, signal) {
    if (signal?.aborted || this.disposed) return Promise.resolve('closed')
    return new Promise((resolve) => {
      let timer
      const onAbort = () => waiter.finish('closed')
      const waiter = {
        connectionId,
        taskId,
        done: false,
        finish: (reason) => {
          if (waiter.done) return
          waiter.done = true
          this.waiters.delete(waiter)
          if (timer) this.clearTimer(timer)
          signal?.removeEventListener?.('abort', onAbort)
          resolve(reason)
        },
      }
      this.waiters.add(waiter)
      timer = this.setTimer(() => waiter.finish('timeout'), timeoutMs)
      timer?.unref?.()
      signal?.addEventListener?.('abort', onAbort, { once: true })
    })
  }

  #notifyWaiters(connectionId = '', taskId = '') {
    for (const waiter of [...this.waiters]) {
      if (connectionId && waiter.connectionId !== connectionId) continue
      if (waiter.taskId && taskId && waiter.taskId !== taskId) continue
      waiter.finish('brief')
    }
  }

  // A submit must not return ahead of its goal hold, or be overwritten by
  // an older timer refresh that had already read part of the ledger.
  #refreshState(options) {
    const refresh = this.refreshTail.then(() => this.#projectState(options))
    this.refreshTail = refresh.catch(() => {})
    return refresh
  }

  async #projectState({ recover = false } = {}) {
    if (this.disposed) return
    const sessions = new Map()
    const rows = []
    const activeOverflow = []
    for (const connectionId of await this.#connectionIds()) {
      let tasks
      let briefs
      try {
        tasks = await this.ledger.list(connectionId)
        // Use the full ledger, not the dashboard's truncated projection.
        sessions.set(connectionId, tasks.filter(task => task.state === 'watching' && task.origin?.kind === 'dsh')
          .map(task => task.origin.sessionId).filter(Boolean))
        briefs = await this.ledger.briefs(connectionId)
      } catch (error) {
        if (!sessions.has(connectionId)) sessions.set(connectionId, this.goalSessions.get(connectionId) ?? [])
        this.#log('warn', `could not project the task state for ${connectionId}: ${messageOf(error)}`)
        continue
      }
      const byTask = new Map()
      for (const brief of briefs) {
        const list = byTask.get(brief.taskId) ?? []
        list.push(brief)
        byTask.set(brief.taskId, list)
      }
      // Recover a host exit between terminal persistence and dispatch. Reserved
      // briefs are never replayed, even after the delivery ring rolls over.
      if (recover) {
        for (const task of tasks) {
          if (task.request?.wake?.adapter !== 'codex') continue
          for (const brief of byTask.get(task.id) ?? []) {
            if (brief.state === 'pending' && !brief.codexReserved) this.#queueCodex({ connectionId, taskId: task.id, brief })
          }
        }
      }
      for (const [index, task] of tasks.slice().sort(queueOrder).entries()) {
        const overflow = index >= MAX_STATE_TASKS_PER_CONNECTION
        if (overflow && task.state !== 'watching') break
        if (overflow && task.origin?.kind !== 'dsh') continue
        const target = overflow ? activeOverflow : rows
        target.push({ ...projectTask(task, byTask.get(task.id) ?? []), origin: dashboardOrigin(task.origin) })
      }
    }
    if (this.disposed) return
    this.goalSessions = sessions
    this.goalGate.sync(new Set([...sessions.values()].flat()))
    rows.sort(queueOrder)
    this.stateRows = rows.slice(0, MAX_STATE_TASKS)
    // Every DSH watch needs a navigable sidebar row even past the dashboard
    // limits. Keep history and the origin-free MCP projection bounded as before.
    this.dashboardRows = this.stateRows.concat(activeOverflow, rows.slice(MAX_STATE_TASKS)
      .filter(row => row.state === 'watching' && row.origin?.kind === 'dsh')).sort(queueOrder)
  }
}

export function createTaskWatcher(options = {}) {
  return new TaskWatcher(options)
}
