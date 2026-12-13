import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SettingsStore } from '../lib/store.js'
import { registerMcp, MCP_PATH } from '../lib/mcp/server.js'
import { createFakeManager } from './mcp-fixtures.mjs'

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
