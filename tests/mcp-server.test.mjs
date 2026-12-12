import test from 'node:test'
import assert from 'node:assert/strict'
import { registerMcp } from '../lib/mcp/server.js'
import { createFakeManager, createFakeServer, initialize, postJson } from './mcp-fixtures.mjs'

function call(server, session, id, name, args) {
  return server.dispatch({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } }, session, 'test-key', {})
}

test('initialize, list tools and call an inspection tool', async () => {
  const { server } = createFakeServer()
  const init = await initialize(server)
  assert.equal(init.response.result.protocolVersion, '2025-11-25')
  assert.ok(init.session)
  const list = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})
  // No watcher behind this manager, so the nine watch tools are not offered at all.
  assert.equal(list.response.result.tools.length, 37)
  const callResult = await call(server, init.session, 3, 'vb_status', {})
  assert.equal(callResult.response.result.isError, false)
  assert.ok(callResult.response.result.content.length)
  const prompts = await server.dispatch({ jsonrpc: '2.0', id: 4, method: 'prompts/list', params: {} }, init.session, 'k', {})
  assert.equal(prompts.response.result.prompts.length, 5)
  const resources = await server.dispatch({ jsonrpc: '2.0', id: 5, method: 'resources/list', params: {} }, init.session, 'k', {})
  assert.ok(resources.response.result.resources.length >= 4)
  server.dispose()
})

test('scope filtering hides and refuses standard tools', async () => {
  const { server, manager } = createFakeServer()
  await manager.store.update({ mcp: { scope: 'readOnly', profile: 'extended' } })
  const init = await initialize(server)
  const list = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})
  assert.equal(list.response.result.tools.length, 18)
  const start = await call(server, init.session, 3, 'vb_start', {})
  assert.equal(start.response.error.code, -32602)
  assert.match(start.response.error.message, /standard scope/)
  server.dispose()
})

test('the parity switch hides the stock-list verbs and refuses them', async () => {
  const { server, manager } = createFakeServer()
  const init = await initialize(server)
  const before = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})
  assert.ok(before.response.result.tools.some((tool) => tool.name === 'vb_list_libraries'))

  const summary = await server.admin('mcp.configure', { parityTools: false })
  assert.equal(summary.parityTools, false)
  const after = await server.dispatch({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, init.session, 'k', {})
  const names = after.response.result.tools.map((tool) => tool.name)
  assert.equal(names.length, 27)
  assert.ok(!names.includes('vb_list_libraries'))
  assert.ok(!names.includes('vb_simulate'))
  // vb_ciw has no upstream counterpart, so it is not a parity verb.
  assert.ok(names.includes('vb_ciw'))

  const refused = await call(server, init.session, 4, 'vb_list_libraries', {})
  assert.equal(refused.response.error.code, -32602)
  assert.match(refused.response.error.message, /stock MCP tool list/)

  await server.admin('mcp.configure', { parityTools: true })
  const allowed = await call(server, init.session, 5, 'vb_list_libraries', {})
  assert.equal(allowed.response.result.isError, false)
  assert.equal(manager.calls.callApi, 1)
  server.dispose()
})

test('vb_stop refuses while another action is running and forces on request', async () => {
  const { server, manager } = createFakeServer()
  const init = await initialize(server)
  manager.actions.set('act_1', { id: 'act_1', state: 'running', label: 'test action' })
  const blocked = await call(server, init.session, 2, 'vb_stop', {})
  assert.equal(blocked.response.result.isError, true)
  assert.equal(blocked.response.result.structuredContent.code, 'ACTIVE_ACTIONS')
  assert.equal(manager.calls.stopRuntime, 0)
  manager.actions.clear()
  const allowed = await call(server, init.session, 3, 'vb_stop', {})
  assert.equal(allowed.response.result.isError, false)
  assert.equal(manager.calls.stopRuntime, 1)
  server.dispose()
})

test('HTTP requires a token, rejects non-loopback and unknown sessions', async () => {
  const { server } = createFakeServer()
  const rotated = await server.admin('mcp.token.rotate', {})
  const init = await initialize(server)
  const body = { jsonrpc: '2.0', id: 9, method: 'ping', params: {} }
  const ok = await postJson(server, body, { headers: { authorization: 'Bearer ' + rotated.token, 'mcp-session-id': init.session.id } })
  assert.equal(ok.status, 200)
  assert.ok(ok.body.includes('jsonrpc'))
  const bad = await postJson(server, body, { headers: { authorization: 'Bearer wrong' } })
  assert.equal(bad.status, 401)
  const remote = await postJson(server, body, { remote: 'non-loopback.invalid', headers: { authorization: 'Bearer ' + rotated.token } })
  assert.equal(remote.status, 403)
  const unknown = await postJson(server, body, { headers: { authorization: 'Bearer ' + rotated.token, 'mcp-session-id': 'sess_missing' } })
  assert.equal(unknown.status, 404)
  server.dispose()
})

test('disabling the server returns 404 and notification batches return 202', async () => {
  const { server } = createFakeServer()
  const rotated = await server.admin('mcp.token.rotate', {})
  const notification = [{ jsonrpc: '2.0', method: 'notifications/initialized' }]
  const accepted = await postJson(server, notification, { headers: { authorization: 'Bearer ' + rotated.token } })
  assert.equal(accepted.status, 202)
  await server.admin('mcp.configure', { enabled: false })
  const disabled = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + rotated.token } })
  assert.equal(disabled.status, 404)
  server.dispose()
})

test('token rotation closes sessions and invalidates the old token', async () => {
  const { server } = createFakeServer()
  const first = await server.admin('mcp.token.rotate', {})
  const init = await initialize(server)
  assert.equal(server.listSessions().length, 1)
  const second = await server.admin('mcp.token.rotate', {})
  assert.notEqual(second.token, first.token)
  assert.equal(server.listSessions().length, 0)
  const old = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + first.token } })
  assert.equal(old.status, 401)
  const fresh = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + second.token } })
  assert.equal(fresh.status, 200)
  const closed = await server.admin('mcp.sessions.close', { all: true })
  assert.equal(closed.sessions.length, 0)
  server.dispose()
})

test('registerMcp installs the endpoint route on the web server', () => {
  const routes = []
  const webServer = {
    getOrigin: () => 'http://127.0.0.1:2161',
    register: (route) => {
      routes.push(route)
      return () => { route.disposed = true }
    },
  }
  const manager = createFakeManager()
  const server = registerMcp({ ctx: { webServer }, manager, log: () => {}, version: 'test' })
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/__dsh/virtuoso-bridge/mcp')
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(typeof routes[0].handler, 'function')
  server.dispose()
  assert.equal(routes[0].disposed, true)
})

test('missing token configuration produces an actionable 401', async () => {
  const { server } = createFakeServer()
  const response = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, {})
  assert.equal(response.status, 401)
  assert.match(response.body, /no MCP token/)
  server.dispose()
})

test('script cancellation and extended tools route through the manager', async () => {
  const { server, manager } = createFakeServer()
  const init = await initialize(server)
  const cancelled = await call(server, init.session, 2, 'vb_script_cancel', { job_id: 'job_1' })
  assert.equal(cancelled.response.result.isError, false)
  const library = await call(server, init.session, 3, 'vb_list_libraries', {})
  assert.equal(library.response.result.isError, false)
  assert.equal(manager.calls.callApi, 1)
  server.dispose()
})
