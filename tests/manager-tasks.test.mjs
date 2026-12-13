import assert from 'node:assert/strict'
import test from 'node:test'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BridgeManager } from '../lib/manager.js'
import { SettingsStore } from '../lib/store.js'

const HOUR = 3_600_000
const PREDICATE = { metric: 'load1', op: '<', value: 4 }

/** A real manager over a temporary data directory, with a real settings store. */
async function createHost() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-manager-tasks-'))
  const dataDir = path.join(dir, 'data')
  const cacheDir = path.join(dir, 'cache')
  await fsp.mkdir(dataDir, { recursive: true })
  await fsp.mkdir(cacheDir, { recursive: true })
  const store = new SettingsStore({ dataDir })
  await store.load()
  const alpha = await store.upsertConnection({ name: 'alpha', host: '127.0.0.1', user: 'designer' })
  const beta = await store.upsertConnection({ name: 'beta', host: '127.0.0.2', user: 'designer' })
  const managers = []
  return {
    dir,
    dataDir,
    store,
    alpha,
    beta,
    async start() {
      const manager = new BridgeManager({
        ctx: undefined,
        pluginDir: dir,
        dataDir,
        store,
        setup: {
          venvPython: process.execPath,
          cacheDir,
          instructionsDir: path.join(dir, 'instructions'),
          resultsDir: path.join(dir, 'results'),
          probeVenv: async () => ({ ok: true }),
          ensureInstructions: async () => {},
          status: async () => ({ installed: true }),
          caches: async () => ({ entries: [] }),
        },
        credentials: undefined,
        userQuestions: undefined,
        log: () => {},
        version: 'test',
      })
      managers.push(manager)
      await manager.init()
      return manager
    },
    async dispose() {
      for (const manager of managers) {
        if (!manager.disposed) await manager.dispose()
      }
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

test('the state payload carries the watch queue and stays bounded', async () => {
  const host = await createHost()
  try {
    const manager = await host.start()
    const watcher = manager.requireWatcher()
    for (let index = 0; index < 25; index += 1) {
      await watcher.submit({ connection: 'alpha', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })
      await watcher.submit({ connection: 'beta', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })
    }
    const labelled = await watcher.submit({
      connection: 'alpha',
      kind: 'wait_for_resource',
      pollIntervalMs: HOUR,
      request: { label: 'x'.repeat(5_000), predicate: PREDICATE },
    })

    const state = manager.getState()
    assert.equal(state.tasks.length, 40)
    const perConnection = new Map()
    for (const row of state.tasks) {
      perConnection.set(row.connectionId, (perConnection.get(row.connectionId) ?? 0) + 1)
    }
    assert.deepEqual([...perConnection.entries()].sort(), [[host.alpha.id, 20], [host.beta.id, 20]].sort())

    const row = state.tasks.find((item) => item.id === labelled.task.id)
    assert.ok(row, 'the newest task is in the payload')
    assert.equal(row.kind, 'wait_for_resource')
    assert.equal(row.state, 'watching')
    assert.equal(row.condition, 'load1 < 4')
    assert.equal(row.pollIntervalMs, HOUR)
    assert.equal(row.sampleCount, 0)
    assert.ok(row.label.length <= 200, 'a long label is truncated')
    assert.ok(!('samples' in row), 'the sample ring never reaches the dashboard payload')
    assert.ok(!('request' in row), 'the stored request never reaches the dashboard payload')
    assert.ok(JSON.stringify(state.tasks).length < 40_000)
  } finally {
    await host.dispose()
  }
})

test('the dashboard cancels, cleans and sweeps watch tasks', async () => {
  const host = await createHost()
  try {
    const manager = await host.start()
    const watcher = manager.requireWatcher()
    const first = await watcher.submit({ connection: 'alpha', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })
    const second = await watcher.submit({ connection: 'beta', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })

    const cancelled = await manager.performAction('task.cancel', { connection: 'alpha', task: first.task.id })
    assert.equal(cancelled.ok, true)
    assert.equal(cancelled.connectionId, host.alpha.id)
    assert.equal(cancelled.task.state, 'cancelled')
    assert.equal(manager.getState().tasks.find((item) => item.id === first.task.id).state, 'cancelled')

    const cleaned = await manager.performAction('task.clean', { connection: 'alpha', task: first.task.id })
    assert.equal(cleaned.ok, true)
    assert.equal(cleaned.removed, first.task.id)
    assert.equal(manager.getState().tasks.some((item) => item.id === first.task.id), false)
    assert.deepEqual(await watcher.ledger.list(host.alpha.id), [])

    await host.store.upsertConnection({ id: host.beta.id, name: 'beta', host: '127.0.0.2', user: 'designer', enabled: false })
    const swept = await manager.performAction('task.sweep', {})
    assert.equal(swept.ok, true)
    assert.deepEqual(swept.stale, [{ connectionId: host.beta.id, taskId: second.task.id, reason: 'connection-disabled' }])
    assert.deepEqual(swept.removed, [])
    const staleRow = manager.getState().tasks.find((item) => item.id === second.task.id)
    assert.equal(staleRow.state, 'stale')
    assert.equal(staleRow.staleReason, 'connection-disabled')

    // A sweep scoped to one connection leaves the others alone.
    const scoped = await manager.performAction('task.sweep', { connection: 'alpha' })
    assert.deepEqual(scoped.stale, [])

    await assert.rejects(() => manager.performAction('task.cancel', { connection: 'alpha', task: 'task_missing' }), /unknown task/)
    await assert.rejects(() => manager.performAction('task.nope', {}), /unknown dashboard action/)
  } finally {
    await host.dispose()
  }
})

test('bulk history cleanup is scoped, unbounded by the dashboard and preserves outstanding briefs', async () => {
  const host = await createHost()
  try {
    const manager = await host.start()
    const { ledger } = manager.requireWatcher()
    const connection = host.alpha.id
    const submit = (id = connection) => ledger.submit(id, {
      kind: 'wait_for_resource', pollIntervalMs: HOUR, nextSampleAt: Date.now() + HOUR, request: { predicate: PREDICATE },
    })
    const other = await submit(host.beta.id)
    await ledger.cancel(host.beta.id, other.id)
    const active = await submit()
    const createBrief = async () => {
      const task = await submit()
      const brief = await ledger.createBrief(connection, { taskId: task.id, criterion: 'resource-met', body: 'ready' })
      await ledger.recordDelivery(connection, { briefId: brief.id, channel: 'dsh.followup', target: 'sess_1', outcome: 'ok' })
      return brief
    }
    const delivered = await createBrief()
    const [done] = await ledger.claim(connection)
    await ledger.ack(connection, done)
    const leased = await createBrief()
    const [claim] = await ledger.claim(connection)
    const pending = await createBrief()
    const states = ['cancelled', 'stale', 'error', 'undelivered']
    for (let i = 0; i < 24; i++) {
      const task = await submit()
      await ledger.patch(connection, task.id, { state: states[i % states.length] })
    }
    await assert.rejects(manager.performAction('task.cleanHistory', {}), /connection is required/)
    await assert.rejects(manager.performAction('task.cleanHistory', { connection: 'missing' }), /unknown connection/)
    const result = await manager.performAction('task.cleanHistory', { connection })
    assert.deepEqual(result, { ok: true, connectionId: connection, removed: 25 })
    const doc = await ledger.snapshot(connection)
    assert.deepEqual(doc.tasks.map(task => task.id), [active.id, leased.taskId, pending.taskId])
    assert.deepEqual(doc.briefs.map(brief => brief.state), ['leased', 'pending'])
    assert.deepEqual(doc.deliveries.map(row => row.briefId), [leased.id, pending.id])
    assert.ok(!manager.getState().tasks.some(row => row.id === delivered.taskId))
    assert.equal((await ledger.get(host.beta.id, other.id)).state, 'cancelled')
    assert.equal((await manager.performAction('task.cleanHistory', { connection })).removed, 0)
    assert.ok((await ledger.ack(connection, claim)).ok)
    const orphan = await submit('conn_deleted')
    await ledger.cancel('conn_deleted', orphan.id)
    assert.equal((await manager.performAction('task.cleanHistory', { connection: 'conn_deleted' })).removed, 1)
    assert.deepEqual(await ledger.list('conn_deleted'), [])
  } finally {
    await host.dispose()
  }
})

test('a host restart reloads the persisted ledger into the state payload', async () => {
  const host = await createHost()
  try {
    const manager = await host.start()
    const watcher = manager.requireWatcher()
    const submitted = await watcher.submit({ connection: 'alpha', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })
    await manager.performAction('task.cancel', { connection: 'alpha', task: submitted.task.id })
    await manager.dispose()

    const persisted = JSON.parse(await fsp.readFile(path.join(host.dataDir, 'tasks', `${host.alpha.id}.json`), 'utf8'))
    assert.equal(persisted.tasks.length, 1)
    assert.equal(persisted.tasks[0].state, 'cancelled')

    const restarted = await host.start()
    const rows = restarted.getState().tasks
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, submitted.task.id)
    assert.equal(rows[0].state, 'cancelled')
    assert.equal(rows[0].condition, 'load1 < 4')
  } finally {
    await host.dispose()
  }
})

test('an unloaded host stops the watcher and reports it as unavailable', async () => {
  const host = await createHost()
  try {
    const manager = await host.start()
    await manager.requireWatcher().submit({ connection: 'alpha', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })
    assert.equal(manager.getState().tasks.length, 1)

    await manager.dispose()
    assert.equal(manager.watcher, undefined)
    assert.deepEqual(manager.getState().tasks, [])
    assert.throws(() => manager.requireWatcher(), /the task watcher is unavailable/)
    await assert.rejects(() => manager.performAction('task.sweep', {}), /the task watcher is unavailable/)
  } finally {
    await host.dispose()
  }
})

test('the watcher switch closes the ledger and reopens it on demand', async () => {
  const host = await createHost()
  try {
    const manager = await host.start()
    const submitted = await manager
      .requireWatcher()
      .submit({ connection: 'alpha', kind: 'wait_for_resource', pollIntervalMs: HOUR, request: { predicate: PREDICATE } })
    // A terminal task is the one that cannot start a sample when the ledger reopens.
    await manager.performAction('task.cancel', { connection: 'alpha', task: submitted.task.id })
    assert.equal(manager.getState().settings.taskWatcher, true)

    const off = await manager.performAction('task.watcher', { enabled: false })
    assert.deepEqual(off, { ok: true, enabled: false, available: false })
    assert.equal(manager.watcher, undefined)
    assert.equal(host.store.snapshot().taskWatcher, false)
    assert.deepEqual(manager.getState().tasks, [])
    // The tools must say the switch is off, not that the ledger failed to open.
    assert.throws(() => manager.requireWatcher(), /disabled in the Virtuoso Bridge settings/)
    await assert.rejects(() => manager.performAction('task.sweep', {}), /disabled in the Virtuoso Bridge settings/)

    const on = await manager.performAction('task.watcher', { enabled: true })
    assert.deepEqual(on, { ok: true, enabled: true, available: true })
    assert.equal(host.store.snapshot().taskWatcher, true)
    const rows = manager.getState().tasks
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, submitted.task.id)
    assert.equal(rows[0].state, 'cancelled')
  } finally {
    await host.dispose()
  }
})

test('a host loaded with the switch off starts without a watcher', async () => {
  const host = await createHost()
  try {
    await host.store.update({ taskWatcher: false })
    const manager = await host.start()
    assert.equal(manager.watcher, undefined)
    assert.equal(manager.getState().settings.taskWatcher, false)
    assert.deepEqual(manager.getState().tasks, [])
    assert.throws(() => manager.requireWatcher(), /disabled in the Virtuoso Bridge settings/)
  } finally {
    await host.dispose()
  }
})
