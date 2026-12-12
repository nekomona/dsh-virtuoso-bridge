import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BridgeManager } from '../lib/manager.js'
import { classifyStale, overdueAfterMs, staleReasonFor } from '../lib/watch/stale.js'
import { createLedgerHarness } from './watch-fixtures.mjs'

const watching = (overrides = {}) => ({
  id: 'task_a',
  kind: 'wait_for_resource',
  state: 'watching',
  pollIntervalMs: 60_000,
  nextSampleAt: 1_000_000,
  ...overrides,
})

const context = (overrides = {}) => ({
  now: 1_000_000,
  connection: { id: 'conn_a', enabled: true },
  runtimeMissingIntervals: 0,
  checkerAvailable: true,
  ...overrides,
})

test('a healthy watching task has no stale reason', () => {
  assert.equal(staleReasonFor(watching(), context()), '')
})

test('each stale reason is classified from the observed facts', () => {
  assert.equal(staleReasonFor(watching(), context({ connection: undefined })), 'connection-missing')
  assert.equal(
    staleReasonFor(watching(), context({ connection: { id: 'conn_a', enabled: false } })),
    'connection-disabled',
  )
  assert.equal(staleReasonFor(watching(), context({ runtimeMissingIntervals: 3 })), 'runtime-gone')
  assert.equal(staleReasonFor(watching(), context({ runtimeMissingIntervals: 2 })), '')
  assert.equal(
    staleReasonFor(watching({ kind: 'wait_for_simulation' }), context({ checkerAvailable: false })),
    'checker-missing',
  )
  assert.equal(staleReasonFor(watching(), context({ checkerAvailable: false })), '')
  const limit = overdueAfterMs(watching())
  assert.equal(staleReasonFor(watching({ nextSampleAt: 1_000_000 - limit - 1 }), context()), 'overdue')
  assert.equal(staleReasonFor(watching({ nextSampleAt: 1_000_000 - limit }), context()), '')
})

test('only a watching task can go stale', () => {
  for (const state of ['satisfied', 'delivered', 'undelivered', 'error', 'stale', 'cancelled']) {
    assert.equal(staleReasonFor(watching({ state }), context({ connection: undefined })), '')
  }
})

test('a short interval still waits fifteen minutes before it counts as overdue', () => {
  assert.equal(overdueAfterMs({ pollIntervalMs: 10_000 }), 15 * 60_000)
  assert.equal(overdueAfterMs({ pollIntervalMs: 600_000 }), 1_800_000)
  assert.equal(overdueAfterMs({}), 15 * 60_000)
})

test('classifyStale keeps ledger order and skips healthy tasks', () => {
  const tasks = [
    watching({ id: 'task_a' }),
    watching({ id: 'task_b', state: 'cancelled' }),
    watching({ id: 'task_c' }),
  ]
  assert.deepEqual(classifyStale(tasks, context({ connection: undefined })), [
    { taskId: 'task_a', reason: 'connection-missing' },
    { taskId: 'task_c', reason: 'connection-missing' },
  ])
  assert.deepEqual(classifyStale(undefined, context()), [])
})

test('a stale task stops sampling and keeps its briefs and last sample', async () => {
  const h = await createLedgerHarness()
  try {
    const task = await h.ledger.submit('conn_a', { kind: 'wait_for_resource', request: {}, pollIntervalMs: 30_000 })
    await h.ledger.appendSample('conn_a', task.id, { ok: true, status: { state: 'running', summary: 'load 0.4' } })
    const brief = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    const stale = await h.ledger.patch('conn_a', task.id, { state: 'stale', staleReason: 'runtime-gone', nextSampleAt: 0 })
    assert.equal(stale.state, 'stale')
    assert.equal(stale.staleReason, 'runtime-gone')
    assert.equal(stale.samples.length, 1)
    await assert.rejects(() => h.ledger.appendSample('conn_a', task.id, { ok: true }), /no longer samples/)
    const briefs = await h.ledger.briefs('conn_a')
    assert.deepEqual(briefs.map((item) => item.id), [brief.id])
    assert.equal(briefs[0].state, 'pending')
    assert.equal((await h.ledger.claim('conn_a', { owner: 'session_1' })).length, 1)
  } finally {
    await h.dispose()
  }
})

test('the sweep keeps a stale task whose brief is waiting and drops one that is not', async () => {
  const h = await createLedgerHarness()
  try {
    await h.writeFile({
      version: 1,
      connectionId: 'conn_a',
      tasks: [
        { id: 'task_keep', kind: 'wait_for_resource', state: 'stale', updatedAt: 1, staleReason: 'overdue' },
        { id: 'task_drop', kind: 'wait_for_resource', state: 'stale', updatedAt: 1, staleReason: 'overdue' },
        { id: 'task_live', kind: 'wait_for_resource', state: 'watching', updatedAt: 1 },
      ],
      briefs: [{ id: 'brief_keep', taskId: 'task_keep', criterion: 'resource-met', state: 'pending' }],
      deliveries: [],
    })
    const result = await h.ledger.sweep('conn_a', { retentionMs: 1_000 })
    assert.deepEqual(result.removed, ['task_drop'])
    const doc = await h.ledger.snapshot('conn_a')
    assert.deepEqual(doc.tasks.map((task) => task.id), ['task_keep', 'task_live'])
    assert.deepEqual(doc.briefs.map((brief) => brief.id), ['brief_keep'])
    assert.deepEqual(await h.ledger.remove('conn_a', 'task_keep'), { removed: 'task_keep' })
    assert.equal((await h.ledger.briefs('conn_a')).length, 0)
  } finally {
    await h.dispose()
  }
})

test('a script that was running when the host stopped is interrupted, not failed', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-jobs-'))
  try {
    const cacheDir = path.join(dir, 'cache')
    const statuses = {
      job_running: 'running',
      job_ok: 'succeeded',
      job_timeout: 'timeout',
      job_failed: 'failed',
    }
    for (const [id, state] of Object.entries(statuses)) {
      const jobDir = path.join(cacheDir, 'jobs', id)
      await fsp.mkdir(jobDir, { recursive: true })
      await fsp.writeFile(path.join(jobDir, 'status.json'), JSON.stringify({ state, startedAt: 1, updatedAt: 2 }), 'utf8')
      await fsp.writeFile(path.join(jobDir, 'script.py'), 'print(1)', 'utf8')
    }
    await fsp.mkdir(path.join(dir, 'data', 'logs'), { recursive: true })
    const manager = new BridgeManager({
      ctx: undefined,
      pluginDir: dir,
      dataDir: path.join(dir, 'data'),
      store: { snapshot: () => ({ connections: [] }), connection: () => undefined },
      setup: { venvPython: 'unused-by-this-test', cacheDir },
      credentials: undefined,
      userQuestions: undefined,
      log: () => {},
      version: 'test',
    })
    try {
      await manager.loadJobs()
      assert.equal(manager.getScript('job_running').state, 'interrupted')
      assert.equal(manager.getScript('job_running').pid, undefined)
      assert.equal(manager.getScript('job_ok').state, 'succeeded')
      assert.equal(manager.getScript('job_timeout').state, 'timeout')
      assert.equal(manager.getScript('job_failed').state, 'failed')
      assert.ok(manager.listScripts().every((job) => job.state !== 'running'))
    } finally {
      await manager.dispose()
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
