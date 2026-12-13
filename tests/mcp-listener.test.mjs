import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SettingsStore } from '../lib/store.js'
import { registerMcp, MCP_PATH } from '../lib/mcp/server.js'
import { createFakeManager, createWatchHarness, TASKS_CAPABILITY } from './mcp-fixtures.mjs'

for (const [mode, watcher, capabilities, expected] of [
  ['watcher off', false, TASKS_CAPABILITY, 405],
  ['wait', true, {}, 405],
  ['idle handles', true, TASKS_CAPABILITY, 200],
]) {
  test(`cold start: ${mode} GET negotiates while four POSTs overlap`, async t => {
    const harness = watcher ? await createWatchHarness() : undefined
    const manager = harness?.manager ?? createFakeManager()
    const reserve = createServer().listen(0, '127.0.0.1')
    await once(reserve, 'listening')
    const port = reserve.address().port
    reserve.close()
    await once(reserve, 'close')
    await manager.store.update({ mcp: { enabled: true, exposure: 'hybrid', port } })
    const server = registerMcp({ manager, version: 'test' })
    const release = Promise.withResolvers()
    t.after(async () => {
      release.resolve()
      server.dispose()
      await harness?.dispose()
    })
    await server.ready
    const url = server.endpoint()
    assert.ok(url, 'test listener bound')
    const { token } = await server.admin('mcp.token.create')
    const headers = { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream' }
    const signal = AbortSignal.timeout(5000)
    let id = 0
    async function post(method, params, notification = false) {
      const response = await fetch(url, { method: 'POST', signal,
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: notification ? undefined : ++id, method, params }) })
      assert.equal(response.status, notification ? 202 : 200)
      if (notification) return response.text()
      if (method === 'initialize') headers['mcp-session-id'] = response.headers.get('mcp-session-id')
      const json = await response.json()
      assert.ok(json.result && !json.result.isError, method)
    }
    await post('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'cold', version: '1' }, capabilities })
    assert.ok(headers['mcp-session-id'])
    const started = Promise.withResolvers()
    const status = server.handlers.vbridge_status
    server.handlers.vbridge_status = async (...args) => {
      started.resolve()
      await release.promise
      return status(...args)
    }
    const call = (name, args) => post('tools/call', { name, arguments: args })
    const negotiate = async () => {
      const response = await fetch(url, { headers, signal })
      assert.equal(response.status, expected)
      if (expected === 405) {
        assert.equal(response.headers.get('allow'), 'POST, DELETE, OPTIONS')
        await response.text()
        assert.equal(server.streams.size, 0)
      } else {
        // No tasks exist: fetch must resolve on headers alone, before any event.
        assert.match(response.headers.get('content-type'), /^text\/event-stream/)
        assert.equal(server.streams.size, 1)
        await response.body.cancel()
      }
    }
    const parallel = async () => {
      await started.promise
      await Promise.all([negotiate(), ...[{}, { operation: 'vbridge_ping' }, { operation: 'vbridge_test_connection' }]
        .map(args => call('vbridge_describe', args))])
      release.resolve()
    }
    await Promise.all([post('notifications/initialized', {}, true), call('vbridge_status', {}), parallel()])
    assert.equal(server.sessions.get(headers['mcp-session-id']).calls, 4)
  })
}

test('reload keeps the same local endpoint and bearer; collisions fail closed', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'vb-mcp-listen-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const reserve = createServer().listen(0, '127.0.0.1')
  t.after(() => reserve.close())
  await once(reserve, 'listening')
  const port = reserve.address().port
  const boot = async () => {
    const manager = createFakeManager()
    manager.store = new SettingsStore({ dataDir })
    await manager.store.load()
    const server = registerMcp({ manager, version: 'test' })
    t.after(() => server.dispose())
    await server.ready
    return server
  }
  const first = await boot()
  await assert.rejects(first.admin('mcp.configure', { port: 0 }), /port/)
  const failed = await first.admin('mcp.configure', { enabled: true, port })
  assert.match(failed.listenerError, /EADDRINUSE/)
  assert.equal(failed.endpoint, undefined)
  reserve.close()
  await once(reserve, 'close')
  const { endpoint } = await first.admin('mcp.configure', { port })
  assert.equal(endpoint, `http://127.0.0.1:${port}${MCP_PATH}`)
  const { token, id } = await first.admin('mcp.token.create')
  const probe = async (authorization, extra = {}) => {
    const reply = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', authorization, ...extra },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1, params: { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' } } }) })
    const text = await reply.text()
    if (reply.status === 200) assert.ok(JSON.parse(text).result.serverInfo)
    return reply.status
  }
  assert.equal(await probe(`Bearer ${token}`), 200)
  assert.equal(await probe(`Bearer ${token}`, { Origin: 'https://example.org' }), 403)
  first.dispose()
  const second = await boot()
  assert.equal(second.endpoint(), endpoint)
  assert.equal(second.summary().tokens[0].revealable, true)
  assert.equal(await probe(`bearer ${token}`), 200)
  assert.equal(await probe('Bearer wrong'), 401)
  await second.admin('mcp.token.revoke', { id })
  assert.equal(await probe(`Bearer ${token}`), 401)
  await second.admin('mcp.configure', { enabled: false })
  assert.equal(second.endpoint(), undefined)
  await assert.rejects(probe('Bearer invalid'), /fetch failed/)
})
