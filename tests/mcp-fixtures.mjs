import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { McpServer } from '../lib/mcp/server.js'
import { createTaskWatcher } from '../lib/watch/index.js'
import { createTimerSink } from './watch-fixtures.mjs'

// Node 20 lacks Promise.withResolvers(). These test gates only need resolution.
export function createGate() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

/** The DSH credentials service, as the plugin sees it: records keyed by a path, each built by a callback. */
export function createFakeCredentials() {
  const records = new Map()
  return {
    records,
    async readRecord(key) {
      return records.get(key)
    },
    async modifyRecord(key, build) {
      const record = await build()
      records.set(key, record)
      return record
    },
    async deleteRecord(key) {
      return records.delete(key)
    },
  }
}

export function createFakeManager(overrides = {}) {
  const storeData = {
    mcp: { exposure: 'full', enabled: true, profile: 'extended', scope: 'admin', tokens: [] },
    connections: [],
  }
  const merge = (target, patch) => {
    for (const [key, value] of Object.entries(patch || {})) {
      if (value && typeof value === 'object' && !Array.isArray(value)) target[key] = merge({ ...(target[key] || {}) }, value)
      else target[key] = value
    }
    return target
  }
  const store = {
    snapshot: () => JSON.parse(JSON.stringify(storeData)),
    update: async (patch) => {
      merge(storeData, patch)
      return store.snapshot()
    },
  }
  const calls = { startRuntime: 0, stopRuntime: 0, callApi: 0, runScript: 0 }
  const manager = {
    store,
    credentials: createFakeCredentials(),
    setup: { instructionsDir: process.cwd() + '/docs' },
    actions: new Map(),
    calls,
    emit() {},
    getAgentState() { return { ok: true, runtimes: [{ id: 'rt_1', state: 'running' }] } },
    getState() { return { ok: true, connections: [], runtimes: [{ id: 'rt_1', state: 'running' }], settings: {} } },
    refreshDialogEvidence: async () => {},
    hasPendingStart: () => false,
    waitForStartSettled: async () => true,
    compactRuntime: (value) => value,
    compactConnection: (value) => value,
    publicConnection: (value) => value,
    compactSetup: (value) => value,
    listScripts: () => [],
    getScript: () => ({ state: 'succeeded' }),
    refreshSetup: async () => ({}),
    diagnose: async () => ({ ok: true, checks: [] }),
    listInstances: async () => ({ instances: [] }),
    inspectHostKey: async () => ({ host: 'h', sshPort: 22, entries: [], unknown: [], conflicts: [] }),
    testConnection: async () => ({ ok: true }),
    performAction: async () => ({ runtime: 'rt_1', status: {} }),
    describeApi: async () => ({ targets: {} }),
    startRuntime: async () => { calls.startRuntime += 1; return { id: 'rt_1', state: 'running' } },
    stopRuntime: async () => { calls.stopRuntime += 1; return { id: 'rt_1', state: 'stopped' } },
    selectInstance: async () => ({ restarted: true }),
    deployDaemon: async () => ({ uploaded: true }),
    trustHost: async () => ({ trusted: true }),
    saveConnection: async () => ({ created: true, updated: false }),
    deleteConnection: async () => true,
    install: async () => ({ ok: true }),
    updateSettings: async () => ({}),
    updateSource: async () => ({}),
    clearCache: async () => ({ cleared: true }),
    callApi: async () => { calls.callApi += 1; return { runtime: 'rt_1', result: { ok: true } } },
    runScript: async () => { calls.runScript += 1; return { id: 'job_1', state: 'succeeded' } },
    cancelScript: async () => ({ id: 'job_1', state: 'cancelled' }),
    runtimeRef: () => ({ id: 'rt_1', sidecar: { request: async () => ({ ciw: null }) } }),
  }
  return Object.assign(manager, overrides)
}

export function createFakeServer(manager = createFakeManager()) {
  const server = new McpServer({
    webServer: { getOrigin: () => 'http://127.0.0.1:2161' },
    manager,
    log: () => {},
    version: 'test',
  })
  return { server, manager }
}

export function responseRecorder() {
  const listeners = new Map()
  return {
    status: 0,
    headers: {},
    body: '',
    destroyed: false,
    writableEnded: false,
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return this
    },
    /** A real response marks itself unusable once its connection closes. */
    emit(event, ...args) {
      if (event === 'close') this.destroyed = true
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args)
    },
    writeHead(value, headers) {
      this.status = value
      this.headers = headers || {}
    },
    write(chunk) {
      if (this.destroyed || this.writableEnded) return false
      this.body += String(chunk)
      return true
    },
    end(value) {
      this.writableEnded = true
      this.body += value ? String(value) : ''
    },
  }
}

export function createRequest(body, options = {}) {
  const text = JSON.stringify(body)
  return Object.assign(Readable.from([Buffer.from(text)]), {
    method: options.method || 'POST',
    url: options.url || '/__dsh/virtuoso-bridge/mcp',
    headers: Object.assign({ 'content-type': 'application/json' }, options.headers || {}),
    socket: { remoteAddress: options.remote || '127.0.0.1' },
  })
}

export async function postJson(server, body, options = {}) {
  const request = createRequest(body, options)
  const response = responseRecorder()
  await server.handle(request, response)
  return response
}

export async function initialize(server, clientInfo = { name: 'test-client', version: '1.0' }, options = {}) {
  const params = { protocolVersion: options.protocolVersion || '2025-11-25', clientInfo }
  if (options.capabilities) params.capabilities = options.capabilities
  const outcome = await server.dispatch(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params },
    null,
    'test-key',
    { socket: { remoteAddress: '127.0.0.1' }, headers: options.headers || {} },
  )
  return { response: outcome.response, session: outcome.session }
}

/** Issues an access token: the answer carries the secret once, its record id and the summary. */
export async function issueToken(server, payload = {}) {
  return server.admin('mcp.token.create', payload)
}

/**
 * Opens a session over HTTP, so it belongs to the token that presents the
 * secret; a session made with a direct dispatch belongs to no token at all.
 */
export async function openSession(server, token, options = {}) {
  const params = {
    protocolVersion: options.protocolVersion || '2025-11-25',
    clientInfo: options.clientInfo || { name: 'test-client', version: '1.0' },
  }
  if (options.capabilities) params.capabilities = options.capabilities
  const auth = { authorization: 'Bearer ' + token }
  const response = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'initialize', params }, { headers: auth })
  const sessionId = response.headers['Mcp-Session-Id']
  if (!sessionId) throw new Error('initialize opened no session: ' + response.body)
  return { auth, sessionId, body: JSON.parse(response.body || '{}') }
}

/** What a client declares when it can run a tool as a task and poll its result. */
export const TASKS_CAPABILITY = { tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } } }

export const ALPHA = { id: 'conn_a', name: 'alpha', enabled: true, subInstances: [] }
export const RUNNING = '{"state":"running","summary":"3 of 8 corners"}\n'
export const FINISHED = '{"state":"finished","summary":"all 8 corners converged"}\n'

/**
 * A real watcher (real ledger, real scheduler) under a fake bridge manager, so
 * the MCP surface is exercised against the same claim, lease and brief rules
 * the DSH tools use. Clocks and timers are injected; a test drives ticks.
 */
export async function createWatchHarness({ connections = [ALPHA], probe, checker, delivery } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-mcp-tasks-'))
  const clock = { at: 1_000_000 }
  const sink = createTimerSink()
  const manager = createFakeManager()
  const base = manager.store
  const store = {
    snapshot: () => Object.assign(base.snapshot(), { connections: connections.map((item) => ({ ...item })) }),
    update: (patch) => base.update(patch),
    connection(ref) {
      if (!ref) return undefined
      const wanted = String(ref)
      return connections.find((item) => item.id === wanted) ?? connections.find((item) => item.name === wanted)
    },
  }
  manager.store = store
  if (delivery) await store.update({ mcp: { delivery } })
  manager.runtimes = new Map()
  manager.connectionRef = (ref) => {
    if (ref) return String(ref)
    if (connections.length === 1) return connections[0].id
    throw new Error('connection is required')
  }
  manager.probeResources = async (connectionId, options) =>
    (probe ? probe(connectionId, options) : { ok: true, metrics: { load1: 0.2 } })
  manager.runSampleScript = async (options) => ({ state: 'succeeded', output: checker ? checker(options) : RUNNING })
  manager.watcher = createTaskWatcher({
    manager,
    store,
    dataDir: dir,
    log: () => {},
    now: () => clock.at,
    setTimer: sink.setTimer,
    clearTimer: sink.clearTimer,
  })
  await manager.watcher.start()
  const { server } = createFakeServer(manager)

  return {
    clock,
    manager,
    server,
    watcher: manager.watcher,
    call(session, name, args, id = 1, signal) {
      return server
        .dispatch({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } }, session, 'test-key', {}, signal)
        .then((outcome) => outcome.response)
    },
    request(session, id, method, params, tokenKey = 'test-key') {
      return server.dispatch({ jsonrpc: '2.0', id, method, params }, session, tokenKey, {}).then((outcome) => outcome.response)
    },
    async tick() {
      await manager.watcher.scheduler.tick()
    },
    async runTimers() {
      await sink.run()
    },
    async dispose() {
      // A task-augmented submit keeps running after its request answered.
      await Promise.allSettled([...server.handles.values()].map((handle) => handle.submitted))
      server.dispose()
      await manager.watcher.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

/** Yields to the event loop until a condition holds; never sleeps for a fixed time. */
export async function until(predicate, label) {
  // A ledger write competes with every other test file for the disk, so the
  // budget counts event-loop turns rather than wall-clock time.
  for (let attempt = 0; attempt < 5000; attempt += 1) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('timed out waiting for ' + label)
}
