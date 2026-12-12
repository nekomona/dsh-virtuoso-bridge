import assert from 'node:assert/strict'
import test from 'node:test'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTaskWatcher } from '../lib/watch/index.js'
import { createTimerSink } from './watch-fixtures.mjs'

const CONNECTION = 'conn_a'
const POLL_MS = 30_000
const RUNNING = '{"state":"running","summary":"3 of 8 corners"}\n'

function deferred() {
  let resolve
  const promise = new Promise((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error(`timed out waiting for ${label}`)
}

/**
 * A real watcher (real ledger, real scheduler) over a temporary directory with
 * no live runtime, an injected clock and injected timers. A held checker keeps
 * the per-connection sample budget full, so the third task stays due and is
 * re-observed on every tick exactly as a deferred task is in production.
 */
async function createHarness() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-runtime-'))
  const clock = { at: 1_000_000 }
  const sink = createTimerSink()
  const gates = []
  let hold = false
  const store = {
    connection: (ref) => (ref === CONNECTION ? { id: CONNECTION, name: 'alpha', enabled: true, subInstances: [] } : undefined),
    snapshot: () => ({ connections: [{ id: CONNECTION, name: 'alpha' }], defaultConnection: CONNECTION }),
  }
  const manager = {
    // No live runtime: every task that asked for the bridge client counts one.
    runtimes: new Map(),
    connectionRef: (ref) => ref ?? CONNECTION,
    runtimeKeyFor: () => `rt_${CONNECTION}`,
    emit() {},
    async probeResources() {
      return { ok: true, metrics: { load1: 0.2 } }
    },
    async runSampleScript() {
      if (!hold) return { state: 'succeeded', output: RUNNING }
      const gate = deferred()
      gates.push(gate)
      await gate.promise
      return { state: 'succeeded', output: RUNNING }
    },
  }
  const watcher = createTaskWatcher({
    manager,
    store,
    dataDir: dir,
    log: () => {},
    now: () => clock.at,
    setTimer: sink.setTimer,
    clearTimer: sink.clearTimer,
  })
  await watcher.start()
  return {
    clock,
    watcher,
    hold(value) {
      hold = value
    },
    async submit(id) {
      const submitted = await watcher.submit({
        connection: CONNECTION,
        kind: 'wait_for_simulation',
        pollIntervalMs: POLL_MS,
        id,
        request: { code: 'print(1)', connect: true, label: id },
      })
      assert.equal(submitted.ok, true)
      return submitted.task
    },
    async release() {
      for (const gate of gates.splice(0, gates.length)) gate.resolve()
    },
    async dispose() {
      for (const gate of gates.splice(0, gates.length)) gate.resolve()
      await watcher.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

test('three missing-runtime observations inside one interval do not mark a task stale', async () => {
  const h = await createHarness()
  try {
    for (const id of ['task_a', 'task_b', 'task_c']) await h.submit(id)
    h.hold(true)

    // Every task is due now; the first two take the connection budget and hold it.
    h.clock.at += POLL_MS
    const first = h.watcher.scheduler.tick()
    first.catch(() => {})
    await waitFor(() => h.watcher.scheduler.active === 2, 'the two held samples to start')

    // The deferred task is observed again on each tick, all inside one interval.
    await h.watcher.scheduler.tick()
    await h.watcher.scheduler.tick()
    await h.watcher.scheduler.tick()

    const task = await h.watcher.ledger.get(CONNECTION, 'task_c')
    assert.equal(task.state, 'watching', `a deferred task must not go stale inside one interval, saw ${task.staleReason}`)
    assert.equal(task.staleReason || '', '', 'a watching task carries no stale reason')
    assert.equal(h.watcher.scheduler.stats.stale, 0)

    // A sweep observes without spending an interval.
    const swept = await h.watcher.sweep({ connection: CONNECTION })
    assert.deepEqual(swept.stale, [])

    // The counter still advances once per interval: the observation taken at
    // the first due time is interval one, so the third interval marks it stale.
    h.clock.at += POLL_MS
    await h.watcher.scheduler.tick()
    const second = await h.watcher.ledger.get(CONNECTION, 'task_c')
    assert.equal(second.state, 'watching', `the second interval must not be stale yet, saw ${second.staleReason}`)
    h.clock.at += POLL_MS
    await h.watcher.scheduler.tick()
    const stale = await h.watcher.ledger.get(CONNECTION, 'task_c')
    assert.equal(stale.state, 'stale')
    assert.equal(stale.staleReason, 'runtime-gone')

    await h.release()
    await first
  } finally {
    await h.dispose()
  }
})
