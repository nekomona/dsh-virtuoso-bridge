/** MCP tool handlers. Every handler calls the same BridgeManager methods as the DSH tools. */
import { bridgeGuide } from '../bridge-guide.js'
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
      return JSON.stringify(value)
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

  /** How the dashboard files this session's calls: its token name and session id. */
  function agentOf(context) {
    return String(context?.session?.agentId || 'mcp')
  }

  function api(target, method, args, kwargs, timeoutSec, ref) {
    return manager.callApi({
      target: target || 'client',
      method,
      args: args || [],
      kwargs: kwargs || {},
      timeoutSec: timeoutSec || 600,
      agentId: ref?.agentId || 'mcp',
      runtime: ref?.runtime,
      connection: ref?.connection,
    })
  }

  /** The runtime a call means: the argument the caller gave, else the live one. */
  const refOf = (args, context) => ({ runtime: args.runtime, connection: args.connection, agentId: agentOf(context) })

  /** One connection's slice of the agent state; an unknown name is an error, never a silent full answer. */
  function narrowToConnection(state, ref) {
    if (!ref) return state
    const connection = store.connection(ref)
    if (!connection) throw new Error('unknown connection ' + ref)
    const runtimeIds = new Set((state.runtimes || []).filter((runtime) => runtime.connectionId === connection.id).map((runtime) => runtime.id))
    return {
      ...state,
      connections: (state.connections || []).filter((item) => item.id === connection.id),
      runtimes: (state.runtimes || []).filter((runtime) => runtime.connectionId === connection.id),
      activeActions: (state.activeActions || []).filter((action) => runtimeIds.has(action.runtimeId)),
    }
  }

  /**
   * The index names every target and its methods; signatures, parameters and
   * docstrings stay behind an explicit target. The full index is ~300 kB.
   */
  function compactApiIndex(value) {
    if (!value || typeof value !== 'object' || !value.targets) return value
    const targets = {}
    for (const [name, target] of Object.entries(value.targets)) {
      targets[name] = {
        path: target.path,
        class: target.class,
        module: target.module,
        summary: target.summary,
        methods: (target.methods || []).map((method) => method.name),
        properties: (target.properties || []).map((property) => property.name ?? property),
        children: Object.keys(target.children || {}),
      }
    }
    return {
      runtime: value.runtime,
      targets,
      hint: 'This is the index. Call vbridge_api_describe with a target for signatures and parameters, and with target plus method for one docstring.',
    }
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
  raw.vbridge_status = async (args) => {
    if (args.help !== undefined) {
      if (typeof args.help !== 'string' || !Object.hasOwn(bridgeGuide, args.help)) throw new Error('Unknown bridge help topic')
      const guide = bridgeGuide[args.help]
      return result(guide, { topic: args.help, guide })
    }
    const settled = args.wait_ms ? await manager.waitForStartSettled(args.wait_ms) : !manager.hasPendingStart()
    await manager.refreshDialogEvidence().catch(() => {})
    const state = narrowToConnection(manager.getAgentState(), args.connection)
    const sections = Array.isArray(args.sections) && args.sections.length ? args.sections : undefined
    const aliases = { runtime: 'runtimes', connection: 'connections', actions: 'activeActions' }
    const selected = sections
      ? Object.fromEntries(sections.map(key => {
          if (state?.[key] !== undefined) return [key, state[key]]
          const field = key === 'dialogs' ? 'dialog' : key
          if (['daemon', 'instance', 'dialog'].includes(field)) {
            return [key, (state?.runtimes ?? []).map(r => ({ id: r.id, [field]: r[field] }))]
          }
          return [key, state?.[aliases[key]]]
        }))
      : state
    return result('OK pending=' + (!settled) + '\n' + jsonText(selected), { pending: !settled, state: selected })
  }

  raw.vbridge_connections = async (args) => {
    const connections = store
      .snapshot()
      .connections.filter((connection) => args.include_disabled === true || connection.enabled !== false)
      .map((connection) => compactConnection(manager.publicConnection(connection)))
    return result('OK connections=' + connections.length + '\n' + jsonText(connections), { connections })
  }

  raw.vbridge_instances = async (args) => {
    const value = await manager.listInstances(args.connection, { timeoutSec: args.timeout_sec })
    return result('OK\n' + jsonText(value), { instances: value })
  }

  raw.vbridge_host_key = async (args) => {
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

  raw.vbridge_ping = async (args) => {
    const value = await manager.performAction('runtime.ping', { connection: args.connection, runtime: args.runtime })
    return result('OK\n' + jsonText(value), value)
  }

  raw.vbridge_test_connection = async (args) => {
    const value = await manager.testConnection(args.connection)
    return result('OK\n' + jsonText(value), value)
  }

  raw.vbridge_setup_status = async (args) => {
    const setup = await manager.refreshSetup(args.refresh === true)
    const compact = manager.compactSetup(setup)
    const payload = { setup: compact }
    if (args.preflight === true) payload.preflight = await manager.setup.preflight()
    return result('OK\n' + jsonText(payload), payload)
  }

  raw.vbridge_setup_diagnose = async () => {
    const diagnosis = await manager.diagnose()
    const payload = {
      ok: diagnosis.ok,
      checks: (diagnosis.checks || []).map((check) => ({ name: check.name, ok: check.ok, detail: check.detail })),
    }
    return result((payload.ok ? 'OK' : 'WARN') + '\n' + jsonText(payload), payload)
  }

  raw.vbridge_script_status = async (args) => {
    const job = manager.getScript(args.job_id)
    return result('OK\n' + jsonText(job), job)
  }

  raw.vbridge_script_list = async () => {
    const jobs = manager.listScripts()
    return result('OK jobs=' + (Array.isArray(jobs) ? jobs.length : 1) + '\n' + jsonText(jobs), { jobs })
  }

  raw.vbridge_api_describe = async (args) => {
    const value = await manager.describeApi({
      target: args.target,
      method: args.method,
      depth: args.depth,
      runtime: args.runtime,
      connection: args.connection,
    })
    const payload = args.target || args.method ? value : compactApiIndex(value)
    return result('OK\n' + jsonText(payload), payload)
  }

  // -- lifecycle ---------------------------------------------------------
  raw.vbridge_start = async (args, context) => {
    const runtime = await manager.startRuntime(args.connection, {
      waitMs: args.wait_ms === undefined ? 15000 : args.wait_ms,
      subInstance: args.sub_instance || args.work_dir,
      agentId: agentOf(context),
    })
    const payload = compactRuntime(runtime)
    return result('OK state=' + (payload && payload.state ? payload.state : 'unknown') + '\n' + jsonText(payload), payload)
  }

  raw.vbridge_stop = async (args) => {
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

  raw.vbridge_restart = async (args, context) => {
    const runtime = await manager.startRuntime(args.connection, {
      waitMs: args.wait_ms === undefined ? 15000 : args.wait_ms,
      subInstance: args.sub_instance || args.work_dir,
      restart: true,
      agentId: agentOf(context),
    })
    const payload = compactRuntime(runtime)
    return result('OK state=' + (payload && payload.state ? payload.state : 'unknown') + '\n' + jsonText(payload), payload)
  }

  raw.vbridge_select_instance = async (args) => {
    const chosen = await manager.selectInstance(args.connection, args.port, { restart: true, workDir: args.work_dir })
    return result('OK\n' + jsonText(chosen), chosen)
  }

  raw.vbridge_deploy_daemon = async (args) => {
    const value = await manager.deployDaemon(args.connection, { replace: args.replace === true })
    return result('OK\n' + jsonText(value), value)
  }

  raw.vbridge_evaluate = async (args, context) => {
    const timeout = args.timeout === undefined ? 60 : args.timeout
    const value = await api('client', 'execute_skill', [args.expr], { timeout }, timeout + 30, refOf(args, context))
    const payload = { result: apiValue(value), runtime: value && value.runtime }
    const response = withCiw(value, payload)
    response.content.unshift({ type: 'text', text: 'OK' })
    return response
  }

  raw.vbridge_api_call = async (args, context) => {
    const value = await api(args.target || 'client', args.method, args.args || [], args.kwargs || {}, args.timeout_sec, refOf(args, context))
    const payload = { result: apiValue(value), runtime: value && value.runtime, target: args.target || 'client', method: args.method }
    const response = withCiw(value, payload)
    response.content.unshift({ type: 'text', text: 'OK' })
    return response
  }

  raw.vbridge_script_run = async (args, context) => {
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
      agentId: agentOf(context),
    })
    const payload = { job }
    const state = job && job.state ? job.state : 'unknown'
    return result('OK state=' + state + '\n' + jsonText(job), payload)
  }

  raw.vbridge_script_cancel = async (args) => {
    const job = await manager.cancelScript(args.job_id)
    return result('OK\n' + jsonText(job), { job })
  }

  // -- configuration -----------------------------------------------------
  raw.vbridge_trust_host = async (args) => {
    const value = await manager.trustHost(args.connection, args.fingerprint, { subInstance: args.sub_instance })
    return result('OK\n' + jsonText(value), value)
  }

  raw.vbridge_save_connection = async (args) => {
    const saved = await manager.saveConnection(args.config, args.secret)
    return result('OK created=' + Boolean(saved.created) + ' updated=' + Boolean(saved.updated) + '\n' + jsonText(compactConnection(saved)), {
      created: Boolean(saved.created),
      updated: Boolean(saved.updated),
      connection: compactConnection(saved),
    })
  }

  raw.vbridge_delete_connection = async (args) => {
    const deleted = await manager.deleteConnection(args.connection)
    return result('OK deleted=' + deleted, { deleted })
  }

  raw.vbridge_setup_install = async (args, context) => {
    const waitMs = args.wait_ms === undefined ? 20000 : args.wait_ms
    const outcome = await Promise.race([
      manager.install({ recreate: args.recreate === true, confirm: args.confirm === true, agentId: agentOf(context) }).then((value) => ({ done: true, value })),
      new Promise((resolve) => setTimeout(() => resolve({ done: false }), waitMs)),
    ])
    if (!outcome.done) {
      return result('PENDING\n' + jsonText(manager.compactSetup(manager.setupStatus)), {
        pending: true,
        setup: manager.compactSetup(manager.setupStatus),
        message: 'installation is still running; poll vbridge_setup_status',
      })
    }
    const value = outcome.value || {}
    const payload = {
      ok: value.ok !== false,
      install: { ok: value.ok, error: value.error, version: value.version, warnings: value.warnings, needsConfirmation: value.needsConfirmation === true, message: value.message },
      setup: manager.compactSetup(manager.setupStatus),
      error: value.error,
      needsConfirmation: value.needsConfirmation === true,
    }
    return result((payload.ok ? 'OK' : 'FAILED') + '\n' + jsonText(payload), payload, value.ok === false)
  }

  raw.vbridge_setup_configure = async (args) => {
    let settings
    let source
    if (args.settings) settings = await manager.updateSettings(args.settings)
    if (args.source) source = await manager.updateSource(args.source)
    return result('OK\n' + jsonText({ settings, source }), { settings, source })
  }

  raw.vbridge_clear_cache = async (args) => {
    const value = await manager.clearCache(args.cache)
    return result('OK\n' + jsonText(value), value)
  }

  // -- extended domain verbs ---------------------------------------------
  raw.vbridge_list_libraries = async (args, context) => {
    const listed = await api('client.library', 'list', [], {}, undefined, refOf(args, context))
    const names = apiValue(listed)
    const libs = []
    for (const name of Array.isArray(names) ? names : []) {
      try {
        const info = apiValue(await api('client.library', 'get', [name], {}, undefined, refOf(args, context)))
        libs.push({ name, path: info?.path ?? null, technologyLibrary: info?.technology_library ?? null })
      } catch (error) {
        libs.push({ name, path: null, error: error && error.message ? error.message : String(error) })
      }
    }
    return withCiw(listed, { libs })
  }

  raw.vbridge_list_cells = async (args, context) => {
    const lib = String(args.lib || '').replace(/"/g, '')
    const expr = 'let((lib out) lib=ddGetObj("' + lib + '") out=list() ' +
      'if(lib foreach(c lib~>cells out=cons(list(c~>name mapcar(lambda((v) v~>name) c~>views)) out))) out)'
    const value = await api('client', 'execute_skill', [expr], {}, undefined, refOf(args, context))
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vbridge_check_schematic = async (args, context) => {
    const kwargs = args.view ? { view: args.view } : {}
    const value = await api('client.schematic', 'check_and_save', [args.lib, args.cell], kwargs, 180, refOf(args, context))
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vbridge_screenshot = async (args, context) => {
    const kwargs = {}
    if (args.target) kwargs.target = /^[0-9]+$/.test(String(args.target)) ? Number(args.target) : args.target
    if (args.path) kwargs.output = args.path
    const value = await api('client', 'screenshot', [], kwargs, 150, refOf(args, context))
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

  raw.vbridge_simulate = async (args, context) => {
    const value = await api('spectre', 'run_simulation', [args.netlist, {}], {}, args.timeout_sec || 3600, refOf(args, context))
    const payload = { result: apiValue(value) }
    return withCiw(value, payload)
  }

  raw.vbridge_read_waveform = async (args, context) => {
    let value
    let data
    try {
      value = await api('module:virtuoso_bridge.spectre.parsers', 'parse_spectre_psf_ascii', [{ $type: 'path', value: args.path }], {}, undefined, refOf(args, context))
      const parsed = apiValue(value)
      data = parsed && parsed.data ? parsed.data : parsed
    } catch (first) {
      try {
        value = await api('module:virtuoso_bridge.spectre.parsers', 'parse_psf_ascii_directory', [{ $type: 'path', value: args.path }], {}, undefined, refOf(args, context))
        data = apiValue(value)
      } catch {
        throw first
      }
    }
    const summary = signalSummary(data, args.signals)
    return withCiw(value, { path: args.path, stats: summary })
  }

  raw.vbridge_search_docs = async (args, context) => {
    const value = await api('client', 'search_docs', [args.query], { limit: args.limit }, undefined, refOf(args, context))
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vbridge_lookup_skill = async (args, context) => {
    const value = await api('client', 'find_skill', [args.query], {}, undefined, refOf(args, context))
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vbridge_describe_skill = async (args, context) => {
    const value = await api('client', 'find_skill', [args.func], {}, undefined, refOf(args, context))
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vbridge_load_file = async (args, context) => {
    const value = await api('client', 'load_il', [args.path], { timeout: args.timeout_sec }, undefined, refOf(args, context))
    return withCiw(value, { result: apiValue(value) })
  }

  raw.vbridge_ciw = async (args) => {
    const ref = args.runtime || args.connection || ''
    const runtime = manager.runtimeRef(ref)
    if (!runtime) {
      throw new Error(ref ? 'no runtime for ' + ref + '; start one with vbridge_start' : 'no managed runtime is available; start one with vbridge_start')
    }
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
      keyId: session?.tokenId,
      agentId: agentOf(context),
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

  function taskAliases(input, aliases) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return input
    const result = { ...input }
    for (const [field, alias] of Object.entries(aliases)) {
      if (!Object.hasOwn(result, alias)) continue
      if (Object.hasOwn(result, field)) throw new Error('pass only one of ' + field + ' or ' + alias)
      result[field] = result[alias]
      delete result[alias]
    }
    return result
  }

  raw.vbridge_task_submit = async (args, context) => {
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
        extractor: args.extractor,
        runs: Array.isArray(args.runs) ? args.runs.map(run => taskAliases(run, { startFile: 'start_file', exitFile: 'exit_file' })) : args.runs,
        workload: args.workload,
        wake: taskAliases(args.wake, { threadId: 'thread_id' }),
        code: args.code,
        filePath: args.extractor !== undefined ? args.path : filePath || undefined,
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

  raw.vbridge_task_list = async (args) => {
    const value = await requireWatcher().list({ connection: args.connection, state: args.state, limit: args.limit })
    return result('OK tasks=' + value.tasks.length + ' pendingBriefs=' + value.pendingBriefs + '\n' + jsonText(value), value)
  }

  raw.vbridge_task_status = async (args) => {
    const value = await requireWatcher().status({ connection: args.connection, task: args.task })
    return result('OK task=' + value.task.id + ' state=' + value.task.state + '\n' + jsonText(value), value)
  }

  raw.vbridge_task_cancel = async (args) => {
    const value = await requireWatcher().cancel({ connection: args.connection, task: args.task })
    return result('OK cancelled ' + value.task.id + '\n' + jsonText(value), value)
  }

  raw.vbridge_task_briefs = async (args, context) => {
    const origin = taskOrigin(context)
    const value = await requireWatcher().claim({
      connection: args.connection,
      task: args.task,
      owner: origin.sessionId || 'mcp',
      leaseMs: args.lease_ms,
    })
    return result('OK briefs=' + value.briefs.length + '\n' + jsonText(value), value)
  }

  raw.vbridge_task_ack = async (args) => {
    const value = await requireWatcher().ack({ connection: args.connection, briefId: args.brief, leaseId: args.lease })
    if (value.ok === false) return result('FAILED: ' + value.reason, value, true)
    return result('OK acked ' + (value.brief?.id ?? args.brief) + '\n' + jsonText(value), value)
  }

  raw.vbridge_task_wait = async (args, context) => {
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

  raw.vbridge_task_sweep = async (args) => {
    const value = await requireWatcher().sweep({ connection: args.connection })
    return result('OK stale=' + value.stale.length + ' removed=' + value.removed.length + '\n' + jsonText(value), value)
  }

  // The notifier is admin-scoped by the registry: it starts a program an
  // administrator configured, never one named by a brief.
  raw.vbridge_task_notify = async (args) => {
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
