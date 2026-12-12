/**
 * Every history entry keeps what it was asked to do and what came back, so the
 * panel can show an input and a result for tools other than scripts.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BridgeManager } from '../lib/manager.js'

function createManager() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'vb-actions-'))
  const manager = new BridgeManager({
    ctx: undefined,
    pluginDir: dataDir,
    dataDir,
    store: { snapshot: () => ({ connections: [] }), connection: () => undefined },
    setup: { venvPython: 'python', cacheDir: path.join(dataDir, 'cache') },
    credentials: undefined,
    userQuestions: undefined,
    log: () => {},
    version: 'test',
  })
  return { manager, dataDir }
}

/** A runtime whose sidecar answers one canned reply. */
function addRuntime(manager, answer) {
  const runtime = {
    id: 'rt_lab',
    state: 'running',
    connectionId: 'conn_lab',
    connection: { id: 'conn_lab', name: 'lab', kind: 'remote', host: 'lab.example', user: 'designer', sshPort: 22, port: 65081, subInstances: [] },
    actionIds: new Set(),
    agentUsage: new Map(),
    sidecar: { closed: false, request: async () => answer, stop: async () => {} },
  }
  manager.runtimes.set(runtime.id, runtime)
  return runtime
}

async function withManager(run) {
  const { manager, dataDir } = createManager()
  try {
    await run(manager)
  } finally {
    await manager.dispose()
    rmSync(dataDir, { recursive: true, force: true })
  }
}

test('an API call keeps its arguments and its answer', async () => {
  await withManager(async (manager) => {
    addRuntime(manager, {
      ok: true,
      value: { name: 'analogLib', path: '/pdk/analogLib' },
      ciw: { warnings: 1, errors: 0, lines: ['*WARNING* the library is read-only'] },
    })
    await manager.callApi({ runtime: 'rt_lab', target: 'client.library', method: 'get', args: ['analogLib'], agentId: 'sess_1' })
    const [action] = [...manager.actions.values()]
    assert.equal(action.kind, 'api.call')
    assert.equal(action.state, 'succeeded')
    assert.match(action.input, /"target": "client\.library"/)
    assert.match(action.input, /"method": "get"/)
    assert.match(action.input, /analogLib/)
    assert.match(action.output, /\/pdk\/analogLib/)
    assert.match(action.output, /CIW: 1 warning/)
    assert.match(action.output, /the library is read-only/)
  })
})

test('an execute_skill call keeps its SKILL source as code', async () => {
  await withManager(async (manager) => {
    addRuntime(manager, { ok: true, value: '/work' })
    await manager.callApi({ runtime: 'rt_lab', target: 'client', method: 'execute_skill', args: ['(getWorkingDir())'], agentId: 'sess_1' })
    const [action] = [...manager.actions.values()]
    assert.equal(action.codePreview, '(getWorkingDir())')
    assert.match(action.output, /\/work/)
  })
})

test('a failed call keeps its error as the detail', async () => {
  await withManager(async (manager) => {
    addRuntime(manager, { ok: true })
    manager.runtimes.get('rt_lab').sidecar.request = async () => {
      throw new Error('the daemon refused the call')
    }
    await assert.rejects(
      manager.callApi({ runtime: 'rt_lab', target: 'client', method: 'ping', agentId: 'sess_1' }),
      /the daemon refused the call/,
    )
    const [action] = [...manager.actions.values()]
    assert.equal(action.state, 'failed')
    assert.match(action.detail, /the daemon refused the call/)
    assert.match(action.input, /"method": "ping"/)
  })
})

test('the agent label points at the action it names', async () => {
  await withManager(async (manager) => {
    addRuntime(manager, { ok: true })
    await manager.callApi({ runtime: 'rt_lab', target: 'client.schematic', method: 'read', args: ['top'], agentId: 'sess_1' })
    const [action] = [...manager.actions.values()]
    const [label] = manager.agentUsage.get('sess_1').labels
    assert.equal(label.label, 'client.schematic.read')
    assert.equal(label.actionId, action.id)
  })
})

test('a long answer is cut to the history budget', async () => {
  await withManager(async (manager) => {
    addRuntime(manager, { ok: true, value: 'x'.repeat(50_000) })
    await manager.callApi({ runtime: 'rt_lab', target: 'client', method: 'ping', agentId: 'sess_1' })
    const [action] = [...manager.actions.values()]
    assert.ok(action.output.length < 5_000, `output is ${action.output.length} chars`)
    assert.match(action.output, /more chars/)
  })
})
