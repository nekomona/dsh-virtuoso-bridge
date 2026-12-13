import test from 'node:test'
import assert from 'node:assert/strict'
import { createFakeServer, createWatchHarness, initialize } from './mcp-fixtures.mjs'
import { findTool } from '../lib/mcp/registry.js'

async function client(server, options) {
  const { session } = await initialize(server, undefined, options)
  const request = async (method, params) => (await server.dispatch({ jsonrpc: '2.0', id: 1, method, params }, session, 'test-key', {})).response
  const list = async () => (await request('tools/list', {})).result.tools
  const call = (name, args = {}, extra = {}) => request('tools/call', { name, arguments: args, ...extra })
  const invoke = (operation, args = {}) => call('vbridge_call', { operation, arguments: args })
  return { session, list, call, invoke }
}

test('exposure is pinned per session, full on unknown settings', async t => {
  const { server } = createFakeServer()
  t.after(() => server.dispose())
  await server.manager.store.update({ mcp: { exposure: undefined } })
  assert.equal((await client(server)).session.exposure, 'hybrid')
  await server.admin('mcp.configure', { exposure: 'full' })
  const full = await client(server)
  assert.equal(full.session.exposure, 'full')
  const settings = await server.admin('mcp.configure', { exposure: 'hybrid' })
  assert.equal(settings.exposure, 'hybrid')
  const hybrid = await client(server)
  assert.equal((await server.admin('mcp.configure', { exposure: 'typo' })).exposure, 'full')
  assert.ok((await full.list()).some(tool => tool.name === 'vbridge_start'))
  assert.ok((await full.invoke('vbridge_start')).error)
  const names = (await hybrid.list()).map(tool => tool.name)
  for (const name of ['vbridge_status', 'vbridge_script_run', 'vbridge_api_call', 'vbridge_describe', 'vbridge_call']) assert.ok(names.includes(name))
  assert.ok(!names.includes('vbridge_start'))
  assert.ok((await hybrid.call('vbridge_start')).error)
  const status = await hybrid.call('vbridge_status')
  assert.equal(status.result.structuredContent.access.gated, undefined)
  assert.match(status.result.structuredContent.access.note, /vbridge_describe/)
})

test('one cached catalog supports discovery, validation, execution, rate limits and live gate changes', async t => {
  const { server, manager } = createFakeServer()
  t.after(() => server.dispose())
  await server.admin('mcp.configure', { exposure: 'hybrid' })
  const c = await client(server)
  const direct = await c.list()
  const { operations } = (await c.call('vbridge_describe')).result.structuredContent
  assert.ok(operations.includes('vbridge_start'))
  assert.ok(!operations.some(name => direct.some(tool => tool.name === name)))
  assert.ok(!operations.includes('vbridge_task_submit'))
  const detail = await c.call('vbridge_describe', { operation: 'vbridge_start' })
  assert.deepEqual(detail.result.structuredContent.inputSchema, findTool('vbridge_start').inputSchema)
  assert.ok((await c.invoke('vbridge_start', { unexpected: true })).error)
  for (const name of ['vbridge_call', 'vbridge_status', 'vbridge_task_submit', 'unknown']) assert.ok((await c.invoke(name)).error)
  assert.equal(manager.calls.startRuntime, 0)
  assert.equal((await c.invoke('vbridge_start')).result.isError, false)
  assert.equal(manager.calls.startRuntime, 1)
  assert.ok(server.rate.has('test-key:vbridge_start'))
  await server.admin('mcp.configure', { scope: 'readOnly', parityTools: false })
  assert.equal((await c.invoke('vbridge_start')).error.data.kind, 'scope')
  assert.ok((await c.call('vbridge_describe', { operation: 'vbridge_start' })).error)
  assert.ok((await c.invoke('vbridge_list_cells')).error)
  await server.admin('mcp.configure', { profile: 'readonly' })
  assert.equal((await c.invoke('vbridge_start')).error.data.kind, 'profile')
  assert.equal(manager.calls.startRuntime, 1)
})

test('handles retain augmented submit; wait/pull retain direct delivery and deferred submit', async t => {
  const h = await createWatchHarness()
  t.after(() => h.dispose())
  await h.server.admin('mcp.configure', { exposure: 'hybrid', profile: 'core', scope: 'standard' })
  const handles = await client(h.server, { capabilities: { tasks: { requests: { tools: { call: {} } } } } })
  const submit = (await handles.list()).find(tool => tool.name === 'vbridge_task_submit')
  assert.equal(submit.execution.taskSupport, 'required')
  const args = { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 4 } }
  assert.ok((await handles.invoke(submit.name, args)).error)
  assert.ok((await handles.call(submit.name, args)).error)
  assert.ok((await handles.call(submit.name, args, { task: {} })).result.task.taskId)
  for (const mode of ['wait', 'pull']) {
    await h.server.admin('mcp.configure', { delivery: mode })
    const c = await client(h.server)
    const tools = await c.list()
    const names = tools.map(tool => tool.name)
    assert.equal(names.includes('vbridge_task_wait'), mode === 'wait')
    assert.equal(names.includes('vbridge_task_briefs'), mode === 'pull')
    assert.ok(!names.includes(submit.name))
    assert.equal((await c.invoke(submit.name, args)).result.isError, false)
    const size = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length
    assert.ok(size < 5600, `${mode} catalog: ${size}`)
  }
})

test('direct plus deferred operations match the full catalog across scopes and delivery modes', async t => {
  const h = await createWatchHarness()
  t.after(() => h.dispose())
  for (const profile of ['readonly', 'core', 'extended']) {
    for (const scope of ['readOnly', 'standard', 'admin']) {
      for (const delivery of ['wait', 'pull', 'handles']) {
        await h.server.admin('mcp.configure', { profile, scope, delivery, exposure: 'full' })
        const full = await (await client(h.server)).list()
        await h.server.admin('mcp.configure', { exposure: 'hybrid' })
        const hybrid = await client(h.server)
        const names = (await hybrid.list()).map(tool => tool.name).filter(name => !['vbridge_call', 'vbridge_describe'].includes(name))
        const { operations } = (await hybrid.call('vbridge_describe')).result.structuredContent
        assert.deepEqual([...names, ...operations].sort(), full.map(tool => tool.name).sort(), `${profile}/${scope}/${delivery}`)
      }
    }
  }
})

test('nested validation rejects inherited object keys outside the schema', async t => {
  const { server, manager } = createFakeServer()
  t.after(() => server.dispose())
  await server.admin('mcp.configure', { exposure: 'hybrid' })
  const c = await client(server)
  assert.ok((await c.invoke('vbridge_start', { constructor: 'unexpected' })).error)
  assert.equal(manager.calls.startRuntime, 0)
})
