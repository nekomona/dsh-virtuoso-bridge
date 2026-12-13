import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TASKS_CAPABILITY,
  createRequest,
  createWatchHarness,
  issueToken,
  openSession as openHttpSession,
  postJson,
  responseRecorder,
  until,
} from './mcp-fixtures.mjs'

/** Every JSON-RPC message a stream has written so far. */
function messages(body) {
  return body
    .split('\n\n')
    .map((chunk) => chunk.split('\n').find((line) => line.startsWith('data: ')))
    .filter(Boolean)
    .map((line) => JSON.parse(line.slice('data: '.length)))
}

function notifications(body) {
  return messages(body).filter((message) => message.method === 'notifications/tasks/status')
}

async function openSession(h, capabilities) {
  const issued = await issueToken(h.server)
  const opened = await openHttpSession(h.server, issued.token, {
    capabilities,
    clientInfo: { name: 'stream-client', version: '1.0' },
  })
  return { auth: opened.auth, sessionId: opened.sessionId, tokenId: issued.id }
}

async function openStream(h, { auth = {}, sessionId = '', accept = 'text/event-stream', remote } = {}) {
  const request = createRequest({}, { method: 'GET', remote, headers: { accept, 'mcp-session-id': sessionId, ...auth } })
  const response = responseRecorder()
  await h.server.handle(request, response)
  return response
}

test('a GET stream opens, delivers a status notification and cleans up on close', async () => {
  const h = await createWatchHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const { auth, sessionId } = await openSession(h, TASKS_CAPABILITY)
    const created = await postJson(
      h.server,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'vbridge_task_submit',
          arguments: { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 4 }, required_consecutive: 1 },
          task: {},
        },
      },
      { headers: { ...auth, 'mcp-session-id': sessionId } },
    )
    const taskId = JSON.parse(created.body).result.task.taskId

    const response = await openStream(h, { auth, sessionId })
    assert.equal(response.status, 200)
    assert.match(response.headers['Content-Type'], /text\/event-stream/)
    assert.equal(h.server.streams.size, 1)

    await until(() => h.server.handles.get(taskId).watchTaskId !== '', 'the submit to land')
    h.clock.at += 60_000
    await h.tick()
    await until(() => notifications(response.body).some((item) => item.params.status === 'completed'), 'the completed notification')

    const last = notifications(response.body).at(-1)
    assert.equal(last.params.taskId, taskId)
    assert.equal(last.params.status, 'completed')
    assert.match(last.params.statusMessage, /brief/)

    response.emit('close')
    assert.equal(h.server.streams.size, 0)
    assert.equal(response.writableEnded, true)

    // A stream that opens later is told the current state instead of nothing.
    const late = await openStream(h, { auth, sessionId })
    await until(() => notifications(late.body).length > 0, 'the current status')
    assert.equal(notifications(late.body).at(-1).params.status, 'completed')
    late.emit('close')
  } finally {
    await h.dispose()
  }
})

test('the stream needs a token, loopback, a session and the event-stream accept header', async () => {
  const h = await createWatchHarness()
  try {
    const { auth, sessionId } = await openSession(h, TASKS_CAPABILITY)
    const noAuth = await openStream(h, { sessionId })
    assert.equal(noAuth.status, 401)
    const remote = await openStream(h, { auth, sessionId, remote: 'non-loopback.invalid' })
    assert.equal(remote.status, 403)
    const noSession = await openStream(h, { auth })
    assert.equal(noSession.status, 400)
    const unknown = await openStream(h, { auth, sessionId: 'sess_missing' })
    assert.equal(unknown.status, 404)
    // A session another token opened answers like one that never existed.
    const other = await openSession(h, TASKS_CAPABILITY)
    const foreign = await openStream(h, { auth: other.auth, sessionId })
    assert.equal(foreign.status, 404)
    assert.equal(foreign.body, unknown.body)
    const wrongAccept = await openStream(h, { auth, sessionId, accept: 'application/json' })
    assert.equal(wrongAccept.status, 406)
    assert.equal(h.server.streams.size, 0)

    // The POST transport is untouched by the stream.
    const ping = await postJson(h.server, { jsonrpc: '2.0', id: 9, method: 'ping' }, { headers: { ...auth, 'mcp-session-id': sessionId } })
    assert.equal(ping.status, 200)
  } finally {
    await h.dispose()
  }
})

test('at most four streams are held for one token and revoking it closes them', async () => {
  const h = await createWatchHarness()
  try {
    const { auth, sessionId, tokenId } = await openSession(h, TASKS_CAPABILITY)
    const held = []
    for (let index = 0; index < 4; index += 1) held.push(await openStream(h, { auth, sessionId }))
    assert.equal(h.server.streams.size, 4)

    const refused = await openStream(h, { auth, sessionId })
    assert.equal(refused.status, 429)
    assert.equal(h.server.streams.size, 4)

    await h.server.admin('mcp.token.revoke', { id: tokenId })
    assert.equal(h.server.streams.size, 0)
    for (const response of held) assert.equal(response.writableEnded, true)
  } finally {
    await h.dispose()
  }
})

test('a session that does not use task handles is told there is nothing to stream', async () => {
  const h = await createWatchHarness()
  try {
    const { auth, sessionId } = await openSession(h)
    const response = await openStream(h, { auth, sessionId })
    assert.equal(response.status, 405)
    assert.equal(response.headers.Allow, 'POST, DELETE, OPTIONS')
    assert.match(response.body, /vbridge_task_wait/)
    assert.equal(h.server.streams.size, 0)
  } finally {
    await h.dispose()
  }
})
