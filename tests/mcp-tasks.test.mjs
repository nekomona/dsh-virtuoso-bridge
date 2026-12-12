import assert from 'node:assert/strict'
import test from 'node:test'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createFakeManager, createFakeServer, createRequest, initialize, responseRecorder } from './mcp-fixtures.mjs'
import { createTaskWatcher } from '../lib/watch/index.js'
import { createTimerSink } from './watch-fixtures.mjs'

const TASK_TOOLS = [
  'vb_task_submit',
  'vb_task_list',
  'vb_task_status',
  'vb_task_cancel',
  'vb_task_briefs',
  'vb_task_wait',
  'vb_task_ack',
  'vb_task_sweep',
]

const ALPHA = { id: 'conn_a', name: 'alpha', enabled: true, subInstances: [] }
const RUNNING = '{"state":"running","summary":"3 of 8 corners"}\n'
const FINISHED = '{"state":"finished","summary":"all 8 corners converged"}\n'

/**
 * A real watcher (real ledger, real scheduler) under a fake bridge manager, so
 * the MCP surface is exercised against the same claim, lease and brief rules
 * the DSH tools use. Clocks and timers are injected; a test drives ticks.
 */
async function createHarness({ connections = [ALPHA], probe, checker } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-mcp-tasks-'))
  const clock = { at: 1_000_000 }
  const sink = createTimerSink()
  const manager = createFakeManager()
  const base = manager.store
  const store = {
    snapshot: () => Object.assign(base.snapshot(), { connections: connections.map((item) => ({ ...item })) }),
    update: (patch) => base.update(patch),
    connection(ref) {
      if (!ref) return undefined
      const wanted = String(ref)
      return connections.find((item) => item.id === wanted) ?? connections.find((item) => item.name === wanted)
    },
  }
  manager.store = store
  manager.runtimes = new Map()
  manager.connectionRef = (ref) => {
    if (ref) return String(ref)
    if (connections.length === 1) return connections[0].id
    throw new Error('connection is required')
  }
  manager.probeResources = async (connectionId, options) =>
    (probe ? probe(connectionId, options) : { ok: true, metrics: { load1: 0.2 } })
  manager.runSampleScript = async (options) => ({ state: 'succeeded', output: checker ? checker(options) : RUNNING })
  manager.watcher = createTaskWatcher({
    manager,
    store,
    dataDir: dir,
    log: () => {},
    now: () => clock.at,
    setTimer: sink.setTimer,
    clearTimer: sink.clearTimer,
  })
  await manager.watcher.start()
  const { server } = createFakeServer(manager)

  return {
    clock,
    manager,
    server,
    watcher: manager.watcher,
    call(session, name, args, id = 1, signal) {
      return server
        .dispatch({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } }, session, 'test-key', {}, signal)
        .then((outcome) => outcome.response)
    },
    request(session, id, method, params) {
      return server.dispatch({ jsonrpc: '2.0', id, method, params }, session, 'test-key', {}).then((outcome) => outcome.response)
    },
    async tick() {
      await manager.watcher.scheduler.tick()
    },
    async runTimers() {
      await sink.run()
    },
    async dispose() {
      server.dispose()
      await manager.watcher.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

/** Yields to the event loop until a condition holds; never sleeps for a fixed time. */
async function until(predicate, label) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('timed out waiting for ' + label)
}

test('the eight watch tools follow the profile and scope filters', async () => {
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

    const submit = await h.call(init.session, 'vb_task_submit', { kind: 'wait_for_resource' })
    assert.equal(submit.error.code, -32602)
    assert.match(submit.error.message, /standard scope/)
    const sweep = await h.call(init.session, 'vb_task_sweep', {})
    assert.match(sweep.error.message, /admin scope/)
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
