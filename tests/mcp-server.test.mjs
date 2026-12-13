import test from 'node:test'
import assert from 'node:assert/strict'
import { registerMcp } from '../lib/mcp/server.js'
import { createFakeManager, createFakeServer, createRequest, initialize, issueToken, openSession, postJson, responseRecorder } from './mcp-fixtures.mjs'

function call(server, session, id, name, args) {
  return server.dispatch({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } }, session, 'test-key', {})
}

/** A tool call over HTTP, so it is gated by the accessibility of the token that presents the secret. */
async function callWithToken(server, token, sessionId, id, name, args) {
  const response = await postJson(
    server,
    { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } },
    { headers: { authorization: 'Bearer ' + token, 'mcp-session-id': sessionId } },
  )
  return JSON.parse(response.body)
}

async function listWithToken(server, token, sessionId, id = 2) {
  const response = await postJson(
    server,
    { jsonrpc: '2.0', id, method: 'tools/list', params: {} },
    { headers: { authorization: 'Bearer ' + token, 'mcp-session-id': sessionId } },
  )
  return JSON.parse(response.body).result.tools.map((tool) => tool.name)
}

test('initialize, list tools and call an inspection tool', async () => {
  const { server } = createFakeServer()
  const init = await initialize(server)
  assert.equal(init.response.result.protocolVersion, '2025-11-25')
  assert.ok(init.session)
  const list = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})
  // No watcher behind this manager, so the nine watch tools are not offered at all.
  assert.equal(list.response.result.tools.length, 37)
  const callResult = await call(server, init.session, 3, 'vbridge_status', {})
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
  const start = await call(server, init.session, 3, 'vbridge_start', {})
  assert.equal(start.response.error.code, -32602)
  assert.match(start.response.error.message, /standard scope/)
  server.dispose()
})

test('the parity switch hides the stock-list verbs and refuses them', async () => {
  const { server, manager } = createFakeServer()
  const init = await initialize(server)
  const before = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})
  assert.ok(before.response.result.tools.some((tool) => tool.name === 'vbridge_list_libraries'))

  const summary = await server.admin('mcp.configure', { parityTools: false })
  assert.equal(summary.parityTools, false)
  const after = await server.dispatch({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, init.session, 'k', {})
  const names = after.response.result.tools.map((tool) => tool.name)
  assert.equal(names.length, 27)
  assert.ok(!names.includes('vbridge_list_libraries'))
  assert.ok(!names.includes('vbridge_simulate'))
  // vbridge_ciw has no upstream counterpart, so it is not a parity verb.
  assert.ok(names.includes('vbridge_ciw'))

  const refused = await call(server, init.session, 4, 'vbridge_list_libraries', {})
  assert.equal(refused.response.error.code, -32602)
  assert.match(refused.response.error.message, /stock MCP tool list/)

  await server.admin('mcp.configure', { parityTools: true })
  const allowed = await call(server, init.session, 5, 'vbridge_list_libraries', {})
  assert.equal(allowed.response.result.isError, false)
  assert.equal(manager.calls.callApi, 1)
  server.dispose()
})

test('vbridge_stop refuses while another action is running and forces on request', async () => {
  const { server, manager } = createFakeServer()
  const init = await initialize(server)
  manager.actions.set('act_1', { id: 'act_1', state: 'running', label: 'test action' })
  const blocked = await call(server, init.session, 2, 'vbridge_stop', {})
  assert.equal(blocked.response.result.isError, true)
  assert.equal(blocked.response.result.structuredContent.code, 'ACTIVE_ACTIONS')
  assert.equal(manager.calls.stopRuntime, 0)
  manager.actions.clear()
  const allowed = await call(server, init.session, 3, 'vbridge_stop', {})
  assert.equal(allowed.response.result.isError, false)
  assert.equal(manager.calls.stopRuntime, 1)
  server.dispose()
})

test('HTTP requires a token, rejects non-loopback and unknown sessions', async () => {
  const { server } = createFakeServer()
  const issued = await issueToken(server)
  const opened = await openSession(server, issued.token)
  const body = { jsonrpc: '2.0', id: 9, method: 'ping', params: {} }
  const ok = await postJson(server, body, { headers: { ...opened.auth, 'mcp-session-id': opened.sessionId } })
  assert.equal(ok.status, 200)
  assert.ok(ok.body.includes('jsonrpc'))
  const bad = await postJson(server, body, { headers: { authorization: 'Bearer wrong' } })
  assert.equal(bad.status, 401)
  const remote = await postJson(server, body, { remote: 'non-loopback.invalid', headers: opened.auth })
  assert.equal(remote.status, 403)
  const unknown = await postJson(server, body, { headers: { ...opened.auth, 'mcp-session-id': 'sess_missing' } })
  assert.equal(unknown.status, 404)
  server.dispose()
})

test('disabling the server returns 404 and notification batches return 202', async () => {
  const { server } = createFakeServer()
  const issued = await issueToken(server)
  const notification = [{ jsonrpc: '2.0', method: 'notifications/initialized' }]
  const accepted = await postJson(server, notification, { headers: { authorization: 'Bearer ' + issued.token } })
  assert.equal(accepted.status, 202)
  await server.admin('mcp.configure', { enabled: false })
  const disabled = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + issued.token } })
  assert.equal(disabled.status, 404)
  server.dispose()
})

test('revoking one token closes its sessions and leaves the other tokens alone', async () => {
  const { server } = createFakeServer()
  const first = await issueToken(server, { name: 'reviewer' })
  const second = await issueToken(server, { name: 'runner' })
  const doomed = await openSession(server, first.token)
  const kept = await openSession(server, second.token)
  assert.equal(server.listSessions().length, 2)

  const revoked = await server.admin('mcp.token.revoke', { id: first.id })
  assert.deepEqual(revoked.tokens.map((token) => token.id), [second.id])
  assert.deepEqual(server.listSessions().map((session) => session.id), [kept.sessionId])

  const gone = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + first.token } })
  assert.equal(gone.status, 401)
  const alive = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + second.token, 'mcp-session-id': kept.sessionId } })
  assert.equal(alive.status, 200)
  // The session the revoked token opened went with it.
  const orphan = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + second.token, 'mcp-session-id': doomed.sessionId } })
  assert.equal(orphan.status, 404)

  await assert.rejects(() => server.admin('mcp.token.revoke', { id: 'tok_missing' }), /unknown access token tok_missing/)
  await assert.rejects(() => server.admin('mcp.token.configure', { id: 'tok_missing', name: 'x' }), /unknown access token tok_missing/)
  server.dispose()
})

test('an issued secret is stored, so the panel can show it again', async () => {
  const { server, manager } = createFakeServer()
  const issued = await issueToken(server, { name: 'reviewer' })
  assert.equal((await server.admin('mcp.status')).tokens[0].revealable, true)
  // The settings file keeps the hash; only the credentials service keeps the secret.
  assert.equal(JSON.stringify(manager.store.snapshot().mcp.tokens).includes(issued.token), false)
  // The Host refuses to load a store holding a key that is not `<scope>/<id>`.
  const secretKey = 'virtuoso-bridge/mcp-token-' + issued.id.replace('_', '-')
  assert.match(secretKey, /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/)
  assert.equal(manager.credentials.records.get(secretKey).payload.token, issued.token)

  const shown = await server.admin('mcp.token.reveal', { id: issued.id })
  assert.equal(shown.id, issued.id)
  assert.equal(shown.token, issued.token)
  assert.equal(shown.config.mcpServers['vbridge-dsh'].headers.Authorization, 'Bearer ' + issued.token)
  await assert.rejects(() => server.admin('mcp.token.reveal', { id: 'tok_missing' }), /unknown access token tok_missing/)
  server.dispose()
})

test('a secret that was never stored cannot be shown, and neither can one without the credentials service', async () => {
  const { server, manager } = createFakeServer()
  const issued = await issueToken(server, { name: 'legacy' })
  // What an earlier release wrote: a hashed record, and no stored secret.
  const legacy = { ...manager.store.snapshot().mcp.tokens[0] }
  delete legacy.revealable
  await manager.store.update({ mcp: { tokens: [legacy] } })
  manager.credentials.records.clear()
  assert.equal((await server.admin('mcp.status')).tokens[0].revealable, false)
  await assert.rejects(() => server.admin('mcp.token.reveal', { id: issued.id }), /the secret of this token is not stored/)
  // It still authenticates: only its secret is gone.
  assert.ok((await openSession(server, issued.token)).sessionId)
  server.dispose()

  const offline = createFakeServer(createFakeManager({ credentials: undefined }))
  const hidden = await issueToken(offline.server)
  assert.equal((await offline.server.admin('mcp.status')).tokens[0].revealable, false)
  await assert.rejects(() => offline.server.admin('mcp.token.reveal', { id: hidden.id }), /credentials service is unavailable/)
  assert.ok((await openSession(offline.server, hidden.token)).sessionId)
  offline.server.dispose()
})

test('a new secret keeps the token and drops what the old secret opened', async () => {
  const { server } = createFakeServer()
  const issued = await issueToken(server, { name: 'reviewer', profile: 'extended', scope: 'admin' })
  const opened = await openSession(server, issued.token)
  const before = (await server.admin('mcp.status')).tokens[0]

  const fresh = await server.admin('mcp.token.reissue', { id: issued.id })
  assert.equal(fresh.id, issued.id)
  assert.notEqual(fresh.token, issued.token)
  const after = fresh.tokens[0]
  assert.equal(after.name, 'reviewer')
  assert.equal(after.profile, 'extended')
  assert.equal(after.scope, 'admin')
  assert.equal(after.createdAt, before.createdAt)
  assert.equal(after.revealable, true)
  assert.deepEqual(after.sessions, [])

  const stale = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + issued.token } })
  assert.equal(stale.status, 401)
  const orphan = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { authorization: 'Bearer ' + fresh.token, 'mcp-session-id': opened.sessionId } })
  assert.equal(orphan.status, 404)
  assert.ok((await openSession(server, fresh.token)).sessionId)
  assert.equal((await server.admin('mcp.token.reveal', { id: issued.id })).token, fresh.token)
  await assert.rejects(() => server.admin('mcp.token.reissue', { id: 'tok_missing' }), /unknown access token tok_missing/)
  server.dispose()
})

test('revoking a token drops its stored secret', async () => {
  const { server, manager } = createFakeServer()
  const issued = await issueToken(server)
  assert.equal(manager.credentials.records.size, 1)
  await server.admin('mcp.token.revoke', { id: issued.id })
  assert.equal(manager.credentials.records.size, 0)
  await assert.rejects(() => server.admin('mcp.token.reveal', { id: issued.id }), /unknown access token/)
  server.dispose()
})

test('a session belongs to the token that opened it', async () => {
  const { server } = createFakeServer()
  const first = await issueToken(server, { name: 'first' })
  const second = await issueToken(server, { name: 'second' })
  const opened = await openSession(server, first.token)
  const body = { jsonrpc: '2.0', id: 2, method: 'ping', params: {} }

  // Another token's session answers exactly like one that never existed, so an id cannot be probed.
  const foreign = await postJson(server, body, { headers: { authorization: 'Bearer ' + second.token, 'mcp-session-id': opened.sessionId } })
  const unknown = await postJson(server, body, { headers: { authorization: 'Bearer ' + second.token, 'mcp-session-id': 'sess_missing' } })
  assert.equal(foreign.status, 404)
  assert.equal(unknown.status, 404)
  assert.equal(foreign.body, unknown.body)

  const own = await postJson(server, body, { headers: { ...opened.auth, 'mcp-session-id': opened.sessionId } })
  assert.equal(own.status, 200)

  // A DELETE closes a session only for the token that owns it.
  const foreignDelete = responseRecorder()
  await server.handle(createRequest({}, { method: 'DELETE', headers: { authorization: 'Bearer ' + second.token, 'mcp-session-id': opened.sessionId } }), foreignDelete)
  assert.equal(server.listSessions().length, 1)
  const ownDelete = responseRecorder()
  await server.handle(createRequest({}, { method: 'DELETE', headers: { ...opened.auth, 'mcp-session-id': opened.sessionId } }), ownDelete)
  assert.equal(ownDelete.status, 204)
  assert.equal(server.listSessions().length, 0)
  server.dispose()
})

test('each token carries its own profile and scope', async () => {
  const { server } = createFakeServer()
  const reader = await issueToken(server, { name: 'reader', profile: 'core', scope: 'readOnly' })
  const owner = await issueToken(server, { name: 'owner', profile: 'extended', scope: 'admin' })
  const readerSession = await openSession(server, reader.token)
  const ownerSession = await openSession(server, owner.token)

  const listed = await listWithToken(server, reader.token, readerSession.sessionId)
  assert.ok(listed.includes('vbridge_status'))
  assert.ok(!listed.includes('vbridge_list_libraries'))

  const refused = await callWithToken(server, reader.token, readerSession.sessionId, 3, 'vbridge_list_libraries', {})
  assert.equal(refused.error.code, -32602)
  assert.match(refused.error.message, /this token is allowed the core profile/)
  assert.equal(refused.error.data.unlock, "set this token's profile to extended in the Virtuoso Bridge settings")

  // vbridge_status reports the accessibility of the token that called it.
  const readerAccess = JSON.parse((await callWithToken(server, reader.token, readerSession.sessionId, 4, 'vbridge_status', {})).result.content[0].text).access
  assert.equal(readerAccess.profile, 'core')
  assert.equal(readerAccess.scope, 'readOnly')
  const ownerAccess = JSON.parse((await callWithToken(server, owner.token, ownerSession.sessionId, 5, 'vbridge_status', {})).result.content[0].text).access
  assert.equal(ownerAccess.profile, 'extended')
  assert.equal(ownerAccess.scope, 'admin')

  // Reconfiguring a token changes what its live session may call.
  await server.admin('mcp.token.configure', { id: reader.id, profile: 'extended', scope: 'standard' })
  const after = await listWithToken(server, reader.token, readerSession.sessionId, 6)
  assert.ok(after.includes('vbridge_list_libraries'))
  assert.ok(after.includes('vbridge_start'))
  const refusedScope = await callWithToken(server, reader.token, readerSession.sessionId, 7, 'vbridge_trust_host', { fingerprint: 'SHA256:x' })
  assert.equal(refusedScope.error.code, -32602)
  assert.match(refusedScope.error.message, /requires the admin scope; this token is set to standard/)
  assert.equal(refusedScope.error.data.unlock, "set this token's scope to admin in the Virtuoso Bridge settings")
  server.dispose()
})

test('a token is named by its owner, else by the first harness that connected, else by its key', async () => {
  const { server } = createFakeServer()
  const named = await issueToken(server, { name: '  reviewer  ' })
  const harness = await issueToken(server)
  const quiet = await issueToken(server)
  const rowOf = (summary, id) => summary.tokens.find((token) => token.id === id)

  assert.equal(rowOf(await server.admin('mcp.status'), named.id).displayName, 'reviewer')

  // No name yet: the client name of its first session names it.
  const first = await openSession(server, harness.token, { clientInfo: { name: 'qoder', version: '1.0' } })
  const connected = await server.admin('mcp.status')
  assert.equal(rowOf(connected, harness.id).displayName, 'qoder')
  assert.equal(rowOf(connected, harness.id).name, '')
  // The sidebar identifies the session by the token name and the session id.
  assert.equal(server.listSessions().find((session) => session.id === first.sessionId).label, 'qoder_' + first.sessionId)

  // A later session of another client does not take the name over.
  const second = await openSession(server, harness.token, { clientInfo: { name: 'other-client', version: '2.0' } })
  assert.equal(rowOf(await server.admin('mcp.status'), harness.id).displayName, 'qoder')

  // No name and no session: the last four characters of the key.
  const fallback = rowOf(connected, quiet.id)
  assert.equal(fallback.displayName, fallback.keyHint)
  assert.equal(fallback.displayName.length, 4)
  // The panel shows that key with its middle replaced by dots, never the secret.
  assert.equal(fallback.masked, fallback.masked.slice(0, 4) + '........' + fallback.keyHint)

  // An explicit name wins, and the live sessions follow it.
  await server.admin('mcp.token.configure', { id: harness.id, name: 'ci' })
  const renamed = await server.admin('mcp.status')
  assert.equal(rowOf(renamed, harness.id).displayName, 'ci')
  assert.equal(server.listSessions().find((session) => session.id === first.sessionId).label, 'ci_' + first.sessionId)

  // The summary lists every session under the token that opened it.
  assert.deepEqual(rowOf(renamed, harness.id).sessions.map((session) => session.id).sort(), [first.sessionId, second.sessionId].sort())
  assert.deepEqual(rowOf(renamed, quiet.id).sessions, [])
  server.dispose()
})

test('disabled MCP registers neither a GUI route nor a listener', async () => {
  const routes = []
  const webServer = {
    getOrigin: () => 'http://127.0.0.1:2161',
    register: (route) => {
      routes.push(route)
      return () => { route.disposed = true }
    },
  }
  const manager = createFakeManager()
  await manager.store.update({ mcp: { enabled: false } })
  const server = registerMcp({ ctx: { webServer }, manager, log: () => {}, version: 'test' })
  await server.ready
  assert.equal(routes.length, 0)
  assert.equal(server.summary().port, 32161)
  assert.equal(server.endpoint(), undefined)
  server.dispose()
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
  const cancelled = await call(server, init.session, 2, 'vbridge_script_cancel', { job_id: 'job_1' })
  assert.equal(cancelled.response.result.isError, false)
  const library = await call(server, init.session, 3, 'vbridge_list_libraries', {})
  assert.equal(library.response.result.isError, false)
  assert.equal(manager.calls.callApi, 1)
  server.dispose()
})

test('vbridge_status carries the profile, scope and every gated tool with what unlocks it', async () => {
  const { server, manager } = createFakeServer()
  await manager.store.update({ mcp: { profile: 'core', scope: 'readOnly' } })
  const init = await initialize(server)
  const status = await call(server, init.session, 2, 'vbridge_status', {})
  const access = status.response.result.structuredContent.access
  assert.equal(access.profile, 'core')
  assert.equal(access.scope, 'readOnly')
  assert.equal(access.delivery, 'wait')
  const scopeGroup = access.gated.find((group) => group.kind === 'scope' && group.needs === 'standard')
  assert.ok(scopeGroup.tools.includes('vbridge_start'))
  assert.match(scopeGroup.unlock, /scope to standard/)
  const profileGroup = access.gated.find((group) => group.kind === 'profile')
  assert.ok(profileGroup.tools.includes('vbridge_list_libraries'))
  const text = status.response.result.content.map((block) => block.text).join('\n')
  assert.match(text, /--- access: profile=core scope=readOnly/)
  assert.match(text, /vbridge_start/)
  server.dispose()
})

test('a tool outside the profile is refused with what would unlock it', async () => {
  const { server, manager } = createFakeServer()
  await manager.store.update({ mcp: { profile: 'core', scope: 'admin' } })
  const init = await initialize(server)
  const list = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})
  assert.ok(!list.response.result.tools.some((tool) => tool.name === 'vbridge_list_libraries'))
  const refused = await call(server, init.session, 3, 'vbridge_list_libraries', {})
  assert.equal(refused.response.error.code, -32602)
  assert.match(refused.response.error.message, /belongs to the extended profile/)
  assert.equal(refused.response.error.data.unlock, "set this token's profile to extended in the Virtuoso Bridge settings")
  server.dispose()
})

test('a manager error names the MCP tool and says when it is out of reach', async () => {
  const { server, manager } = createFakeServer()
  await manager.store.update({ mcp: { profile: 'extended', scope: 'readOnly' } })
  manager.callApi = async () => {
    throw new Error('no virtuoso-bridge runtime is running; use virtuoso_bridge_runtime action "start" first')
  }
  const init = await initialize(server)
  const failed = await call(server, init.session, 2, 'vbridge_list_libraries', {})
  assert.equal(failed.response.result.isError, true)
  const text = failed.response.result.content.map((block) => block.text).join('\n')
  assert.match(text, /use vbridge_start first/)
  assert.ok(!text.includes('virtuoso_bridge_runtime'))
  assert.match(text, /Not callable in this session: vbridge_start/)
  assert.equal(failed.response.result.structuredContent.error.message, 'no virtuoso-bridge runtime is running; use vbridge_start first')
  assert.equal(failed.response.result.structuredContent.gated[0].tool, 'vbridge_start')
  server.dispose()
})

test('a tool result that names a DSH tool is rewritten inside the content text', async () => {
  const { server, manager } = createFakeServer()
  manager.diagnose = async () => ({
    ok: false,
    checks: [{ name: 'venv', ok: false, detail: 'Run virtuoso_bridge_setup with action "install" first.' }],
  })
  const init = await initialize(server)
  const diagnosis = await call(server, init.session, 2, 'vbridge_setup_diagnose', {})
  const text = diagnosis.response.result.content.map((block) => block.text).join('\n')
  assert.match(text, /vbridge_setup_install/)
  assert.ok(!text.includes('virtuoso_bridge_setup'))
  server.dispose()
})

test('the api index lists method names and keeps signatures behind a target', async () => {
  const { server, manager } = createFakeServer()
  const seen = []
  manager.describeApi = async (options) => {
    seen.push(options)
    return {
      runtime: 'rt_1',
      targets: {
        client: {
          path: 'virtuoso_bridge.client',
          class: 'Client',
          module: 'virtuoso_bridge.client',
          summary: 'the client',
          methods: [{ name: 'execute_skill', signature: 'execute_skill(expr)', summary: 'run', doc: 'a long docstring', params: [{ name: 'expr' }] }],
          properties: [{ name: 'version' }],
          children: { schematic: { path: 'virtuoso_bridge.client.schematic' } },
        },
      },
      classes: { Client: { doc: 'x'.repeat(5000) } },
    }
  }
  const init = await initialize(server)
  const index = await call(server, init.session, 2, 'vbridge_api_describe', { connection: 'alpha' })
  const payload = index.response.result.structuredContent
  assert.deepEqual(payload.targets.client.methods, ['execute_skill'])
  assert.deepEqual(payload.targets.client.properties, ['version'])
  assert.deepEqual(payload.targets.client.children, ['schematic'])
  assert.equal(payload.classes, undefined)
  assert.match(payload.hint, /with a target for signatures/)
  assert.equal(seen[0].connection, 'alpha')
  const full = await call(server, init.session, 3, 'vbridge_api_describe', { target: 'client', method: 'execute_skill' })
  assert.equal(full.response.result.structuredContent.targets.client.methods[0].signature, 'execute_skill(expr)')
  server.dispose()
})

test('libraries answer with paths and a runtime reference reaches the manager', async () => {
  const { server, manager } = createFakeServer()
  const seen = []
  manager.callApi = async (options) => {
    seen.push(options)
    if (options.method === 'list') return { runtime: 'rt_1', result: ['libA'] }
    return { runtime: 'rt_1', result: { name: 'libA', path: '/pdk/libA', technology_library: 'tsmc' } }
  }
  const init = await initialize(server)
  const listed = await call(server, init.session, 2, 'vbridge_list_libraries', { runtime: 'rt_2' })
  assert.deepEqual(listed.response.result.structuredContent.libs, [{ name: 'libA', path: '/pdk/libA', technologyLibrary: 'tsmc' }])
  assert.equal(seen.length, 2)
  assert.equal(seen[0].runtime, 'rt_2')
  assert.equal(seen[1].runtime, 'rt_2')
  server.dispose()
})

test('vbridge_status narrows to one connection and refuses an unknown one', async () => {
  const manager = createFakeManager()
  manager.store.connection = (ref) => (ref === 'alpha' ? { id: 'conn_a', name: 'alpha' } : undefined)
  manager.getAgentState = () => ({
    ok: true,
    connections: [{ id: 'conn_a', name: 'alpha' }, { id: 'conn_b', name: 'beta' }],
    runtimes: [{ id: 'rt_1', connectionId: 'conn_a' }, { id: 'rt_2', connectionId: 'conn_b' }],
    activeActions: [{ id: 'act_1', runtimeId: 'rt_1' }, { id: 'act_2', runtimeId: 'rt_2' }],
  })
  const { server } = createFakeServer(manager)
  const init = await initialize(server)
  const narrowed = await call(server, init.session, 2, 'vbridge_status', { connection: 'alpha' })
  const state = narrowed.response.result.structuredContent.state
  assert.deepEqual(state.connections.map((item) => item.id), ['conn_a'])
  assert.deepEqual(state.runtimes.map((item) => item.id), ['rt_1'])
  assert.deepEqual(state.activeActions.map((item) => item.id), ['act_1'])
  const unknown = await call(server, init.session, 3, 'vbridge_status', { connection: 'gamma' })
  assert.equal(unknown.response.result.isError, true)
  assert.match(unknown.response.result.content[0].text, /unknown connection gamma/)
  server.dispose()
})

test('startup stays small and status help returns only the requested guide without runtime inspection', async () => {
  const { server } = createFakeServer()
  const init = await initialize(server)
  const prompt = init.response.result.instructions
  assert.ok(prompt.length <= 400)
  assert.match(prompt, /Analog integrated circuit.*Virtuoso.*Spectre/)
  assert.doesNotMatch(prompt, /intended idle CIW/)
  const reply = await call(server, init.session, 2, 'vbridge_status', { help: 'connection' })
  const data = reply.response.result.structuredContent
  assert.match(data.guide, /intended idle CIW/)
  assert.equal(data.state, undefined)
  assert.equal(data.topic, 'connection')
  assert.ok(data.access)
})
