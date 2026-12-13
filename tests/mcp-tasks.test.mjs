import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TASKS_CAPABILITY,
  createFakeServer,
  createRequest,
  createWatchHarness,
  FINISHED,
  initialize,
  issueToken,
  openSession,
  postJson,
  responseRecorder,
  until,
} from './mcp-fixtures.mjs'

const TASK_TOOLS = [
  'vbridge_task_submit',
  'vbridge_task_list',
  'vbridge_task_status',
  'vbridge_task_cancel',
  'vbridge_task_briefs',
  'vbridge_task_wait',
  'vbridge_task_ack',
  'vbridge_task_sweep',
  'vbridge_task_notify',
]

const createHarness = createWatchHarness
async function listNames(h, session, id = 2) {
  return (await h.request(session, id, 'tools/list', {})).result.tools.map((tool) => tool.name)
}

test('the watch tools follow the profile and scope filters', async () => {
  const h = await createHarness()
  try {
    const init = await initialize(h.server)
    // The default session holds a long-poll, so vbridge_task_briefs is not offered.
    const listed = await listNames(h, init.session)
    for (const name of TASK_TOOLS) {
      if (name === 'vbridge_task_briefs') assert.ok(!listed.includes(name), name)
      else assert.ok(listed.includes(name), name)
    }

    await h.manager.store.update({ mcp: { profile: 'readonly' } })
    const readonly = await listNames(h, init.session, 3)
    for (const name of TASK_TOOLS) assert.ok(!readonly.includes(name), name)

    await h.manager.store.update({ mcp: { profile: 'core', scope: 'readOnly' } })
    const core = await listNames(h, init.session, 4)
    assert.ok(core.includes('vbridge_task_list'))
    assert.ok(core.includes('vbridge_task_status'))
    assert.ok(core.includes('vbridge_task_wait'))
    assert.ok(core.includes('vbridge_task_ack'))
    assert.ok(!core.includes('vbridge_task_submit'))
    assert.ok(!core.includes('vbridge_task_cancel'))
    assert.ok(!core.includes('vbridge_task_sweep'))
    assert.ok(!core.includes('vbridge_task_notify'))

    const submit = await h.call(init.session, 'vbridge_task_submit', { kind: 'wait_for_resource' })
    assert.equal(submit.error.code, -32602)
    assert.match(submit.error.message, /standard scope/)
    const sweep = await h.call(init.session, 'vbridge_task_sweep', {})
    assert.match(sweep.error.message, /admin scope/)
    const notify = await h.call(init.session, 'vbridge_task_notify', { action: 'show' })
    assert.match(notify.error.message, /admin scope/)
  } finally {
    await h.dispose()
  }
})

test('initialize detects the one delivery method this client can use', async () => {
  const h = await createHarness()
  try {
    // Task handles need both the version that has them and a client that declares them.
    const handles = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    assert.deepEqual(handles.response.result.capabilities.tasks, TASKS_CAPABILITY.tasks)
    assert.equal(handles.session.delivery, 'handles')
    assert.match(handles.response.result.instructions, /tasks\/result/)
    assert.ok(!handles.response.result.instructions.includes('vbridge_task_wait'))
    const handleNames = await listNames(h, handles.session)
    assert.ok(!handleNames.includes('vbridge_task_wait'))
    assert.ok(!handleNames.includes('vbridge_task_briefs'))

    // No tasks capability: the session holds a long-poll instead.
    const waiting = await initialize(h.server)
    assert.equal(waiting.response.result.capabilities.tasks, undefined)
    assert.equal(waiting.session.delivery, 'wait')
    assert.match(waiting.response.result.instructions, /vbridge_task_wait/)
    assert.ok(!waiting.response.result.instructions.includes('vbridge_task_briefs'))
    const waitNames = await listNames(h, waiting.session)
    assert.ok(waitNames.includes('vbridge_task_wait'))
    assert.ok(!waitNames.includes('vbridge_task_briefs'))

    // A version without tasks falls back even when the client declares the capability.
    const old = await initialize(h.server, undefined, { protocolVersion: '2024-11-05', capabilities: TASKS_CAPABILITY })
    assert.equal(old.session.delivery, 'wait')
    assert.equal(old.response.result.capabilities.tasks, undefined)

    // The configured override wins over detection.
    await h.manager.store.update({ mcp: { delivery: 'pull' } })
    const pulling = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    assert.equal(pulling.session.delivery, 'pull')
    const pullNames = await listNames(h, pulling.session)
    assert.ok(pullNames.includes('vbridge_task_briefs'))
    assert.ok(!pullNames.includes('vbridge_task_wait'))
    assert.equal(pulling.response.result.capabilities.tasks, undefined)
    // The submit stays; it just carries no task support in this mode.
    const submit = (await h.request(pulling.session, 5, 'tools/list', {})).result.tools.find((tool) => tool.name === 'vbridge_task_submit')
    assert.equal(submit.execution, undefined)
  } finally {
    await h.dispose()
  }
})

test('a session is refused the tools of another delivery method', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const waiting = await initialize(h.server)
    const briefs = await h.call(waiting.session, 'vbridge_task_briefs', {})
    assert.equal(briefs.error.code, -32602)
    assert.match(briefs.error.message, /not part of this session's wait delivery/)

    const augmented = await h.request(waiting.session, 3, 'tools/call', {
      name: 'vbridge_task_submit',
      arguments: { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 4 } },
      task: {},
    })
    assert.equal(augmented.error.code, -32602)
    assert.match(augmented.error.message, /needs the handles delivery mode/)

    const status = await h.request(waiting.session, 4, 'tasks/get', { taskId: 'task_x' })
    assert.equal(status.error.code, -32601)
    assert.match(status.error.message, /no method: tasks\/get/)

    // A handles session has no other way to read a brief, so a plain submit is refused.
    const handles = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    const plain = await h.call(handles.session, 'vbridge_task_submit', { kind: 'wait_for_resource' })
    assert.equal(plain.error.code, -32602)
    assert.match(plain.error.message, /task: \{\}/)
    const wait = await h.call(handles.session, 'vbridge_task_wait', { wait_ms: 0 })
    assert.equal(wait.error.code, -32602)
    assert.match(wait.error.message, /tasks\/result/)
  } finally {
    await h.dispose()
  }
})

test('newer history cannot displace active watches at the dashboard limit', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const active = await h.watcher.submit({ kind: 'wait_for_resource',
      request: { predicate: { metric: 'load1', op: '<', value: 1 } } })
    for (let i = 0; i < 21; i++) {
      await h.watcher.submit({ kind: 'wait_for_simulation', request: { code: 'print(1)' } })
    }
    const rows = h.watcher.stateTasks({ includeOrigin: true })
    assert.equal(rows.length, 20)
    assert.equal(rows[0].id, active.task.id)
  } finally {
    await h.dispose()
  }
})

test('dashboard distinguishes DSH sessions and MCP keys without exposing transport sessions', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const { session } = await initialize(h.server)
    session.tokenId = 'tok_1234567890abcdef'
    session.agentId = 'lab_team_' + session.id
    const result = await h.call(session, 'vbridge_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
    const mcp = result.result.structuredContent.task
    const dsh = await h.watcher.submit({ kind: 'wait_for_simulation', request: { code: 'print(1)' },
      origin: { kind: 'dsh', sessionId: 'session-example', agentId: 'private' } })
    const rows = h.watcher.stateTasks({ includeOrigin: true })
    assert.deepEqual(rows.find(row => row.id === mcp.id).origin,
      { kind: 'mcp', keyName: 'lab_team', keyId: session.tokenId, client: 'test-client' })
    assert.deepEqual(rows.find(row => row.id === dsh.task.id).origin, { kind: 'dsh', sessionId: 'session-example' })
    assert.ok(h.watcher.stateTasks().every(row => !('origin' in row)))
  } finally {
    await h.dispose()
  }
})

test('a brief is claimed once and only its own lease acks it', async () => {
  const h = await createHarness({ checker: () => FINISHED, delivery: 'pull' })
  try {
    const init = await initialize(h.server)
    const submitted = await h.call(init.session, 'vbridge_task_submit', {
      kind: 'wait_for_simulation',
      code: 'print(1)',
      label: 'corner sweep',
    })
    const value = submitted.result.structuredContent
    assert.equal(value.ok, true)
    assert.equal(value.task.state, 'satisfied')
    assert.equal(value.brief.criterion, 'finished')
    // The ledger records the calling session, not a constant agent id.
    assert.equal(value.task.origin.kind, 'mcp')
    assert.equal(value.task.origin.sessionId, init.session.id)
    assert.equal(value.task.origin.client, 'test-client')

    const relative = await h.call(init.session, 'vbridge_task_submit', { kind: 'wait_for_simulation', path: 'checker.py' })
    assert.equal(relative.result.isError, true)
    assert.match(relative.result.content[0].text, /must be absolute/)

    const claimed = await h.call(init.session, 'vbridge_task_briefs', {})
    const briefs = claimed.result.structuredContent.briefs
    assert.equal(briefs.length, 1)
    assert.ok(briefs[0].leaseId)
    const again = await h.call(init.session, 'vbridge_task_briefs', {})
    assert.deepEqual(again.result.structuredContent.briefs, [])

    const wrong = await h.call(init.session, 'vbridge_task_ack', { brief: briefs[0].briefId, lease: 'lease_nope' })
    assert.equal(wrong.result.isError, true)
    assert.match(wrong.result.content[0].text, /lease mismatch/)

    const acked = await h.call(init.session, 'vbridge_task_ack', { brief: briefs[0].briefId, lease: briefs[0].leaseId })
    assert.equal(acked.result.isError, false)
    const task = await h.watcher.ledger.get('conn_a', value.task.id)
    assert.equal(task.state, 'delivered')
  } finally {
    await h.dispose()
  }
})

test('a long-poll returns the brief as soon as the watch satisfies it', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const init = await initialize(h.server)
    const submitted = await h.call(init.session, 'vbridge_task_submit', {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 4 },
      required_consecutive: 1,
    })
    const taskId = submitted.result.structuredContent.task.id

    const waiting = h.call(init.session, 'vbridge_task_wait', { wait_ms: 60000 }, 2)
    await until(() => h.watcher.waiters.size === 1, 'the long-poll to arm')
    h.clock.at += 60_000
    await h.tick()

    const response = await waiting
    const value = response.result.structuredContent
    assert.equal(value.reason, 'brief')
    assert.equal(value.briefs.length, 1)
    assert.equal(value.briefs[0].taskId, taskId)
    assert.ok(value.briefs[0].leaseId)
    assert.equal(h.watcher.waiters.size, 0)
  } finally {
    await h.dispose()
  }
})

test('a long-poll timeout means no brief yet and the watch keeps sampling', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.9 } }) })
  try {
    const init = await initialize(h.server)
    const submitted = await h.call(init.session, 'vbridge_task_submit', {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 0.1 },
    })
    const taskId = submitted.result.structuredContent.task.id

    const waiting = h.call(init.session, 'vbridge_task_wait', { wait_ms: 5000 }, 2)
    await until(() => h.watcher.waiters.size === 1, 'the long-poll to arm')
    h.clock.at += 5000
    await h.runTimers()

    const response = await waiting
    assert.equal(response.result.structuredContent.reason, 'timeout')
    assert.deepEqual(response.result.structuredContent.briefs, [])
    assert.match(response.result.content[0].text, /TIMEOUT/)
    const task = await h.watcher.ledger.get('conn_a', taskId)
    assert.equal(task.state, 'watching')
  } finally {
    await h.dispose()
  }
})

test('a long-poll ends without an answer when the client closes the connection', async () => {
  const h = await createHarness()
  try {
    const issued = await issueToken(h.server)
    const opened = await openSession(h.server, issued.token)
    const request = createRequest(
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'vbridge_task_wait', arguments: { wait_ms: 60000 } } },
      { headers: { ...opened.auth, 'mcp-session-id': opened.sessionId } },
    )
    const response = responseRecorder()
    const pending = h.server.handle(request, response)
    await until(() => h.watcher.waiters.size === 1, 'the long-poll to arm')
    response.emit('close')
    await pending

    assert.equal(response.status, 0)
    assert.equal(response.body, '')
    assert.equal(h.watcher.waiters.size, 0)
  } finally {
    await h.dispose()
  }
})

test('a watch task records the token name and session id of the session that submitted it', async () => {
  const h = await createHarness({ checker: () => FINISHED, delivery: 'pull' })
  try {
    const issued = await issueToken(h.server, { name: 'reviewer' })
    const opened = await openSession(h.server, issued.token)
    const submitted = await postJson(
      h.server,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'vbridge_task_submit', arguments: { kind: 'wait_for_simulation', code: 'print(1)' } },
      },
      { headers: { ...opened.auth, 'mcp-session-id': opened.sessionId } },
    )
    const value = JSON.parse(JSON.parse(submitted.body).result.content[0].text)
    assert.equal(value.task.origin.kind, 'mcp')
    assert.equal(value.task.origin.agentId, 'reviewer_' + opened.sessionId)
    assert.equal(value.task.origin.sessionId, opened.sessionId)

    // A token without a name is filed under the harness its first session reported.
    const anonymous = await issueToken(h.server)
    const second = await openSession(h.server, anonymous.token, { clientInfo: { name: 'qoder', version: '1.0' } })
    const again = await postJson(
      h.server,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'vbridge_task_submit', arguments: { kind: 'wait_for_simulation', code: 'print(1)' } },
      },
      { headers: { ...second.auth, 'mcp-session-id': second.sessionId } },
    )
    assert.equal(JSON.parse(JSON.parse(again.body).result.content[0].text).task.origin.agentId, 'qoder_' + second.sessionId)
  } finally {
    await h.dispose()
  }
})

test('at most four long-polls are held for one token', async () => {
  const h = await createHarness()
  const held = []
  try {
    const init = await initialize(h.server)
    for (let index = 0; index < 4; index += 1) {
      held.push(h.call(init.session, 'vbridge_task_wait', { wait_ms: 60000 }, index + 1))
    }
    await until(() => h.watcher.waiters.size === 4, 'four long-polls to arm')

    const refused = await h.call(init.session, 'vbridge_task_wait', { wait_ms: 60000 }, 9)
    assert.equal(refused.error.code, -32000)
    assert.match(refused.error.message, /too many concurrent/)
    assert.equal(h.watcher.waiters.size, 4)
  } finally {
    await h.dispose()
  }
  for (const response of await Promise.all(held)) {
    assert.equal(response.result.structuredContent.reason, 'closed')
  }
})

test('a brief outlives its session and the next session claims it', async () => {
  const h = await createHarness({ checker: () => FINISHED, delivery: 'pull' })
  try {
    const first = await initialize(h.server)
    const submitted = await h.call(first.session, 'vbridge_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
    const taskId = submitted.result.structuredContent.task.id
    h.server.closeSession(first.session.id)
    assert.equal(h.server.listSessions().length, 0)

    const second = await initialize(h.server, { name: 'other-client', version: '2.0' })
    const claimed = await h.call(second.session, 'vbridge_task_briefs', {})
    const briefs = claimed.result.structuredContent.briefs
    assert.equal(briefs.length, 1)
    assert.equal(briefs[0].taskId, taskId)

    const stored = await h.watcher.ledger.briefs('conn_a', taskId)
    assert.equal(stored[0].state, 'leased')
    assert.equal(stored[0].lease.owner, second.session.id)
  } finally {
    await h.dispose()
  }
})

test('initialize announces the briefs that are already waiting', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const quiet = await initialize(h.server)
    assert.ok(!quiet.response.result.instructions.includes('watch brief(s) are waiting'))
    assert.match(quiet.response.result.instructions, /vbridge_task_wait/)
    assert.match(quiet.response.result.instructions, /never authorizes cancelling/)

    await h.call(quiet.session, 'vbridge_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
    const loud = await initialize(h.server)
    assert.match(loud.response.result.instructions, /1 watch brief\(s\) are waiting/)
  } finally {
    await h.dispose()
  }
})

test('the task resources and the simulation-watch prompt are exposed', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const init = await initialize(h.server)
    const submitted = await h.call(init.session, 'vbridge_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
    const taskId = submitted.result.structuredContent.task.id

    const listed = await h.request(init.session, 2, 'resources/list', {})
    assert.ok(listed.result.resources.some((item) => item.uri === 'virtuoso://tasks'))

    const all = await h.request(init.session, 3, 'resources/read', { uri: 'virtuoso://tasks' })
    const summary = JSON.parse(all.result.contents[0].text)
    assert.equal(summary.pendingBriefs, 1)
    assert.equal(summary.tasks[0].id, taskId)

    const one = await h.request(init.session, 4, 'resources/read', { uri: 'virtuoso://tasks/' + taskId })
    const detail = JSON.parse(one.result.contents[0].text)
    assert.equal(detail.task.id, taskId)
    assert.equal(detail.briefs.length, 1)

    const missing = await h.request(init.session, 5, 'resources/read', { uri: 'virtuoso://tasks/task_missing' })
    assert.equal(missing.error.code, -32602)

    const prompt = await h.request(init.session, 6, 'prompts/get', { name: 'simulation-watch', arguments: { connection: 'alpha' } })
    const text = prompt.result.messages[0].content.text
    assert.match(text, /vbridge_task_submit/)
    assert.match(text, /vbridge_task_wait/)
    assert.match(text, /never authorizes cancelling/)
  } finally {
    await h.dispose()
  }
})

test('without a watcher the watch tools are not offered and every call says why', async () => {
  const { server } = createFakeServer()
  try {
    const init = await initialize(server)
    const listed = (await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})).response.result.tools
    for (const name of TASK_TOOLS) assert.ok(!listed.some((tool) => tool.name === name), name)

    const args = {
      vbridge_task_submit: { kind: 'wait_for_resource' },
      vbridge_task_list: {},
      vbridge_task_status: { task: 'task_1' },
      vbridge_task_cancel: { task: 'task_1' },
      vbridge_task_briefs: {},
      vbridge_task_wait: { wait_ms: 0 },
      vbridge_task_ack: { brief: 'brief_1', lease: 'lease_1' },
      vbridge_task_sweep: {},
      vbridge_task_notify: { action: 'show' },
    }
    for (const name of TASK_TOOLS) {
      const response = await server.dispatch(
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args[name] } },
        init.session,
        'test-key',
        {},
      )
      assert.equal(response.response.error.code, -32602, name)
      assert.match(response.response.error.message, /needs the task watcher/, name)
    }
  } finally {
    server.dispose()
  }
})

test('a switched-off watcher is reported as disabled rather than unavailable', async () => {
  const { server, manager } = createFakeServer()
  try {
    await manager.store.update({ taskWatcher: false })
    const init = await initialize(server)
    const response = await server.dispatch(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'vbridge_task_list', arguments: {} } },
      init.session,
      'test-key',
      {},
    )
    assert.equal(response.response.error.code, -32602)
    assert.match(response.response.error.message, /switched off in the Virtuoso Bridge settings/)
  } finally {
    server.dispose()
  }
})

test('a task-augmented submit returns a handle that follows the watch', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const init = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vbridge_task_submit',
      arguments: { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 4 }, required_consecutive: 1 },
      task: { ttl: 60_000 },
    })
    const handle = created.result.task
    assert.match(handle.taskId, /^task_[0-9a-f]{32}$/)
    assert.equal(handle.status, 'working')
    assert.equal(handle.ttl, 60_000)
    assert.match(handle.createdAt, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal(created.result._meta['io.modelcontextprotocol/related-task'].taskId, handle.taskId)

    await until(() => h.server.handles.get(handle.taskId).watchTaskId !== '', 'the submit to land')
    const working = await h.request(init.session, 3, 'tasks/get', { taskId: handle.taskId })
    assert.equal(working.result.status, 'working')
    assert.match(working.result.statusMessage, /sampling/)

    h.clock.at += 60_000
    await h.tick()

    const done = await h.request(init.session, 4, 'tasks/get', { taskId: handle.taskId })
    assert.equal(done.result.status, 'completed')

    const result = await h.request(init.session, 5, 'tasks/result', { taskId: handle.taskId })
    const value = result.result
    assert.equal(value.isError, false)
    assert.match(value.content[0].text, /is satisfied/)
    assert.equal(value.structuredContent.criterion, 'resource-met')
    assert.ok(value.structuredContent.brief.briefId)
    assert.ok(value.structuredContent.brief.leaseId)

    const acked = await h.call(init.session, 'vbridge_task_ack', {
      brief: value.structuredContent.brief.briefId,
      lease: value.structuredContent.brief.leaseId,
    })
    assert.equal(acked.result.isError, false)
    const stored = await h.watcher.ledger.get('conn_a', value.structuredContent.taskId)
    assert.equal(stored.state, 'delivered')
  } finally {
    await h.dispose()
  }
})

test('tasks/result blocks until the watch satisfies the task', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const init = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vbridge_task_submit',
      arguments: { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 4 }, required_consecutive: 1 },
      task: {},
    })
    const taskId = created.result.task.taskId
    await until(() => h.server.handles.get(taskId).watchTaskId !== '', 'the submit to land')

    const waiting = h.request(init.session, 3, 'tasks/result', { taskId })
    await until(() => h.watcher.waiters.size === 1, 'the result to block')
    h.clock.at += 60_000
    await h.tick()

    const response = await waiting
    assert.equal(response.result.isError, false)
    assert.equal(response.result.structuredContent.taskId, h.server.handles.get(taskId).watchTaskId)
    assert.equal(h.watcher.waiters.size, 0)
  } finally {
    await h.dispose()
  }
})

test('tasks/cancel stops the watch and refuses a handle that already finished', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.9 } }) })
  try {
    const init = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vbridge_task_submit',
      arguments: { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 0.1 } },
      task: {},
    })
    const taskId = created.result.task.taskId
    await until(() => h.server.handles.get(taskId).watchTaskId !== '', 'the submit to land')
    const watchTaskId = h.server.handles.get(taskId).watchTaskId

    const cancelled = await h.request(init.session, 3, 'tasks/cancel', { taskId })
    assert.equal(cancelled.result.status, 'cancelled')
    const stored = await h.watcher.ledger.get('conn_a', watchTaskId)
    assert.equal(stored.state, 'cancelled')

    const again = await h.request(init.session, 4, 'tasks/cancel', { taskId })
    assert.equal(again.error.code, -32602)
    assert.match(again.error.message, /already cancelled/)

    const result = await h.request(init.session, 5, 'tasks/result', { taskId })
    assert.equal(result.result.isError, true)
    assert.match(result.result.content[0].text, /cancelled/)
  } finally {
    await h.dispose()
  }
})

test('a rejected submit fails its handle and tasks/result returns the failure', async () => {
  const h = await createHarness()
  try {
    const init = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vbridge_task_submit',
      arguments: { kind: 'wait_for_simulation', path: 'checker.py' },
      task: {},
    })
    const taskId = created.result.task.taskId
    await until(() => h.server.handles.get(taskId).submitError !== '', 'the submit to settle')

    const status = await h.request(init.session, 3, 'tasks/get', { taskId })
    assert.equal(status.result.status, 'failed')
    assert.match(status.result.statusMessage, /must be absolute/)

    const result = await h.request(init.session, 4, 'tasks/result', { taskId })
    assert.equal(result.result.isError, true)
    assert.match(result.result.content[0].text, /must be absolute/)
  } finally {
    await h.dispose()
  }
})

test('a handle belongs to its token and only a capable tool may be augmented', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const init = await initialize(h.server, undefined, { capabilities: TASKS_CAPABILITY })
    assert.deepEqual(init.response.result.capabilities.tasks, { list: {}, cancel: {}, requests: { tools: { call: {} } } })

    const listed = (await h.request(init.session, 2, 'tools/list', {})).result.tools
    // A handles session has no other way to read a brief, so the submit must be augmented.
    assert.deepEqual(listed.find((tool) => tool.name === 'vbridge_task_submit').execution, { taskSupport: 'required' })
    assert.equal(listed.find((tool) => tool.name === 'vbridge_task_wait'), undefined)

    const refused = await h.request(init.session, 3, 'tools/call', {
      name: 'vbridge_task_ack',
      arguments: { brief: 'brief_1', lease: 'lease_1' },
      task: {},
    })
    assert.equal(refused.error.code, -32602)
    assert.match(refused.error.message, /task-augmented/)

    const created = await h.request(init.session, 4, 'tools/call', {
      name: 'vbridge_task_submit',
      arguments: { kind: 'wait_for_simulation', code: 'print(1)' },
      task: {},
    })
    const taskId = created.result.task.taskId

    // Another token, and an id that never existed, answer alike.
    const foreign = await h.request(init.session, 5, 'tasks/get', { taskId }, 'other-token')
    assert.equal(foreign.error.code, -32602)
    assert.match(foreign.error.message, /unknown task/)
    const missing = await h.request(init.session, 6, 'tasks/get', { taskId: 'task_missing' })
    assert.equal(missing.error.code, -32602)

    const own = await h.request(init.session, 7, 'tasks/list', {})
    assert.deepEqual(own.result.tasks.map((task) => task.taskId), [taskId])
    const other = await h.request(init.session, 8, 'tasks/list', {}, 'other-token')
    assert.deepEqual(other.result.tasks, [])
  } finally {
    await h.dispose()
  }
})

test('without a watcher no task capability is advertised and tasks/* report it', async () => {
  const { server } = createFakeServer()
  try {
    // A client that declares tasks still gets no handles when there is no watcher to track.
    const init = await initialize(server, undefined, { capabilities: TASKS_CAPABILITY })
    assert.equal(init.response.result.capabilities.tasks, undefined)
    const listed = (await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})).response.result.tools
    assert.equal(listed.find((tool) => tool.name === 'vbridge_task_submit'), undefined)

    const augmented = await server.dispatch(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'vbridge_task_submit', arguments: { kind: 'wait_for_resource' }, task: {} } },
      init.session,
      'k',
      {},
    )
    assert.equal(augmented.response.error.code, -32602)
    assert.match(augmented.response.error.message, /needs the task watcher/)

    const status = await server.dispatch({ jsonrpc: '2.0', id: 4, method: 'tasks/get', params: { taskId: 'task_x' } }, init.session, 'k', {})
    assert.equal(status.response.error.code, -32603)
    assert.match(status.response.error.message, /task watcher is unavailable/)
  } finally {
    server.dispose()
  }
})
