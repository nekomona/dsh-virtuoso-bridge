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
  assert.deepEqual(mcp.tokens, [])
})

test('MCP settings normalize invalid profiles, scopes and token records', () => {
  const mcp = normalizeMcp({ enabled: 'yes', profile: 'nope', scope: 'root' })
  assert.equal(mcp.enabled, false)
  assert.equal(mcp.profile, 'core')
  assert.equal(mcp.scope, 'readOnly')
  assert.deepEqual(mcp.tokens, [])
  const valid = normalizeMcp({
    enabled: true,
    profile: 'extended',
    scope: 'admin',
    tokens: [
      { id: 'tok_a', name: '  reviewer  ', salt: 's', hash: 'h', key: 'k', profile: 'readonly', scope: 'standard', createdAt: 9, lastUsedAt: -1 },
      { salt: 's2', hash: 'h2' },
      { salt: '', hash: '' },
      null,
    ],
  })
  assert.equal(valid.enabled, true)
  assert.equal(valid.profile, 'extended')
  assert.equal(valid.scope, 'admin')
  assert.equal(valid.tokens.length, 2)
  assert.equal(valid.tokens[0].name, 'reviewer')
  assert.equal(valid.tokens[0].profile, 'readonly')
  assert.equal(valid.tokens[0].scope, 'standard')
  assert.equal(valid.tokens[0].lastUsedAt, 0)
  // A record without its own accessibility inherits the server default.
  assert.equal(valid.tokens[1].profile, 'extended')
  assert.equal(valid.tokens[1].scope, 'admin')
  assert.match(valid.tokens[1].id, /^tok_/)
})

test('a settings file from before token records is adopted exactly once', () => {
  const legacy = normalizeMcp({ profile: 'core', scope: 'standard', tokenSalt: 's', tokenHash: 'h', tokenCreatedAt: 9, tokenLastUsedAt: 4 })
  assert.equal(legacy.tokens.length, 1)
  assert.equal(legacy.tokens[0].id, 'tok_legacy')
  assert.equal(legacy.tokens[0].scope, 'standard')
  assert.equal(legacy.tokens[0].createdAt, 9)
  assert.equal(legacy.tokens[0].lastUsedAt, 4)
  // The loose fields are gone, so a revoke-all cannot resurrect the token.
  assert.equal(legacy.tokenHash, undefined)
  assert.deepEqual(normalizeMcp(legacy).tokens, legacy.tokens)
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
