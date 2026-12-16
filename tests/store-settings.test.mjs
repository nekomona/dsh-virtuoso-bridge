import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { SettingsStore, defaultSettings } from '../lib/store.js'

async function withStore(seed, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-store-'))
  try {
    if (seed !== undefined) {
      await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(seed), 'utf8')
    }
    const store = new SettingsStore({ dataDir: dir })
    await store.load()
    await run(store, dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

test('script worker defaults stay in the documented shape', () => {
  const defaults = defaultSettings()
  assert.equal(defaults.scriptWorker, true)
  assert.equal(defaults.scriptWorkerIdleMs, 600000)
  assert.equal(defaults.scriptWorkerMax, 4)
  // Below this idle threshold a full budget falls back to a process per script
  // instead of evicting a freshly warm worker.
  assert.equal(defaults.scriptWorkerEvictIdleMs, 60000)
})

test('a fresh store keeps the worker settings and persists them', async () => {
  await withStore(undefined, async (store, dir) => {
    const snapshot = store.snapshot()
    assert.equal(snapshot.scriptWorker, true)
    assert.equal(snapshot.scriptWorkerEvictIdleMs, 60000)
    const persisted = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'))
    assert.equal(persisted.scriptWorkerEvictIdleMs, 60000)
  })
})

test('configure accepts and normalizes the worker budget settings', async () => {
  await withStore(undefined, async (store) => {
    const updated = await store.update({
      scriptWorkerMax: 6,
      scriptWorkerIdleMs: 90000,
      scriptWorkerEvictIdleMs: 15000,
    })
    assert.equal(updated.scriptWorkerMax, 6)
    assert.equal(updated.scriptWorkerIdleMs, 90000)
    assert.equal(updated.scriptWorkerEvictIdleMs, 15000)
  })
})

test('invalid and out-of-range worker settings fall back or clamp on load', async () => {
  const defaults = defaultSettings()
  await withStore(
    { scriptWorkerMax: 'not-a-number', scriptWorkerIdleMs: -5 },
    async (store) => {
      const snapshot = store.snapshot()
      assert.equal(snapshot.scriptWorkerMax, defaults.scriptWorkerMax)
      assert.equal(snapshot.scriptWorkerIdleMs, defaults.scriptWorkerIdleMs)
      assert.equal(snapshot.scriptWorkerEvictIdleMs, defaults.scriptWorkerEvictIdleMs)
    },
  )
  const day = 24 * 60 * 60 * 1000
  await withStore(
    { scriptWorkerMax: 999, scriptWorkerEvictIdleMs: 10 * day },
    async (store) => {
      const snapshot = store.snapshot()
      assert.equal(snapshot.scriptWorkerMax, 32)
      assert.equal(snapshot.scriptWorkerEvictIdleMs, day)
    },
  )
})

test('scriptWorker can be switched off and 0 means an unlimited budget', async () => {
  await withStore(undefined, async (store) => {
    const updated = await store.update({ scriptWorker: false, scriptWorkerMax: 0 })
    assert.equal(updated.scriptWorker, false)
    assert.equal(updated.scriptWorkerMax, 0)
  })
})

test('the task watcher switch defaults to on and survives a reload', async () => {
  assert.equal(defaultSettings().taskWatcher, true)
  await withStore(undefined, async (store, dir) => {
    assert.equal(store.snapshot().taskWatcher, true)
    await store.update({ taskWatcher: false })
    const persisted = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'))
    assert.equal(persisted.taskWatcher, false)
  })
  // Anything that is not literally false keeps the watcher on.
  await withStore({ taskWatcher: 'no' }, async (store) => {
    assert.equal(store.snapshot().taskWatcher, true)
  })
})

test('goal check suppression defaults to on and can be turned off', async () => {
  assert.equal(defaultSettings().blockGoalWhileWatching, true)
  await withStore(undefined, async (store, dir) => {
    assert.equal(store.snapshot().blockGoalWhileWatching, true)
    await store.update({ blockGoalWhileWatching: false })
    assert.equal(store.snapshot().blockGoalWhileWatching, false)
    const persisted = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'))
    assert.equal(persisted.blockGoalWhileWatching, false)
  })
  await withStore({ blockGoalWhileWatching: false }, async (store) => {
    assert.equal(store.snapshot().blockGoalWhileWatching, false)
  })
})

test('new connections default to Paramiko and keep an explicit OpenSSH choice', async () => {
  await withStore(undefined, async (store) => {
    const created = await store.upsertConnection({ name: 'lab', host: 'lab.example' })
    assert.equal(created.sshBackend, 'paramiko')
    const explicit = await store.upsertConnection({ name: 'legacy', host: 'legacy.example', sshBackend: 'openssh' })
    assert.equal(explicit.sshBackend, 'openssh')
  })
  await withStore({ connections: [{ name: 'old', host: 'old.example' }] }, async (store) => {
    assert.equal(store.snapshot().connections[0].sshBackend, 'paramiko')
  })
})

test('a same-name save updates the existing connection instead of duplicating it', async () => {
  await withStore(undefined, async (store) => {
    const first = await store.upsertConnection({ name: 'lab', host: 'lab.example', user: 'designer' })
    assert.equal(first.id.startsWith('conn_'), true)
    const second = await store.upsertConnection({ name: 'lab', host: 'lab2.example', user: 'designer' })
    assert.equal(second.id, first.id, 'the saved id must be reused for a same-name tool save')
    assert.equal(second.host, 'lab2.example')
    const rows = store.snapshot().connections.filter((item) => item.name.toLowerCase() === 'lab')
    assert.equal(rows.length, 1)
  })
})

test('a different id may not reuse another connection name', async () => {
  await withStore(undefined, async (store) => {
    await store.upsertConnection({ name: 'lab', host: 'lab.example', user: 'designer' })
    await assert.rejects(
      store.upsertConnection({ id: 'conn_other', name: 'lab', host: 'other.example', user: 'designer' }),
      /already exists/,
    )
  })
})
