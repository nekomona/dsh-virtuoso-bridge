import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultSettings, normalizeMcp } from '../lib/store.js'

test('the default MCP settings are safe and complete', () => {
  const mcp = defaultSettings().mcp
  assert.equal(mcp.enabled, false)
  assert.equal(mcp.profile, 'core')
  assert.equal(mcp.scope, 'readOnly')
  assert.equal(mcp.parityTools, true)
  assert.equal(mcp.delivery, 'auto')
  assert.equal(mcp.tokenSalt, '')
  assert.equal(mcp.tokenHash, '')
  assert.equal(mcp.tokenCreatedAt, 0)
  assert.equal(mcp.tokenLastUsedAt, 0)
})

test('MCP settings normalize invalid profiles, scopes and token fields', () => {
  const mcp = normalizeMcp({ enabled: 'yes', profile: 'nope', scope: 'root', tokenSalt: 5, tokenHash: null, tokenCreatedAt: '12', tokenLastUsedAt: -1 })
  assert.equal(mcp.enabled, false)
  assert.equal(mcp.profile, 'core')
  assert.equal(mcp.scope, 'readOnly')
  assert.equal(mcp.tokenSalt, '5')
  assert.equal(mcp.tokenHash, '')
  assert.equal(mcp.tokenCreatedAt, 12)
  assert.equal(mcp.tokenLastUsedAt, 0)
  const valid = normalizeMcp({ enabled: true, profile: 'extended', scope: 'admin', tokenSalt: 's', tokenHash: 'h', tokenCreatedAt: 9 })
  assert.equal(valid.enabled, true)
  assert.equal(valid.profile, 'extended')
  assert.equal(valid.scope, 'admin')
  assert.equal(valid.tokenHash, 'h')
})

test('the parity switch and the delivery mode normalize to a known value', () => {
  const off = normalizeMcp({ parityTools: false, delivery: 'pull' })
  assert.equal(off.parityTools, false)
  assert.equal(off.delivery, 'pull')
  const junk = normalizeMcp({ parityTools: 'no', delivery: 'telepathy' })
  assert.equal(junk.parityTools, true)
  assert.equal(junk.delivery, 'auto')
  for (const mode of ['handles', 'wait', 'pull']) assert.equal(normalizeMcp({ delivery: mode }).delivery, mode)
})
