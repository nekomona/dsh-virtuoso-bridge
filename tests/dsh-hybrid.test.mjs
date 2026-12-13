import assert from 'node:assert/strict'
import test from 'node:test'
import { registerTools } from '../lib/tools.js'

const exec = { agent: { id: 'agent', session: { id: 'session' } }, callId: 'call' }

function harness(exposure, services = {}) {
  const tools = {}
  const hooks = {}
  const manager = { setup: {}, watcher: {} }
  const ctx = {
    tools: {
      register(tool) {
        const id = tool.name.replace(/^virtuoso_bridge_/, '')
        assert.ok(!Object.hasOwn(tools, id))
        tools[id] = tool
        return () => delete tools[id]
      },
    },
    get: name => services[name],
    on(name, listener) {
      hooks[name] = listener
      return () => delete hooks[name]
    },
  }
  const { dispose } = registerTools({ ctx, manager, exposure })
  return { tools, hooks, manager, dispose }
}

function size(tools) {
  return JSON.stringify(Object.values(tools).map(({ name, description, parameters: inputSchema }) => ({ name, description, inputSchema }))).length
}

test('DSH hybrid is default, bounded and preserves direct tool constraints and lifecycle', () => {
  const full = harness('full').tools
  const { tools, dispose, hooks } = harness()
  assert.equal(Object.keys(full).length, 12)
  assert.ok(size(tools) < 7000 && size(tools) < size(full) / 2)
  const direct = ['runtime', 'api', 'script', 'setup', 'watch_submit']
  assert.deepEqual(Object.keys(tools).sort(), [...direct, 'watch_manage', 'watch_admin'].sort())
  for (const key of direct) {
    const expected = structuredClone(full[key].parameters)
    const actual = structuredClone(tools[key].parameters)
    for (const schema of [expected, actual]) {
      for (const property of Object.values(schema.properties)) delete property.description
    }
    assert.deepEqual(actual, expected)
    assert.equal(tools[key].timeoutMs, full[key].timeoutMs)
    assert.equal(tools[key].output, full[key].output)
  }
  dispose()
  assert.deepEqual(tools, {})
  assert.deepEqual(hooks, {})
})

test('hybrid keeps connection approval, sandbox policy and confined script job ownership', async () => {
  let job
  const { tools, hooks } = harness('hybrid', {
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
    jobs: { start(options) { job = options; return 'confined' } },
  })
  const gate = await hooks['tools/pre-execute']({ ...exec, name: tools.runtime.name,
    arguments: { action: 'save_connection', connectionConfig: { name: 'test', host: 'example.org', user: 'test' } } })
  assert.equal(gate.kind, 'ask')
  assert.match(await tools.script.execute({ action: 'run', description: 'Check', code: 'result = 1' }, exec), /DSH job: confined/)
  assert.equal(job.owner, 'agent')
  assert.equal(job.toolCall.callId, 'call')
  const denied = await tools.watch_submit.execute({ kind: 'wait_for_simulation', code: 'result = 1' }, exec)
  assert.equal(denied.ok, false)
  assert.match(tools.watch_submit.output.render({}, denied)[0].text, /Full access/)
})

test('watch groups preserve routing, origin, output, timeout and concurrency for each action', async () => {
  const { manager, tools } = harness('hybrid')
  const full = harness('full').tools
  for (const [action, method, input, expected, safe] of [
    ['list', 'list', { limit: 5 }, { connection: undefined, state: undefined, limit: 5 }, true],
    ['status', 'status', { task: 't' }, { connection: undefined, task: 't' }, true],
    ['cancel', 'cancel', { task: 't' }, { connection: undefined, task: 't' }, false],
    ['briefs', 'claim', {}, { connection: undefined, task: undefined, leaseMs: undefined, owner: 'session' }, false],
    ['ack', 'ack', { brief: 'b', lease: 'l' }, { connection: undefined, briefId: 'b', leaseId: 'l' }, false],
    ['sweep', 'sweep', {}, {}, false],
    ['notify_show', 'notifierStatus', {}, undefined, true],
    ['notify_run', 'flushNotifier', { connection: 'c' }, { connection: 'c' }, false],
  ]) {
    const original = full['watch_' + action.split('_')[0]]
    const tool = original.timeoutMs === 60000 ? tools.watch_manage : tools.watch_admin
    const args = { action, ...input }
    assert.equal(tool.isConcurrencySafe(args), safe)
    assert.equal(tool.timeoutMs, original.timeoutMs)
    assert.equal(tool.output, original.output)
    let forwarded
    manager.watcher = { [method](value) { forwarded = value; return { ok: true } } }
    assert.equal((await tool.execute(args, exec)).ok, true)
    assert.deepEqual(forwarded, expected)
  }
})

test('fully populated watch calls project sibling fields before validation and dispatch exactly once', async () => {
  const { tools, manager } = harness()
  const calls = []
  manager.watcher = new Proxy({}, { get: (_, method) => input => { calls.push([method, input]); return { ok: true } } })
  const all = { connection: 'example-connection', state: 'watching', limit: 1, task: 'task_test', leaseMs: 60000, brief: '', lease: '' }
  const target = { connection: all.connection, task: all.task }
  const tool = tools.watch_manage
  assert.equal(tool.parameters.properties.limit.minimum, undefined)
  assert.equal(tool.parameters.properties.leaseMs.minimum, undefined)
  for (const [action, override, method, expected, safe] of [
    ['cancel', {}, 'cancel', target, false],
    ['cancel', { state: 'cancelled' }, 'cancel', target, false],
    ['status', { limit: 0, leaseMs: 0 }, 'status', target, true],
    ['list', {}, 'list', { connection: 'example-connection', state: 'watching', limit: 1 }, true],
    ['briefs', {}, 'claim', { ...target, owner: 'session', leaseMs: 60000 }, false],
    ['ack', { brief: 'b', lease: 'l' }, 'ack', { connection: 'example-connection', briefId: 'b', leaseId: 'l' }, false],
  ]) {
    const input = Object.freeze({ ...all, ...override, action })
    assert.equal(tool.isConcurrencySafe(input), safe)
    assert.equal((await tool.execute(input, exec)).ok, true)
    assert.deepEqual(calls.splice(0), [[method, expected]])
  }
  await tools.watch_admin.execute({ action: 'notify_show', connection: '' }, exec)
  assert.deepEqual(calls, [['notifierStatus', undefined]])
})

test('grouped watch operations reject invalid arguments before touching a ledger', async () => {
  const { manager, tools } = harness('hybrid')
  let touched = false
  manager.watcher = new Proxy({}, { get() { touched = true } })
  for (const args of [
    { action: 'cancel' }, { action: 'status', task: 123 }, { action: 'ack', brief: 'b' },
    { action: 'list', state: 'invalid' }, { action: 'list', limit: 1.5 }, { action: 'list', typo: 'x' },
    { action: 'list', limit: 0 }, { action: 'list', limit: 51 }, { action: 'briefs', leaseMs: 999 },
    { action: 'briefs', leaseMs: 3600001 }, { action: 'cancel', task: '  ' }, { action: 'status', task: '' },
    { action: 'ack', brief: '', lease: 'l' }, { action: 'ack', brief: 'b', lease: ' ' },
    { action: 'cancel', task: 't', connection: '' }, { action: 'briefs', task: ' ' },
    { action: 'cancel', task: 't', code: 'x' }, { action: 'list', constructor: 'x' },
    { action: 'constructor' }, { action: 'notify_run' }, { action: 'submit', code: 'x' },
  ]) {
    assert.equal(tools.watch_manage.isConcurrencySafe(args), false)
    await assert.rejects(tools.watch_manage.execute(args, exec), /requires|Unknown|Invalid|Expected/)
  }
  await assert.rejects(tools.watch_admin.execute({ action: 'sweep', task: 't' }, exec), /Unknown admin field/)
  await assert.rejects(tools.watch_admin.execute({ action: 'sweep', connection: '' }, exec), /Invalid connection/)
  await assert.rejects(tools.watch_admin.execute({ action: 'notify_run', connection: ' ' }, exec), /Invalid connection/)
  assert.equal(touched, false)
})
