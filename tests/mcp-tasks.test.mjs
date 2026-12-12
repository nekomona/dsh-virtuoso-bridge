import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeServer, createRequest, createWatchHarness, FINISHED, initialize, responseRecorder, until } from './mcp-fixtures.mjs'

const TASK_TOOLS = [
  'vb_task_submit',
  'vb_task_list',
  'vb_task_status',
  'vb_task_cancel',
  'vb_task_briefs',
  'vb_task_wait',
  'vb_task_ack',
  'vb_task_sweep',
  'vb_task_notify',
]

const createHarness = createWatchHarness

test('the nine watch tools follow the profile and scope filters', async () => {
  const h = await createHarness()
  try {
    const init = await initialize(h.server)
    const listed = (await h.request(init.session, 2, 'tools/list', {})).result.tools.map((tool) => tool.name)
    for (const name of TASK_TOOLS) assert.ok(listed.includes(name), name)

    await h.manager.store.update({ mcp: { profile: 'readonly' } })
    const readonly = (await h.request(init.session, 3, 'tools/list', {})).result.tools.map((tool) => tool.name)
    for (const name of TASK_TOOLS) assert.ok(!readonly.includes(name), name)

    await h.manager.store.update({ mcp: { profile: 'core', scope: 'readOnly' } })
    const core = (await h.request(init.session, 4, 'tools/list', {})).result.tools.map((tool) => tool.name)
    assert.ok(core.includes('vb_task_briefs'))
    assert.ok(core.includes('vb_task_wait'))
    assert.ok(!core.includes('vb_task_submit'))
    assert.ok(!core.includes('vb_task_cancel'))
    assert.ok(!core.includes('vb_task_sweep'))
    assert.ok(!core.includes('vb_task_notify'))

    const submit = await h.call(init.session, 'vb_task_submit', { kind: 'wait_for_resource' })
    assert.equal(submit.error.code, -32602)
    assert.match(submit.error.message, /standard scope/)
    const sweep = await h.call(init.session, 'vb_task_sweep', {})
    assert.match(sweep.error.message, /admin scope/)
    const notify = await h.call(init.session, 'vb_task_notify', { action: 'show' })
    assert.match(notify.error.message, /admin scope/)
  } finally {
    await h.dispose()
  }
})

test('a brief is claimed once and only its own lease acks it', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const init = await initialize(h.server)
    const submitted = await h.call(init.session, 'vb_task_submit', {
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

    const relative = await h.call(init.session, 'vb_task_submit', { kind: 'wait_for_simulation', path: 'checker.py' })
    assert.equal(relative.result.isError, true)
    assert.match(relative.result.content[0].text, /must be absolute/)

    const claimed = await h.call(init.session, 'vb_task_briefs', {})
    const briefs = claimed.result.structuredContent.briefs
    assert.equal(briefs.length, 1)
    assert.ok(briefs[0].leaseId)
    const again = await h.call(init.session, 'vb_task_briefs', {})
    assert.deepEqual(again.result.structuredContent.briefs, [])

    const wrong = await h.call(init.session, 'vb_task_ack', { brief: briefs[0].briefId, lease: 'lease_nope' })
    assert.equal(wrong.result.isError, true)
    assert.match(wrong.result.content[0].text, /lease mismatch/)

    const acked = await h.call(init.session, 'vb_task_ack', { brief: briefs[0].briefId, lease: briefs[0].leaseId })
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
    const submitted = await h.call(init.session, 'vb_task_submit', {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 4 },
      required_consecutive: 1,
    })
    const taskId = submitted.result.structuredContent.task.id

    const waiting = h.call(init.session, 'vb_task_wait', { wait_ms: 60000 }, 2)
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
    const submitted = await h.call(init.session, 'vb_task_submit', {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 0.1 },
    })
    const taskId = submitted.result.structuredContent.task.id

    const waiting = h.call(init.session, 'vb_task_wait', { wait_ms: 5000 }, 2)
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
    const rotated = await h.server.admin('mcp.token.rotate', {})
    const init = await initialize(h.server)
    const request = createRequest(
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'vb_task_wait', arguments: { wait_ms: 60000 } } },
      { headers: { authorization: 'Bearer ' + rotated.token, 'mcp-session-id': init.session.id } },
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

test('at most four long-polls are held for one token', async () => {
  const h = await createHarness()
  const held = []
  try {
    const init = await initialize(h.server)
    for (let index = 0; index < 4; index += 1) {
      held.push(h.call(init.session, 'vb_task_wait', { wait_ms: 60000 }, index + 1))
    }
    await until(() => h.watcher.waiters.size === 4, 'four long-polls to arm')

    const refused = await h.call(init.session, 'vb_task_wait', { wait_ms: 60000 }, 9)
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
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const first = await initialize(h.server)
    const submitted = await h.call(first.session, 'vb_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
    const taskId = submitted.result.structuredContent.task.id
    h.server.closeSession(first.session.id)
    assert.equal(h.server.listSessions().length, 0)

    const second = await initialize(h.server, { name: 'other-client', version: '2.0' })
    const claimed = await h.call(second.session, 'vb_task_briefs', {})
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
    assert.match(quiet.response.result.instructions, /vb_task_wait/)
    assert.match(quiet.response.result.instructions, /never authorizes cancelling/)

    await h.call(quiet.session, 'vb_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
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
    const submitted = await h.call(init.session, 'vb_task_submit', { kind: 'wait_for_simulation', code: 'print(1)' })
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
    assert.match(text, /vb_task_submit/)
    assert.match(text, /vb_task_wait/)
    assert.match(text, /never authorizes cancelling/)
  } finally {
    await h.dispose()
  }
})

test('every watch tool reports an unavailable watcher instead of failing the call', async () => {
  const { server } = createFakeServer()
  try {
    const init = await initialize(server)
    const args = {
      vb_task_submit: { kind: 'wait_for_resource' },
      vb_task_list: {},
      vb_task_status: { task: 'task_1' },
      vb_task_cancel: { task: 'task_1' },
      vb_task_briefs: {},
      vb_task_wait: { wait_ms: 0 },
      vb_task_ack: { brief: 'brief_1', lease: 'lease_1' },
      vb_task_sweep: {},
      vb_task_notify: { action: 'show' },
    }
    for (const name of TASK_TOOLS) {
      const response = await server.dispatch(
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args[name] } },
        init.session,
        'test-key',
        {},
      )
      assert.equal(response.response.result.isError, true, name)
      assert.match(response.response.result.content[0].text, /the task watcher is unavailable/, name)
    }
  } finally {
    server.dispose()
  }
})

test('a task-augmented submit returns a handle that follows the watch', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const init = await initialize(h.server)
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vb_task_submit',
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

    const acked = await h.call(init.session, 'vb_task_ack', {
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
    const init = await initialize(h.server)
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vb_task_submit',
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
    const init = await initialize(h.server)
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vb_task_submit',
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
    const init = await initialize(h.server)
    const created = await h.request(init.session, 2, 'tools/call', {
      name: 'vb_task_submit',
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
    const init = await initialize(h.server)
    assert.deepEqual(init.response.result.capabilities.tasks, { list: {}, cancel: {}, requests: { tools: { call: {} } } })

    const listed = (await h.request(init.session, 2, 'tools/list', {})).result.tools
    assert.deepEqual(listed.find((tool) => tool.name === 'vb_task_submit').execution, { taskSupport: 'optional' })
    assert.equal(listed.find((tool) => tool.name === 'vb_task_wait').execution, undefined)

    const refused = await h.request(init.session, 3, 'tools/call', { name: 'vb_task_wait', arguments: { wait_ms: 0 }, task: {} })
    assert.equal(refused.error.code, -32602)
    assert.match(refused.error.message, /task-augmented/)

    const created = await h.request(init.session, 4, 'tools/call', {
      name: 'vb_task_submit',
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
    const init = await initialize(server)
    assert.equal(init.response.result.capabilities.tasks, undefined)
    const listed = (await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.session, 'k', {})).response.result.tools
    assert.equal(listed.find((tool) => tool.name === 'vb_task_submit').execution, undefined)

    const augmented = await server.dispatch(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'vb_task_submit', arguments: { kind: 'wait_for_resource' }, task: {} } },
      init.session,
      'k',
      {},
    )
    assert.equal(augmented.response.error.code, -32603)
    assert.match(augmented.response.error.message, /task watcher is unavailable/)

    const status = await server.dispatch({ jsonrpc: '2.0', id: 4, method: 'tasks/get', params: { taskId: 'task_x' } }, init.session, 'k', {})
    assert.equal(status.response.error.code, -32603)
  } finally {
    server.dispose()
  }
})
