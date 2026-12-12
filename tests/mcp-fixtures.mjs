import { Readable } from 'node:stream'
import { McpServer } from '../lib/mcp/server.js'

export function createFakeManager(overrides = {}) {
  const storeData = {
    mcp: { enabled: true, profile: 'extended', scope: 'admin', tokenSalt: '', tokenHash: '', tokenCreatedAt: 0, tokenLastUsedAt: 0 },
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
    end(value) {
      this.body = value ? String(value) : ''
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

export async function initialize(server, clientInfo = { name: 'test-client', version: '1.0' }) {
  const outcome = await server.dispatch(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo } },
    null,
    'test-key',
    { socket: { remoteAddress: '127.0.0.1' } },
  )
  return { response: outcome.response, session: outcome.session }
}
