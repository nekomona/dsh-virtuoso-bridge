import test from 'node:test'
import assert from 'node:assert/strict'
import { BridgeManager } from '../lib/manager.js'
import { McpServer } from '../lib/mcp/server.js'
import { ALPHA, createFakeManager, issueToken, openSession, postJson } from './mcp-fixtures.mjs'

function fixture() {
  const { store } = createFakeManager()
  store.connection = ref => [ALPHA.id, ALPHA.name].includes(ref) ? ALPHA : undefined
  const manager = new BridgeManager({ store, setup: {}, dataDir: '.', pluginDir: '.' })
  const runtime = { id: 'rt_conn_a', connectionId: ALPHA.id, state: 'running', agentUsage: new Map() }
  manager.runtimes.set(runtime.id, runtime)
  manager.snapshotRuntime = row => ({ id: row.id, agents: [...row.agentUsage.values()] })
  manager.emit = () => {}
  return { manager, runtime, rows: () => manager.getState().agents }
}

test('HTTP hybrid calls reach Agent activity once, with safe metadata and closed history', async t => {
  const { manager, runtime, rows } = fixture()
  await manager.store.update({ mcp: { exposure: 'hybrid' } })
  const server = new McpServer({ manager, version: 'test' })
  t.after(() => server.dispose())
  const { token } = await issueToken(server, { name: 'Workbench' })
  const { auth, sessionId } = await openSession(server, token)
  const headers = { ...auth, 'mcp-session-id': sessionId }
  const invoke = (name, args, requestHeaders = headers) => postJson(server, {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args },
  }, { headers: requestHeaders })
  await invoke('vbridge_describe', {})
  assert.equal(rows()[0].labels[0].label, 'vbridge_describe')
  assert.deepEqual(rows()[0].runtimes, {})
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  server.handlers.vbridge_ping = async (_, { session }) => {
    await Promise.resolve()
    manager.attachAgent(session.agentId, runtime, 'private internal label')
    started.resolve()
    await gate.promise
    return { content: [], structuredContent: { ok: true } }
  }
  const call = invoke('vbridge_call', { operation: 'vbridge_ping', arguments: { connection: 'alpha' } })
  await Promise.race([started.promise, call.then(() => assert.fail('ping was not dispatched'))])
  const [running] = rows()
  assert.equal(running.live, true)
  assert.equal(running.active, true)
  assert.equal(running.kind, 'mcp')
  assert.equal(running.name, 'Workbench')
  assert.equal(running.client, 'test-client')
  assert.equal(running.labels[0].state, 'running')
  assert.equal(running.labels[0].label, 'vbridge_ping')
  assert.equal(running.labels[0].connectionId, ALPHA.id)
  assert.equal(rows().length, 1)
  manager.attachAgent('native', runtime, 'native')
  gate.resolve()
  await call
  const mcp = () => rows().find(row => row.kind === 'mcp')
  assert.equal(mcp().calls, 2)
  assert.equal(mcp().labels[0].state, 'ok')
  assert.ok(mcp().labels[0].durationMs >= 0)
  assert.equal(runtime.agentUsage.get(mcp().sessionId).calls, 1)
  assert.equal(runtime.agentUsage.get('native').calls, 1)
  manager.testConnection = async () => { throw new Error('private failure') }
  await invoke('vbridge_call', { operation: 'vbridge_test_connection', arguments: { connection: 'private-ref' } })
  assert.equal(mcp().labels[0].state, 'error')
  await invoke('vbridge_call', { operation: 'private-operation', arguments: {} })
  assert.equal(mcp().calls, 3)
  for (const value of [token, sessionId, 'private']) assert.ok(!JSON.stringify(rows()).includes(value))
  server.closeSession(sessionId)
  assert.equal(mcp().active, false)
  assert.equal(mcp().live, false)
  assert.equal(mcp().calls, 3)
  await invoke('vbridge_describe', {}, auth)
  assert.equal(rows().filter(row => row.kind === 'mcp').length, 2)
})

test('bounded MCP history keeps running work and prunes closed runtime associations', () => {
  const { manager, runtime, rows } = fixture()
  const start = id => manager.beginMcpCall({ session: { id }, args: { connection: 'alpha' }, name: 'vbridge_ping' })
  const pending = start('first')
  for (let i = 0; i < 15; ++i) start('first')(false)
  assert.equal(rows()[0].labels.length, 9)
  assert.equal(rows()[0].running, true)
  manager.closeMcpAgent('first')
  for (let i = 0; i < 35; ++i) {
    start(String(i))(false)
    manager.closeMcpAgent(String(i))
  }
  assert.equal(rows()[0].running, true)
  pending(true)
  assert.equal(manager.agentUsage.size, 30)
  assert.equal(runtime.agentUsage.size, 30)
  assert.ok(rows().every(row => !row.active && !row.live && row.labels.length <= 8))
})
