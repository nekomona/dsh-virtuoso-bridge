import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeCursor, encodeCursor, envelope, isNotification, negotiateVersion, paginate, parseBody, rpcError } from '../lib/mcp/protocol.js'
import { validate, validateArguments } from '../lib/mcp/validate.js'
import { createSalt, createToken, hashToken, verifyToken } from '../lib/mcp/auth.js'

test('envelope carries result type, server meta and cache hints', () => {
  const value = envelope({ tools: [] }, { serverInfo: { name: 'x' }, ttlMs: 10, cacheScope: 'public' })
  assert.equal(value.resultType, 'complete')
  assert.equal(value.ttlMs, 10)
  assert.equal(value.cacheScope, 'public')
  assert.equal(value._meta['io.modelcontextprotocol/serverInfo'].name, 'x')
  assert.deepEqual(value.tools, [])
})

test('version negotiation prefers the requested supported version', () => {
  assert.equal(negotiateVersion({ protocolVersion: '2024-11-05' }), '2024-11-05')
  assert.equal(negotiateVersion({ protocolVersion: '2025-11-25' }), '2025-11-25')
  assert.equal(negotiateVersion({ protocolVersion: '1999-01-01' }), '2025-11-25')
  assert.equal(negotiateVersion({ _meta: { 'io.modelcontextprotocol/protocolVersion': '2024-11-05' } }), '2024-11-05')
})

test('pagination is stable and cursor based', () => {
  const items = Array.from({ length: 120 }, (_, index) => index)
  const first = paginate(items, undefined, 50)
  assert.equal(first.items.length, 50)
  assert.equal(first.items[0], 0)
  const second = paginate(items, first.nextCursor, 50)
  assert.equal(second.items[0], 50)
  const third = paginate(items, second.nextCursor, 50)
  assert.equal(third.items[0], 100)
  assert.equal(third.items.length, 20)
  assert.equal(third.nextCursor, undefined)
  assert.equal(decodeCursor(encodeCursor(42)), 42)
})

test('invalid JSON and notifications are distinguished', () => {
  assert.equal(parseBody('not json').ok, false)
  assert.equal(parseBody('{"jsonrpc":"2.0","method":"ping"}').ok, true)
  assert.equal(isNotification({ jsonrpc: '2.0', method: 'notifications/initialized' }), true)
  assert.equal(isNotification({ jsonrpc: '2.0', id: 1, method: 'ping' }), false)
  assert.equal(rpcError(-32601, 'nope').code, -32601)
})

test('schema validation enforces required, type, enum and additional properties', () => {
  const schema = {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 2 },
      mode: { type: 'string', enum: ['a', 'b'] },
      count: { type: 'integer', minimum: 1, maximum: 3 },
    },
    required: ['name'],
    additionalProperties: false,
  }
  assert.deepEqual(validate(schema, { name: 'ok' }), [])
  assert.ok(validate(schema, {}).some((item) => item.includes('name')))
  assert.ok(validate(schema, { name: 'x' }).some((item) => item.includes('shorter')))
  assert.ok(validate(schema, { name: 'ok', mode: 'c' }).some((item) => item.includes('one of')))
  assert.ok(validate(schema, { name: 'ok', count: 4 }).some((item) => item.includes('above')))
  assert.ok(validate(schema, { name: 'ok', extra: true }).some((item) => item.includes('not allowed')))
  assert.deepEqual(validateArguments({ inputSchema: schema }, { name: 'ok' }), [])
  assert.ok(validateArguments({ inputSchema: schema }, []).length)
})

test('tokens are salted, hashed and verified', () => {
  const token = createToken()
  const salt = createSalt()
  const hash = hashToken(token, salt)
  assert.equal(verifyToken(token, salt, hash), true)
  assert.equal(verifyToken('wrong', salt, hash), false)
  assert.equal(verifyToken(token, salt, '00'), false)
  assert.equal(verifyToken('', salt, hash), false)
})
