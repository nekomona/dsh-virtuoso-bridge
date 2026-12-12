/** MCP tool handlers. Every handler calls the same BridgeManager methods as the DSH tools. */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const MAX_TEXT = 200000

export function createHandlers({ manager, store, log }) {
  const raw = {}

  // -- helpers -----------------------------------------------------------
  function result(text, structured, isError = false) {
    return {
      content: text ? [{ type: 'text', text: clip(String(text)) }] : [],
      structuredContent: structured === undefined ? undefined : structured,
      isError,
    }
  }

  function fail(error, extra) {
    const message = error && error.message ? error.message : String(error)
    return result('FAILED: ' + message, Object.assign({ ok: false, error: { message, code: error && error.code } }, extra || {}), true)
  }

  function withCiw(value, structured) {
    const ciw = value && value.ciw
    if (!ciw) return result(jsonText(structured), structured)
    const block = formatCiw(ciw)
    const response = result((block ? block + '\n\n' : '') + jsonText(structured), Object.assign({}, structured, { ciw }))
    return response
  }

  function formatCiw(ciw) {
    if (!ciw) return ''
    if (typeof ciw === 'string') return ciw
    const warnings = Number(ciw.warnings || 0)
    const errors = Number(ciw.errors || 0)
    const other = Number(ciw.other || 0)
    const lines = Array.isArray(ciw.lines) ? ciw.lines : []
    const head = '--- CIW: ' + warnings + ' warning(s), ' + errors + ' error(s)' + (other ? ', ' + other + ' other line(s)' : '') + ' ---'
    return lines.length ? head + '\n' + lines.join('\n') : head
  }

  function jsonText(value) {
    try {
      return JSON.stringify(value, null, 2)
    } catch {
      return String(value)
    }
  }

  function clip(text) {
    return text.length <= MAX_TEXT ? text : text.slice(0, MAX_TEXT) + '\n...[truncated]'
  }

  function compactRuntime(runtime) {
    try {
      return manager.compactRuntime(runtime)
    } catch {
      return runtime
    }
  }

  function compactConnection(connection) {
    try {
      return manager.compactConnection(connection)
    } catch {
      return connection
    }
  }

  function activeActions() {
    try {
      return [...manager.actions.values()].filter((action) => action.state === 'running')
    } catch {
      return []
    }
  }

  function api(target, method, args, kwargs, timeoutSec) {
    return manager.callApi({
      target: target || 'client',
      method,
      args: args || [],
      kwargs: kwargs || {},
      timeoutSec: timeoutSec || 600,
      agentId: 'mcp',
    })
  }

  function apiValue(value) {
    return value && Object.prototype.hasOwnProperty.call(value, 'result') ? value.result : value
  }

  function signalSummary(data, wanted) {
    if (!data || typeof data !== 'object') return {}
    const keys = wanted && wanted.length ? wanted : Object.keys(data).slice(0, 20)
    const out = {}
    for (const key of keys) {
      const series = data[key]
      if (!Array.isArray(series)) continue
      const numeric = series.filter((item) => typeof item === 'number' && Number.isFinite(item))
      out[key] = {
        samples: series.length,
        min: numeric.length ? Math.min(...numeric) : undefined,
        max: numeric.length ? Math.max(...numeric) : undefined,
        mean: numeric.length ? numeric.reduce((sum, item) => sum + item, 0) / numeric.length : undefined,
      }
    }
    return out
  }

  // -- inspection --------------------------------------------------------
  raw.vb_status = async (args) => {
    const settled = args.wait_ms ? await manager.waitForStartSettled(args.wait_ms) : !manager.hasPendingStart()
    await manager.refreshDialogEvidence().catch(() => {})
    const state = manager.getAgentState()
    const sections = Array.isArray(args.sections) && args.sections.length ? args.sections : undefined
    const selected = sections
      ? Object.fromEntries(sections.map((key) => [key, state ? state[key] : undefined]))
      : state
    return result('OK pending=' + (!settled) + '\n' + jsonText(selected), { pending: !settled, state: selected })
  }

  raw.vb_connections = async (args) => {
    const connections = store
      .snapshot()
      .connections.filter((connection) => args.include_disabled === true || connection.enabled !== false)
      .map((connection) => compactConnection(manager.publicConnection(connection)))
    return result('OK connections=' + connections.length + '\n' + jsonText(connections), { connections })
  }

  raw.vb_instances = async (args) => {
    const value = await manager.listInstances(args.connection, { timeoutSec: args.timeout_sec })
    return result('OK\n' + jsonText(value), { instances: value })
  }

  raw.vb_host_key = async (args) => {
    const probe = await manager.inspectHostKey(args.connection)
    const payload = {
      host: probe.host,
      resolvedHost: probe.resolvedHost,
      sshPort: probe.sshPort,
      source: probe.source,
      entries: probe.entries || [],
      unknown: probe.unknown || [],
      conflicts: probe.conflicts || [],
      error: probe.probe ? probe.probe.error : probe.error,
    }
    return result('OK fingerprints=' + payload.entries.length + '\n' + jsonText(payload), payload)
  }

  raw.vb_ping = async (args) => {
    const value = await manager.performAction('runtime.ping', { connection: args.connection, runtime: args.runtime })
    return result('OK\n' + jsonText(value), value)
  }

  raw.vb_test_connection = async (args) => {
    const value = await manager.testConnection(args.connection)
    return result('OK\n' + jsonText(value), value)
  }

  raw.vb_setup_status = async (args) => {
    const setup = await manager.refreshSetup(args.refresh === true)
    const compact = manager.compactSetup(setup)
    const payload = { setup: compact }
    if (args.preflight === true) payload.preflight = await manager.setup.preflight()
    return result('OK\n' + jsonText(payload), payload)
  }

  raw.vb_setup_diagnose = async () => {
    const diagnosis = await manager.diagnose()
    const payload = {
      ok: diagnosis.ok,
      checks: (diagnosis.checks || []).map((check) => ({ name: check.name, ok: check.ok, detail: check.detail })),
    }
    return result((payload.ok ? 'OK' : 'WARN') + '\n' + jsonText(payload), payload)
  }

  raw.vb_script_status = async (args) => {
    const job = manager.getScript(args.job_id)
    return result('OK\n' + jsonText(job), job)
  }

  raw.vb_script_list = async () => {
    const jobs = manager.listScripts()
    return result('OK jobs=' + (Array.isArray(jobs) ? jobs.length : 1) + '\n' + jsonText(jobs), { jobs })
  }

  raw.vb_api_describe = async (args) => {
    const value = await manager.describeApi({ target: args.target, method: args.method, depth: args.depth })
    return result('OK\n' + jsonText(value), value)
  }

  // -- lifecycle ---------------------------------------------------------
  raw.vb_start = async (args) => {
    const runtime = await manager.startRuntime(args.connection, {
      waitMs: args.wait_ms === undefined ? 15000 : args.wait_ms,
      subInstance: args.sub_instance || args.work_dir,
      agentId: 'mcp',
    })
    const payload = compactRuntime(runtime)
    return result('OK state=' + (payload && payload.state ? payload.state : 'unknown') + '\n' + jsonText(payload), payload)
  }

  raw.vb_stop = async (args) => {
    const active = activeActions()
    if (active.length && args.force !== true) {
      return fail(
        new Error('refusing to stop the shared runtime: ' + active.length + ' active operation(s); pass force=true'),
        { code: 'ACTIVE_ACTIONS', active: active.map((action) => ({ id: action.id, label: action.label, state: action.state })) },
      )
    }
    const runtime = await manager.stopRuntime(args.runtime || args.connection)
    const payload = compactRuntime(runtime)
    return result('OK\n' + jsonText(payload), payload)
  }

  raw.vb_restart = async (args) => {
    const runtime = await manager.startRuntime(args.connection, {
      waitMs: args.wait_ms === undefined ? 15000 : args.wait_ms,
      subInstance: args.sub_instance || args.work_dir,
      restart: true,
      agentId: 'mcp',
    })
    const payload = compactRuntime(runtime)
    return result('OK state=' + (payload && payload.state ? payload.state : 'unknown') + '\n' + jsonText(payload), payload)
  }

  raw.vb_select_instance = async (args) => {
    const chosen = await manager.selectInstance(args.connection, args.port, { restart: true, workDir: args.work_dir })
    return result('OK\n' + jsonText(chosen), chosen)
  }

  raw.vb_deploy_daemon = async (args) => {
    const value = await manager.deployDaemon(args.connection, { replace: args.replace === true })
    return result('OK\n' + jsonText(value), value)
  }

  raw.vb_evaluate = async (args) => {
    const timeout = args.timeout === undefined ? 60 : args.timeout
    const value = await api('client', 'execute_skill', [args.expr], { timeout }, timeout + 30)
    const payload = { result: apiValue(value), runtime: value && value.runtime }
    const response = withCiw(value, payload)
    response.content.unshift({ type: 'text', text: 'OK' })
    return response
  }

  raw.vb_api_call = async (args) => {
    const value = await api(args.target || 'client', args.method, args.args || [], args.kwargs || {}, args.timeout_sec)
    const payload = { result: apiValue(value), runtime: value && value.runtime, target: args.target || 'client', method: args.method }
    const response = withCiw(value, payload)
    response.content.unshift({ type: 'text', text: 'OK' })
    return response
  }

  raw.vb_script_run = async (args) => {
    if ((args.code ? 1 : 0) + (args.path ? 1 : 0) !== 1) throw new Error('exactly one of code or path is required')
    const job = await manager.runScript({
      description: args.description,
      runtime: args.runtime,
      connection: args.connection,
      code: args.code,
      filePath: args.path,
      cwd: process.cwd(),
      connect: args.connect,
      waitMs: args.wait_ms === undefined ? 5000 : args.wait_ms,
      timeoutSec: args.timeout_sec,
      agentId: 'mcp',
    })
    const payload = { job }
    const state = job && job.state ? job.state : 'unknown'
    return result('OK state=' + state + '\n' + jsonText(job), payload)
  }

  raw.vb_script_cancel = async (args) => {
    const job = await manager.cancelScript(args.job_id)
    return result('OK\n' + jsonText(job), { job })
  }

  // -- configuration -----------------------------------------------------
  raw.vb_trust_host = async (args) => {
    const value = await manager.trustHost(args.connection, args.fingerprint, { subInstance: args.sub_instance })
    return result('OK\n' + jsonText(value), value)
  }

  raw.vb_save_connection = async (args) => {
    const saved = await manager.saveConnection(args.config, args.secret)
    return result('OK created=' + Boolean(saved.created) + ' updated=' + Boolean(saved.updated) + '\n' + jsonText(compactConnection(saved)), {
      created: Boolean(saved.created),
      updated: Boolean(saved.updated),
      connection: compactConnection(saved),
    })
  }

  raw.vb_delete_connection = async (args) => {
    const deleted = await manager.deleteConnection(args.connection)
    return result('OK deleted=' + deleted, { deleted })
  }

  raw.vb_setup_install = async (args) => {
    const waitMs = args.wait_ms === undefined ? 20000 : args.wait_ms
    const outcome = await Promise.race([
      manager.install({ recreate: args.recreate === true, confirm: args.confirm === true, agentId: 'mcp' }).then((value) => ({ done: true, value })),
      new Promise((resolve) => setTimeout(() => resolve({ done: false }), waitMs)),
    ])
    if (!outcome.done) {
      return result('PENDING\n' + jsonText(manager.compactSetup(manager.setupStatus)), {
        pending: true,
        setup: manager.compactSetup(manager.setupStatus),
        message: 'installation is still running; poll vb_setup_status',
      })
    }
    const value = outcome.value || {}
    const payload = {
      ok: value.ok !== false,
      install: { ok: value.ok, version: value.version, warnings: value.warnings, needsConfirmation: value.needsConfirmation === true, message: value.message },
      setup: manager.compactSetup(manager.setupStatus),
      needsConfirmation: value.needsConfirmation === true,
    }
    return result((payload.ok ? 'OK' : 'FAILED') + '\n' + jsonText(payload), payload, value.ok === false)
  }

  raw.vb_setup_configure = async (args) => {
    let settings
    let source
    if (args.settings) settings = await manager.updateSettings(args.settings)
    if (args.source) source = await manager.updateSource(args.source)
    return result('OK\n' + jsonText({ settings, source }), { settings, source })
  }

  raw.vb_clear_cache = async (args) => {
    const value = await manager.clearCache(args.cache)
    return result('OK\n' + jsonText(value), value)
  }

  // -- extended domain verbs ---------------------------------------------
  raw.vb_list_libraries = async () => {
    const value = await api('client.library', 'list')
    const libs = apiValue(value)
    return withCiw(value, { libs })
  }

  raw.vb_list_cells = async (args) => {
    const lib = String(args.lib || '').replace(/"/g, '')
    const expr = 'let((lib out) lib=ddGetObj("' + lib + '") out=list() ' +
      'if(lib foreach(c lib~>cells out=cons(list(c~>name mapcar(lambda((v) v~>name) c~>views)) out))) out)'
    const value = await api('client', 'execute_skill', [expr])
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vb_check_schematic = async (args) => {
    const kwargs = args.view ? { view: args.view } : {}
    const value = await api('client.schematic', 'check_and_save', [args.lib, args.cell], kwargs, 180)
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vb_screenshot = async (args) => {
    const kwargs = {}
    if (args.target) kwargs.target = /^[0-9]+$/.test(String(args.target)) ? Number(args.target) : args.target
    if (args.path) kwargs.output = args.path
    const value = await api('client', 'screenshot', [], kwargs, 150)
    const payload = { result: apiValue(value) }
    const response = withCiw(value, payload)
    const output = payload.result && payload.result.output ? String(payload.result.output) : ''
    if (output) {
      try {
        const bytes = await readFile(output)
        if (bytes.length <= 2000000) response.content.push({ type: 'image', data: bytes.toString('base64'), mimeType: 'image/png' })
      } catch {
        // the saved path remains in structuredContent
      }
    }
    response.content.unshift({ type: 'text', text: 'OK' })
    return response
  }

  raw.vb_simulate = async (args) => {
    const value = await api('spectre', 'run_simulation', [args.netlist, {}], {}, args.timeout_sec || 3600)
    const payload = { result: apiValue(value) }
    return withCiw(value, payload)
  }

  raw.vb_read_waveform = async (args) => {
    let value
    let data
    try {
      value = await api('module:virtuoso_bridge.spectre.parsers', 'parse_spectre_psf_ascii', [{ $type: 'path', value: args.path }])
      const parsed = apiValue(value)
      data = parsed && parsed.data ? parsed.data : parsed
    } catch (first) {
      try {
        value = await api('module:virtuoso_bridge.spectre.parsers', 'parse_psf_ascii_directory', [{ $type: 'path', value: args.path }])
        data = apiValue(value)
      } catch {
        throw first
      }
    }
    const summary = signalSummary(data, args.signals)
    return withCiw(value, { path: args.path, stats: summary })
  }

  raw.vb_search_docs = async (args) => {
    const value = await api('client', 'search_docs', [args.query], { limit: args.limit })
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vb_lookup_skill = async (args) => {
    const value = await api('client', 'find_skill', [args.query])
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vb_describe_skill = async (args) => {
    const value = await api('client', 'find_skill', [args.func])
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vb_load_file = async (args) => {
    const value = await api('client', 'load_il', [args.path], { timeout: args.timeout_sec })
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vb_ciw = async (args) => {
    const runtime = manager.runtimeRef(args.runtime || '')
    if (!runtime) throw new Error('no managed runtime is available; start one first')
    const payload = await runtime.sidecar.request('ciw', { lines: args.lines }, 15000)
    return result('OK\n' + jsonText(payload), payload)
  }

  // -- watch tasks -------------------------------------------------------
  // A task belongs to the ledger, so these handlers only submit, inspect, claim
  // and ack; the origin records which session asked.

  function requireWatcher() {
    const watcher = manager.watcher
    if (!watcher) throw new Error('the task watcher is unavailable; see the plugin log')
    return watcher
  }

  function taskOrigin(context) {
    const session = context && context.session
    return {
      kind: 'mcp',
      agentId: 'mcp',
      sessionId: String(session?.id ?? ''),
      client: String(session?.client?.name ?? ''),
    }
  }

  /** A rejected checker is a tool error that still carries its output tail. */
  function taskFailure(value) {
    const message = typeof value.error === 'string' ? value.error : value.error?.message ?? 'the watch request failed'
    const tail = typeof value.tail === 'string' ? value.tail : ''
    const text = 'FAILED: ' + message + (tail ? '\nChecker output tail:\n' + tail : '')
    return result(text, { ok: false, error: { message }, tail: tail || undefined }, true)
  }

  raw.vb_task_submit = async (args, context) => {
    const filePath = typeof args.path === 'string' ? args.path.trim() : ''
    if (filePath && !path.isAbsolute(filePath)) throw new Error('the checker path must be absolute over MCP')
    const value = await requireWatcher().submit({
      connection: args.connection,
      kind: args.kind,
      subInstance: args.sub_instance,
      pollIntervalMs: args.poll_interval_ms,
      origin: taskOrigin(context),
      request: {
        label: args.label,
        predicate: args.predicate,
        requiredConsecutive: args.required_consecutive,
        code: args.code,
        filePath: filePath || undefined,
        criteria: args.criteria,
        timeoutSec: args.timeout_sec,
        connect: args.connect,
      },
    })
    if (value.ok === false) return taskFailure(value)
    const task = value.task
    const brief = value.brief ? ' brief=' + value.brief.id + ' criterion=' + value.brief.criterion : ''
    return result('OK task=' + task.id + ' state=' + task.state + brief + '\n' + jsonText(value), value)
  }

  raw.vb_task_list = async (args) => {
    const value = await requireWatcher().list({ connection: args.connection, state: args.state, limit: args.limit })
    return result('OK tasks=' + value.tasks.length + ' pendingBriefs=' + value.pendingBriefs + '\n' + jsonText(value), value)
  }

  raw.vb_task_status = async (args) => {
    const value = await requireWatcher().status({ connection: args.connection, task: args.task })
    return result('OK task=' + value.task.id + ' state=' + value.task.state + '\n' + jsonText(value), value)
  }

  raw.vb_task_cancel = async (args) => {
    const value = await requireWatcher().cancel({ connection: args.connection, task: args.task })
    return result('OK cancelled ' + value.task.id + '\n' + jsonText(value), value)
  }

  raw.vb_task_briefs = async (args, context) => {
    const origin = taskOrigin(context)
    const value = await requireWatcher().claim({
      connection: args.connection,
      task: args.task,
      owner: origin.sessionId || 'mcp',
      leaseMs: args.lease_ms,
    })
    return result('OK briefs=' + value.briefs.length + '\n' + jsonText(value), value)
  }

  raw.vb_task_ack = async (args) => {
    const value = await requireWatcher().ack({ connection: args.connection, briefId: args.brief, leaseId: args.lease })
    if (value.ok === false) return result('FAILED: ' + value.reason, value, true)
    return result('OK acked ' + (value.brief?.id ?? args.brief) + '\n' + jsonText(value), value)
  }

  raw.vb_task_wait = async (args, context) => {
    const origin = taskOrigin(context)
    const value = await requireWatcher().wait({
      connection: args.connection,
      task: args.task,
      timeoutMs: args.wait_ms,
      owner: origin.sessionId || 'mcp',
      leaseMs: args.lease_ms,
      signal: context?.signal,
    })
    const summary = value.briefs.length
      ? 'OK briefs=' + value.briefs.length
      : value.reason === 'closed'
        ? 'CLOSED the caller went away before a brief arrived'
        : 'TIMEOUT no brief yet on ' + value.connectionId + '; the task keeps sampling'
    return result(summary + '\n' + jsonText(value), value)
  }

  raw.vb_task_sweep = async (args) => {
    const value = await requireWatcher().sweep({ connection: args.connection })
    return result('OK stale=' + value.stale.length + ' removed=' + value.removed.length + '\n' + jsonText(value), value)
  }

  // The notifier is admin-scoped by the registry: it starts a program an
  // administrator configured, never one named by a brief.
  raw.vb_task_notify = async (args) => {
    const watcher = requireWatcher()
    if (args.action === 'show') {
      const value = watcher.notifierStatus()
      return result('OK configured=' + value.configured + '\n' + jsonText(value), value)
    }
    if (args.action === 'configure') {
      const value = await watcher.configureNotifier(
        args.enabled === false
          ? null
          : { argv: args.argv, mode: args.mode, file: args.file, timeoutSec: args.timeout_sec },
      )
      return result('OK configured=' + value.configured + '\n' + jsonText(value), value)
    }
    if (args.action === 'run') {
      const value = await watcher.flushNotifier(args.connection ? { connection: args.connection } : {})
      const delivered = value.runs.reduce((sum, run) => sum + run.delivered, 0)
      const failed = value.runs.reduce((sum, run) => sum + run.failed, 0)
      return result('OK delivered=' + delivered + ' failed=' + failed + '\n' + jsonText(value), value)
    }
    throw new Error('unknown action ' + args.action)
  }

  // Wrap every handler so a manager exception becomes an MCP tool error.
  const handlers = {}
  for (const [name, fn] of Object.entries(raw)) {
    handlers[name] = async (args, context) => {
      try {
        return await fn(args || {}, context || {})
      } catch (error) {
        if (log) log('warn', 'mcp tool ' + name + ' failed: ' + (error && error.message ? error.message : String(error)))
        return fail(error)
      }
    }
  }
  return handlers
}
