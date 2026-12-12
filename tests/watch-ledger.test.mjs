import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { TaskLedger } from '../lib/watch/ledger.js'

async function createHarness() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-ledger-'))
  const clock = { at: 1_000_000 }
  const timers = []
  const ledger = new TaskLedger({
    dataDir: dir,
    now: () => clock.at,
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => {
      if (timer) timer.cleared = true
    },
  })
  const ledgerFile = path.join(dir, 'tasks', 'conn_a.json')
  return {
    dir,
    clock,
    ledger,
    ledgerFile,
    async readFile() {
      return JSON.parse(await fsp.readFile(ledgerFile, 'utf8'))
    },
    async writeFile(value) {
      await fsp.mkdir(path.dirname(ledgerFile), { recursive: true })
      await fsp.writeFile(ledgerFile, typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
    },
    async runTimers() {
      const due = timers.splice(0, timers.length)
      await Promise.all(due.filter((timer) => !timer.cleared).map((timer) => timer.fn()))
    },
    async dispose() {
      await ledger.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

const resourceTask = (overrides = {}) => ({
  kind: 'wait_for_resource',
  request: { metric: 'load1', op: '<=', value: 2 },
  pollIntervalMs: 30_000,
  requiredConsecutive: 3,
  origin: { kind: 'dsh', agentId: 'agent_1', sessionId: 'sess_1' },
  ...overrides,
})

test('a submitted task round-trips through the ledger file', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    assert.equal(task.state, 'watching')
    assert.match(task.id, /^task_/)
    assert.deepEqual(await fsp.readdir(path.join(h.dir, 'tasks')), ['conn_a.json'])
    const reopened = new TaskLedger({ dataDir: h.dir, now: () => h.clock.at })
    const tasks = await reopened.list('conn_a')
    assert.equal(tasks.length, 1)
    assert.deepEqual(tasks[0], task)
    await reopened.dispose()
  } finally {
    await h.dispose()
  }
})

test('a satisfied task never returns to watching and unknown states are refused', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    await assert.rejects(() => h.ledger.patch('conn_a', task.id, { state: 'watching' }), /never returns to watching/)
    await assert.rejects(() => h.ledger.patch('conn_a', task.id, { state: 'satisfied' }), /invalid task state/)
    await assert.rejects(() => h.ledger.patch('conn_a', task.id, { state: 'nope' }), /invalid task state/)
    assert.equal((await h.ledger.get('conn_a', task.id)).state, 'satisfied')
  } finally {
    await h.dispose()
  }
})

test('one brief per task per criterion', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    const first = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'first' })
    const again = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'second' })
    assert.equal(again.id, first.id)
    assert.equal(again.body, 'first')
    const other = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'finished', body: 'other' })
    assert.notEqual(other.id, first.id)
    assert.equal((await h.ledger.briefs('conn_a')).length, 2)
    await assert.rejects(
      () => h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'nope', body: 'x' }),
      /unknown criterion/,
    )
  } finally {
    await h.dispose()
  }
})

test('claiming leases a brief, an expired lease returns it and the cap marks it undelivered', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    const first = await h.ledger.claim('conn_a', { owner: 'session_1', leaseMs: 1_000 })
    assert.equal(first.length, 1)
    assert.equal(first[0].attempts, 0)
    assert.equal(await h.ledger.claim('conn_a', { owner: 'session_2', leaseMs: 1_000 }).then((items) => items.length), 0)
    h.clock.at += 1_001
    const second = await h.ledger.claim('conn_a', { owner: 'session_2', leaseMs: 1_000, maxAttempts: 2 })
    assert.equal(second.length, 1)
    assert.equal(second[0].attempts, 1)
    h.clock.at += 1_001
    assert.equal((await h.ledger.claim('conn_a', { owner: 'session_3', leaseMs: 1_000, maxAttempts: 2 })).length, 0)
    const briefs = await h.ledger.briefs('conn_a')
    assert.equal(briefs[0].state, 'undelivered')
    assert.equal((await h.ledger.get('conn_a', task.id)).state, 'undelivered')
  } finally {
    await h.dispose()
  }
})

test('acking requires the current lease and stays idempotent', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    const brief = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    const claimed = await h.ledger.claim('conn_a', { owner: 'session_1' })
    const wrong = await h.ledger.ack('conn_a', { briefId: brief.id, leaseId: 'lease_nope' })
    assert.equal(wrong.ok, false)
    assert.equal(wrong.reason, 'lease mismatch')
    const ok = await h.ledger.ack('conn_a', { briefId: brief.id, leaseId: claimed[0].leaseId })
    assert.equal(ok.ok, true)
    assert.equal(ok.alreadyAcked, undefined)
    const again = await h.ledger.ack('conn_a', { briefId: brief.id, leaseId: claimed[0].leaseId })
    assert.equal(again.ok, true)
    assert.equal(again.alreadyAcked, true)
    assert.equal((await h.ledger.get('conn_a', task.id)).state, 'delivered')
    const unknown = await h.ledger.ack('conn_a', { briefId: 'brief_missing', leaseId: 'lease_x' })
    assert.equal(unknown.reason, 'unknown brief')
  } finally {
    await h.dispose()
  }
})

test('a failed delivery counts against the retry cap', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    const brief = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    const failure = { briefId: brief.id, channel: 'dsh.followup', target: 'sess_1', outcome: 'error', error: 'no session' }
    await h.ledger.recordDelivery('conn_a', failure, { maxAttempts: 2 })
    assert.equal((await h.ledger.briefs('conn_a'))[0].attempts, 1)
    assert.equal((await h.ledger.briefs('conn_a'))[0].state, 'pending')
    await h.ledger.recordDelivery('conn_a', failure, { maxAttempts: 2 })
    assert.equal((await h.ledger.briefs('conn_a'))[0].state, 'undelivered')
    assert.equal((await h.ledger.get('conn_a', task.id)).state, 'undelivered')
  } finally {
    await h.dispose()
  }
})

test('a restart voids leases, resumes watching tasks and reports an interrupted sample', async () => {
  const h = await createHarness()
  try {
    await h.writeFile({
      version: 1,
      connectionId: 'conn_a',
      tasks: [
        { id: 'task_a', kind: 'wait_for_simulation', state: 'watching', nextSampleAt: 1, samplingAt: 1, samples: [] },
        { id: 'task_b', kind: 'wait_for_resource', state: 'satisfied', samples: [] },
      ],
      briefs: [
        {
          id: 'brief_a',
          taskId: 'task_b',
          criterion: 'finished',
          state: 'leased',
          lease: { id: 'lease_a', owner: 'session_1', expiresAt: 99_999_999_999 },
          body: 'done',
        },
      ],
      deliveries: [],
    })
    const doc = await h.ledger.snapshot('conn_a')
    assert.equal(doc.tasks[0].nextSampleAt, h.clock.at)
    assert.match(doc.tasks[0].lastError, /interrupted/)
    assert.equal(doc.tasks[0].samplingAt, 0)
    assert.equal(doc.briefs[0].state, 'pending')
    assert.equal(doc.briefs[0].lease, null)
    assert.equal(doc.briefs[0].recoveredAt, h.clock.at)
    const claimed = await h.ledger.claim('conn_a', { owner: 'session_2' })
    assert.equal(claimed.length, 1)
    assert.equal(claimed[0].briefId, 'brief_a')
  } finally {
    await h.dispose()
  }
})

test('unparsable records and an unknown version land in rejected without losing the rest', async () => {
  const h = await createHarness()
  try {
    await h.writeFile({
      version: 99,
      connectionId: 'conn_a',
      tasks: [
        { id: 'task_ok', kind: 'wait_for_resource', state: 'watching', samples: [] },
        { id: 'task_kind', kind: 'nope', state: 'watching' },
        { id: 'task_state', kind: 'wait_for_resource', state: 'weird' },
        'not-a-record',
      ],
      briefs: [
        { id: 'brief_bad', taskId: 'task_ok', criterion: 'done', state: 'pending' },
        { id: 'brief_ok', taskId: 'task_ok', criterion: 'finished', state: 'pending' },
      ],
      deliveries: 'not-a-list',
    })
    const doc = await h.ledger.snapshot('conn_a')
    assert.equal(doc.version, 99)
    assert.deepEqual(doc.tasks.map((task) => task.id), ['task_ok'])
    assert.deepEqual(doc.briefs.map((brief) => brief.id), ['brief_ok'])
    assert.equal(doc.rejected.filter((item) => item.kind === 'task').length, 3)
    assert.equal(doc.rejected.filter((item) => item.kind === 'brief').length, 1)
    assert.equal(doc.rejected.filter((item) => item.kind === 'delivery').length, 1)
  } finally {
    await h.dispose()
  }
})

test('a truncated ledger file is kept beside a fresh document', async () => {
  const h = await createHarness()
  try {
    await h.writeFile('{ "version": 1, "tasks": [')
    const doc = await h.ledger.snapshot('conn_a')
    assert.equal(doc.tasks.length, 0)
    assert.equal(doc.loadErrors[0].reason, 'unparsable')
    assert.ok((await fsp.readdir(path.join(h.dir, 'tasks'))).includes('conn_a.json.rejected'))
  } finally {
    await h.dispose()
  }
})

test('the sweep trims rings and deliveries and keeps a task whose brief is still pending', async () => {
  const h = await createHarness()
  try {
    await h.writeFile({
      version: 1,
      connectionId: 'conn_a',
      tasks: [
        {
          id: 'task_watch',
          kind: 'wait_for_resource',
          state: 'watching',
          updatedAt: h.clock.at,
          samples: Array.from({ length: 30 }, (_, index) => ({ at: index, ok: true })),
        },
        { id: 'task_old', kind: 'wait_for_resource', state: 'delivered', updatedAt: 1 },
        { id: 'task_stale', kind: 'wait_for_resource', state: 'stale', updatedAt: 1 },
      ],
      briefs: [
        { id: 'brief_old', taskId: 'task_old', criterion: 'resource-met', state: 'acked', ackedAt: 1 },
        { id: 'brief_stale', taskId: 'task_stale', criterion: 'resource-met', state: 'pending' },
      ],
      deliveries: Array.from({ length: 150 }, (_, index) => ({
        briefId: 'brief_stale',
        channel: 'dsh.followup',
        at: index,
        outcome: 'ok',
      })),
    })
    const result = await h.ledger.sweep('conn_a', { retentionMs: 1_000 })
    assert.deepEqual(result.removed, ['task_old'])
    const doc = await h.ledger.snapshot('conn_a')
    assert.deepEqual(doc.tasks.map((task) => task.id), ['task_watch', 'task_stale'])
    assert.deepEqual(doc.briefs.map((brief) => brief.id), ['brief_stale'])
    assert.equal(doc.deliveries.length, 100)
    assert.equal(doc.rejected.filter((item) => item.reason === 'orphan').length, 1)
  } finally {
    await h.dispose()
  }
})

test('sample rings and delivery logs stay bounded', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    for (let index = 0; index < 30; index += 1) {
      await h.ledger.appendSample('conn_a', task.id, { ok: true, status: { index } })
    }
    const brief = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    for (let index = 0; index < 105; index += 1) {
      await h.ledger.recordDelivery('conn_a', { briefId: brief.id, channel: 'dsh.followup', target: 'sess_1', outcome: 'ok' })
    }
    const doc = await h.ledger.snapshot('conn_a')
    assert.equal(doc.tasks[0].samples.length, 20)
    assert.equal(doc.tasks[0].samples.at(-1).status.index, 29)
    assert.equal(doc.deliveries.length, 100)
  } finally {
    await h.dispose()
  }
})

test('cancelling keeps the brief as evidence and stops it from being claimed', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    const brief = await h.ledger.createBrief('conn_a', { taskId: task.id, criterion: 'resource-met', body: 'load is low' })
    const cancelled = await h.ledger.cancel('conn_a', task.id)
    assert.equal(cancelled.state, 'cancelled')
    assert.equal(cancelled.nextSampleAt, 0)
    assert.equal((await h.ledger.claim('conn_a', { owner: 'session_1' })).length, 0)
    const doc = await h.ledger.snapshot('conn_a')
    assert.ok(doc.rejected.some((item) => item.kind === 'brief' && item.id === brief.id && item.reason === 'task cancelled'))
    assert.deepEqual(await h.ledger.remove('conn_a', task.id), { removed: task.id })
    assert.equal((await h.ledger.list('conn_a')).length, 0)
    const watching = await h.ledger.submit('conn_a', resourceTask())
    await assert.rejects(() => h.ledger.remove('conn_a', watching.id), /cancel it before cleaning/)
    await assert.rejects(() => h.ledger.appendSample('conn_a', task.id, { ok: true }), /unknown task/)
  } finally {
    await h.dispose()
  }
})

test('appended samples are debounced and flushed on demand', async () => {
  const h = await createHarness()
  try {
    const task = await h.ledger.submit('conn_a', resourceTask())
    await h.ledger.appendSample('conn_a', task.id, { ok: true, status: { state: 'running' }, durationMs: 12 })
    await h.ledger.appendSample('conn_a', task.id, { ok: false, error: 'probe failed' })
    assert.equal((await h.readFile()).tasks[0].samples.length, 0)
    await h.runTimers()
    const flushed = await h.readFile()
    assert.equal(flushed.tasks[0].samples.length, 2)
    assert.equal(flushed.tasks[0].samples[1].ok, false)
    await h.ledger.appendSample('conn_a', task.id, { ok: true })
    await h.ledger.flushAll()
    assert.equal((await h.readFile()).tasks[0].samples.length, 3)
    await h.ledger.cancel('conn_a', task.id)
    await assert.rejects(() => h.ledger.appendSample('conn_a', task.id, { ok: true }), /no longer samples/)
  } finally {
    await h.dispose()
  }
})

test('a connection id that is not a plain identifier is refused', async () => {
  const h = await createHarness()
  try {
    assert.throws(() => h.ledger.file('../escape'), /invalid connection id/)
    assert.throws(() => h.ledger.file('conn/a'), /invalid connection id/)
    assert.throws(() => h.ledger.file(''), /invalid connection id/)
    await assert.rejects(() => h.ledger.open('..'), /invalid connection id/)
  } finally {
    await h.dispose()
  }
})
