import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { registerTools } from '../lib/tools.js'
import { findTool } from '../lib/mcp/registry.js'
import { submittedSpectre } from '../lib/watch/checker.js'
import { createTaskWatcher } from '../lib/watch/index.js'
import { ALPHA, createWatchHarness, initialize } from './mcp-fixtures.mjs'

const kind = 'wait_for_simulation'
const run = { name: 'TT', log: '/sim/run.log', startFile: '/sim/start', exitFile: '/sim/rc' }
const request = { extractor: 'spectre', runs: [run], workload: 'ota-transient' }
const runtime = 'rt_' + ALPHA.id

test('watch submission distinguishes custom checkers from Spectre metadata', () => {
  for (const checker of [{ path: 'watch.py' }, { filePath: 'watch.py' }, { code: 'print(1)' }]) {
    assert.equal(submittedSpectre(kind, checker), undefined)
    for (const fields of [{ workload: 'x' }, { runs: [run] }, { extractor: 'spectre' }]) {
      assert.throws(() => submittedSpectre(kind, { ...checker, ...fields }), /replaces code\/path.*remove workload.*use label/)
    }
  }
  assert.throws(() => submittedSpectre(kind, { workload: 'x' }), /checker needs inline code.*workload is only valid.*extractor="spectre" and runs/)
  assert.throws(() => submittedSpectre(kind, { runs: [run] }), /runs require extractor="spectre"/)
  for (const metadata of [{}, { workload: 'x' }]) {
    assert.deepEqual(submittedSpectre(kind, { extractor: 'spectre', runs: [{ log: run.log }], ...metadata }),
      { runs: [{ name: 'Run 1', log: run.log }], ...metadata })
  }
})

function output(progress, state = 'running', startedAt = 990000) {
  const phase = state === 'running' ? 'transient' : state
  return JSON.stringify({ state, progress, summary: 'TT ' + phase,
    details: { phase, runs: [{ name: run.name, log: run.log, progress, state, phase, startedAt }] } })
}

async function fixture(t, checker) {
  const h = await createWatchHarness({ checker })
  t.after(() => h.dispose())
  h.manager.runtimes.set(runtime, { id: runtime, state: 'running' })
  return h
}

test('DSH Spectre requires approval for recurring execution and rejects read-only sessions', async t => {
  const h = await fixture(t, () => output(10))
  const asks = []
  let answer = 'rejected'
  let mode = 'workspace-write'
  const services = {
    sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: process.cwd() }) },
    approval: { request: async req => { asks.push(req); return answer } },
  }
  const defs = new Map()
  const ctx = { get: name => services[name], on: () => () => {},
    tools: { register(def) { defs.set(def.name, def); return () => {} } } }
  registerTools({ ctx, manager: h.manager, log: () => {} })
  const def = defs.get('virtuoso_bridge_watch_submit')
  assert.equal(def.parameters.properties.runs.maxItems, 16)
  const mcp = findTool('vbridge_task_submit').inputSchema.properties
  for (const field of ['workload', 'runs', 'extractor']) {
    assert.equal(def.parameters.properties[field].description, mcp[field].description)
  }
  assert.match(mcp.workload.description, /extractor="spectre" and runs.*code\/path.*use label/)
  const exec = { agent: { session: { id: 'owner' }, id: 'root' }, signal: new AbortController().signal }
  const submit = (args = {}) => def.execute({ ...request, kind, connection: 'alpha',
    sandbox_permissions: 'danger-full-access', justification: 'Read transient progress.', ...args }, exec)
  const invalid = await submit({ extractor: undefined, runs: undefined, path: 'watch.py' })
  assert.match(JSON.stringify(invalid), /remove workload.*use label/)
  await submit({ code: 'print(1)' })
  await submit({ justification: '' })
  await submit({ connection: undefined })
  assert.equal(asks.length, 0)
  await submit()
  assert.match(asks[0].reason, /recurring.*Spectre.*alpha/)
  answer = 'allowed-once'
  mode = 'read-only'
  await submit()
  assert.equal(asks.length, 1)
  assert.equal(h.watcher.stateTasks().length, 0)
  mode = 'workspace-write'
  await submit()
  assert.equal(asks.length, 2)
  assert.equal(h.watcher.stateTasks()[0].lastSample.progress, 10)
  mode = 'danger-full-access'
  await submit({ sandbox_permissions: undefined, justification: undefined })
  assert.equal(asks.length, 2)
  assert.equal(h.watcher.stateTasks().length, 2)
})

test('MCP submits a connected checker and exposes bounded scheduled progress without log paths', async t => {
  const calls = []
  const h = await fixture(t, options => {
    calls.push(options)
    return output(calls.length * 10)
  })
  const { session } = await initialize(h.server)
  const invalid = await h.call(session, 'vbridge_task_submit', { kind, path: path.resolve('watch.py'), workload: 'x' })
  assert.match(JSON.stringify(invalid), /remove workload.*use label/)
  assert.equal(h.watcher.stateTasks().length, 0)
  const result = await h.call(session, 'vbridge_task_submit', { kind, extractor: 'spectre', poll_interval_ms: 10000,
    runs: [{ log: run.log, name: run.name, start_file: run.startFile, exit_file: run.exitFile }] })
  const task = result.result.structuredContent.task
  assert.deepEqual(task.request.spectre.runs, [run])
  assert.equal(task.request.connect, true)
  assert.equal(task.request.code, undefined)
  assert.equal(task.samples[0].status.progress, 10)
  for (let index = 0; index < 2; index++) {
    h.clock.at += 10000
    await h.tick()
  }
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.equal(call.connect, true)
    assert.equal(call.runtime, runtime)
    assert.match(call.code, /run_shell_command/)
  }
  const last = (await h.watcher.list({})).tasks[0].lastSample
  assert.equal(last.progress, 30)
  assert.equal(last.etaSeconds, 70)
  assert.equal(last.phase, 'transient')
  assert.equal(last.startedAt, 990000)
  assert.equal(last.endedAt, undefined)
  assert.deepEqual(last.runs, [{ name: 'TT', progress: 30, phase: 'transient', state: 'running', etaSeconds: 70, startedAt: 990000 }])
})

test('invalid or unauthorized Spectre submissions never run or persist', async t => {
  let calls = 0
  const h = await fixture(t, () => { calls++; return output(0) })
  const { session } = await initialize(h.server)
  for (const patch of [
    { code: 'print(1)' }, { path: '/tmp/file' }, { runs: [] }, { runs: [run, run] },
    { runs: [{ log: '/sim/../x' }] }, { runs: [{ ...run, exit_file: '/other' }] },
    { kind: 'wait_for_resource' }, { connect: false }, { extractor: 'unknown' },
    { wake: { adapter: 'codex', thread_id: '019abcde-1234-7890-abcd-123456789abc' } },
  ]) {
    const reply = await h.call(session, 'vbridge_task_submit', { kind, ...request, ...patch })
    assert.ok(reply.error || reply.result?.isError, JSON.stringify(patch))
  }
  h.manager.runtimes.clear()
  const rejected = await h.watcher.submit({ kind, request })
  assert.equal(rejected.ok, false)
  assert.match(rejected.error, /running bridge/)
  assert.equal(calls, 0)
  assert.equal(h.watcher.stateTasks().length, 0)
})

test('legacy finished runs retain their first terminal sample while peers advance', async t => {
  const h = await fixture(t, () => {
    const status = JSON.parse(output(40))
    status.details.runs.push({ name: 'SS', state: 'finished', phase: 'x'.repeat(100), startedAt: 900000 })
    return JSON.stringify(status)
  })
  const first = h.clock.at
  await h.watcher.submit({ kind, request, pollIntervalMs: 10000 })
  h.clock.at += 60000
  await h.tick()
  const [{ lastSample }] = (await h.watcher.list({})).tasks
  assert.equal(lastSample.at, h.clock.at)
  assert.equal(lastSample.endedAt, undefined)
  assert.equal(lastSample.runs[1].phase.length, 80)
  assert.equal(lastSample.runs[1].endedAt, first)
})

test('history uses remote timing or the terminal timestamp, never a late acknowledgment', async t => {
  let complete = false
  const h = await fixture(t, () => complete ? output(100, 'finished') : output(20))
  await h.watcher.submit({ kind, request, pollIntervalMs: 10000 })
  complete = true
  h.clock.at += 60000
  await h.tick()
  const stop = h.clock.at
  h.clock.at += 90000
  const [brief] = await h.watcher.ledger.claim(ALPHA.id)
  await h.watcher.ledger.ack(ALPHA.id, brief)
  const [task] = (await h.watcher.list({})).tasks
  assert.equal(task.state, 'delivered')
  assert.equal(task.lastSample.endedAt, stop)
  assert.equal(task.lastSample.etaSeconds, 0)
  assert.ok(task.updatedAt > stop)
})

test('completed samples survive restart and predict early progress only for matching workloads', async t => {
  const h = await fixture(t, () => output(100, 'finished', 900000))
  for (let i = 0; i < 3; i++) await h.watcher.submit({ kind, request })
  const dataDir = path.dirname(h.watcher.ledger.dir)
  await h.watcher.dispose()
  h.manager.runSampleScript = async () => ({ state: 'succeeded', output: output(5) })
  const restarted = createTaskWatcher({ manager: h.manager, store: h.manager.store, dataDir, now: () => h.clock.at })
  try {
    await restarted.start()
    const predicted = await restarted.submit({ kind, request })
    assert.equal(predicted.status.details.etaSeconds, 90)
    const different = await restarted.submit({ kind, request: { ...request, workload: 'other' } })
    assert.equal(different.status.details.etaSeconds, undefined)
  } finally {
    await restarted.dispose()
  }
})
