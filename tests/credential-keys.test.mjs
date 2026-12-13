import test from 'node:test'
import assert from 'node:assert/strict'
import { credentialKey } from '../lib/util.js'
import { BridgeManager } from '../lib/manager.js'
import { McpServer } from '../lib/mcp/server.js'
import { createFakeCredentials, createFakeManager, issueToken } from './mcp-fixtures.mjs'

// Reproduce the Host's read-time constraint, not merely a permissive Map
// round-trip: one malformed key prevents the whole store from reopening.
function reopen(records) {
  const credentials = createFakeCredentials()
  for (const [key, record] of records) {
    assert.match(key, /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/)
    credentials.records.set(key, structuredClone(record))
  }
  return credentials
}

test('credential keys preserve recovery names and isolate nonstandard IDs', () => {
  assert.throws(() => reopen([['virtuoso-bridge/mcp-token/tok_a', {}]]), assert.AssertionError)
  assert.equal(credentialKey('mcp-token', 'tok_0123abcd'), 'virtuoso-bridge/mcp-token-tok-0123abcd')
  assert.equal(credentialKey('connection', 'conn_a'), 'virtuoso-bridge/connection-conn-a')
  assert.throws(() => credentialKey('other/scope', 'abc'), TypeError)
  assert.throws(() => credentialKey('connection', ''), TypeError)
  const ids = ['conn_a', 'conn-a', 'conn/a', 'Conn_A', 'conn a', 'a.b', 'a_b', '实验']
  const keys = ids.flatMap(id => ['connection', 'mcp-token'].map(kind => credentialKey(kind, id)))
  assert.equal(new Set(keys).size, keys.length)
  reopen(keys.map(key => [key, {}]))
})

test('two tokens and connection secrets survive simulated Host reload, rotation and selective removal', async t => {
  const manager = createFakeManager()
  const boot = () => {
    const server = new McpServer({ manager, version: 'test' })
    t.after(() => server.dispose())
    return server
  }
  const bridge = new BridgeManager({ store: manager.store, setup: {}, credentials: manager.credentials, pluginDir: '.', dataDir: '.' })
  bridge.emit = () => {}
  const reload = () => {
    manager.credentials = bridge.credentials = reopen(manager.credentials.records)
  }
  const first = boot()
  const a = await issueToken(first)
  const b = await issueToken(first)
  await bridge.writeSecret('conn_a', { daemonToken: 'first' })
  await bridge.writeSecret('conn-a', { daemonToken: 'second' })
  first.dispose()
  reload()
  assert.equal(manager.credentials.records.size, 4)
  const second = boot()
  const reveal = async id => (await second.admin('mcp.token.reveal', { id })).token
  assert.equal(await reveal(a.id), a.token)
  assert.equal(await reveal(b.id), b.token)
  const replacement = await second.admin('mcp.token.reissue', { id: a.id })
  assert.notEqual(replacement.token, a.token)
  await second.admin('mcp.token.revoke', { id: b.id })
  await bridge.clearSecret('conn-a')
  reload()
  assert.equal(manager.credentials.records.size, 2)
  assert.equal(await reveal(a.id), replacement.token)
  assert.equal((await bridge.readSecret('conn_a')).daemonToken, 'first')
  await second.admin('mcp.token.revoke', { all: true })
  await bridge.clearSecret('conn_a')
  assert.equal(manager.credentials.records.size, 0)
})
