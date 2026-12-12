import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFERRED_RETRY_MS, MAX_CONSECUTIVE_ERRORS } from '../lib/watch/scheduler.js'
import { createSchedulerHarness } from './watch-fixtures.mjs'

const MET = { ok: true, status: { metrics: { load1: 0.2 } } }
const UNMET = { ok: true, status: { metrics: { load1: 4 } } }
const FAILED = { ok: false, error: 'the probe exited with code 1' }

function resourceTask(h, id = 'task_a', overrides = {}) {
  return {
    id,
    kind: 'wait_for_resource',
    request: { predicate: { metric: 'load1', op: '<=', value: 0.5 } },
    pollIntervalMs: 60_000,
    nextSampleAt: h.clock.at,
    ...overrides,
  }
}

/** Returns the queued outcomes in order, repeating the last one. */
function queueSampler(outcomes) {
  const calls = []
  return {
    calls,
    sample: async () => {
      const outcome = outcomes[Math.min(calls.length, outcomes.length - 1)]
      calls.push(outcome)
      return outcome
    },
  }
}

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
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error(`timed out waiting for ${label}`)
}

/** Advances the clock by one interval and runs a tick. */
async function tick(h, advanceMs = 60_000) {
  h.clock.at += advanceMs
  await h.scheduler.tick()
}

test('one timer is armed for the earliest task and keeps the cadence without drift', async () => {
  const h = await createSchedulerHarness({
    sample: async () => {
      h.clock.at += 5_000
      return UNMET
    },
  })
  try {
    await h.ledger.submit('conn_a', resourceTask(h, 'task_a', { nextSampleAt: h.clock.at + 60_000 }))
    await h.ledger.submit('conn_a', resourceTask(h, 'task_b', { nextSampleAt: h.clock.at + 120_000 }))
    await h.scheduler.start()
    assert.equal(h.armed().length, 1)
    assert.equal(h.armed()[0].ms, 60_000)

    h.clock.at += 60_000
    await h.runTimers()
    // The sample took five seconds, so the next tick is fifty-five seconds out:
    // the cadence is anchored to the due time, not to when the sample finished.
    assert.equal(h.armed().length, 1)
    assert.equal(h.armed()[0].ms, 55_000)
    const task = await h.ledger.get('conn_a', 'task_a')
    assert.equal(task.nextSampleAt, h.clock.at + 55_000)
    assert.equal(h.scheduler.stats.sampled, 1)
  } finally {
    await h.dispose()
  }
})

test('a task is never sampled twice at once and a connection keeps its share', async () => {
  const started = []
  const gates = []
  let hold = true
  const h = await createSchedulerHarness({
    connections: () => ['conn_a', 'conn_b'],
    sample: async (task, connectionId) => {
      started.push(`${connectionId}::${task.id}`)
      if (!hold) return UNMET
      const gate = deferred()
      gates.push(gate)
      await gate.promise
      return UNMET
    },
  })
  try {
    for (const id of ['task_a1', 'task_a2', 'task_a3']) await h.ledger.submit('conn_a', resourceTask(h, id))
    await h.ledger.submit('conn_b', resourceTask(h, 'task_b1'))

    const first = h.scheduler.tick()
    await waitFor(() => started.length === 3, 'the first three samples to start')
    assert.deepEqual([...started].sort(), ['conn_a::task_a1', 'conn_a::task_a2', 'conn_b::task_b1'])

    await h.scheduler.tick()
    assert.equal(started.length, 3, 'a second tick starts nothing while samples run')
    assert.equal(h.scheduler.stats.skippedInFlight, 3)
    // The third task on conn_a missed the budget once per tick.
    assert.equal(h.scheduler.stats.skippedCap, 2)
    // Deferred work retries on a short floor instead of spinning the timer.
    assert.equal(h.armed().length, 1)
    assert.equal(h.armed()[0].ms, DEFERRED_RETRY_MS)

    hold = false
    for (const gate of gates) gate.resolve()
    await first
    assert.equal(h.armed()[0].ms, 0, 'the deferred task is due as soon as the budget frees')
    await h.runTimers()
    assert.deepEqual(started.sort(), ['conn_a::task_a1', 'conn_a::task_a2', 'conn_a::task_a3', 'conn_b::task_b1'])
  } finally {
    hold = false
    for (const gate of gates) gate.resolve()
    await h.dispose()
  }
})

test('the global sample budget is shared across connections', async () => {
  const started = []
  const gates = []
  let hold = true
  const h = await createSchedulerHarness({
    connections: () => ['c1', 'c2', 'c3', 'c4', 'c5'],
    maxConcurrent: 4,
    maxPerConnection: 2,
    sample: async (task, connectionId) => {
      started.push(`${connectionId}::${task.id}`)
      if (!hold) return UNMET
      const gate = deferred()
      gates.push(gate)
      await gate.promise
      return UNMET
    },
  })
  try {
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) {
      await h.ledger.submit(id, resourceTask(h, `task_${id}`))
    }
    const running = h.scheduler.tick()
    await waitFor(() => started.length === 4, 'four samples to start')
    assert.deepEqual([...started].sort(), ['c1::task_c1', 'c2::task_c2', 'c3::task_c3', 'c4::task_c4'])
    assert.equal(h.scheduler.stats.skippedCap, 1, 'the fifth connection waits for the shared budget')
    hold = false
    for (const gate of gates) gate.resolve()
    await running
  } finally {
    hold = false
    for (const gate of gates) gate.resolve()
    await h.dispose()
  }
})

test('the counter resets on a failing sample and fires once at the requirement', async () => {
  const { sample, calls } = queueSampler([MET, FAILED, MET, MET, MET])
  const h = await createSchedulerHarness({ sample })
  try {
    await h.ledger.submit('conn_a', resourceTask(h, 'task_a', { requiredConsecutive: 2 }))

    await tick(h)
    assert.equal((await h.ledger.get('conn_a', 'task_a')).consecutive, 1)
    assert.equal((await h.ledger.briefs('conn_a')).length, 0)

    await tick(h)
    const afterFailure = await h.ledger.get('conn_a', 'task_a')
    assert.equal(afterFailure.consecutive, 0)
    assert.equal(afterFailure.consecutiveErrors, 1)
    assert.equal(afterFailure.lastError, FAILED.error)

    await tick(h)
    assert.equal((await h.ledger.get('conn_a', 'task_a')).consecutive, 1)

    await tick(h)
    const briefs = await h.ledger.briefs('conn_a')
    assert.equal(briefs.length, 1)
    assert.equal(briefs[0].criterion, 'resource-met')
    const satisfied = await h.ledger.get('conn_a', 'task_a')
    assert.equal(satisfied.state, 'satisfied')
    assert.equal(satisfied.terminal.criterion, 'resource-met')

    await tick(h)
    assert.equal(calls.length, 4, 'a satisfied task takes no further samples')
    assert.equal((await h.ledger.briefs('conn_a')).length, 1)
    assert.equal(h.scheduler.stats.briefs, 1)
  } finally {
    await h.dispose()
  }
})

test('three consecutive sample errors stop the task without cancelling it', async () => {
  const { sample, calls } = queueSampler([UNMET, FAILED, FAILED, FAILED, FAILED])
  const h = await createSchedulerHarness({ sample })
  try {
    await h.ledger.submit('conn_a', resourceTask(h, 'task_a'))
    await tick(h)
    for (let attempt = 0; attempt < MAX_CONSECUTIVE_ERRORS; attempt += 1) await tick(h)

    const task = await h.ledger.get('conn_a', 'task_a')
    assert.equal(task.state, 'error')
    assert.equal(task.nextSampleAt, 0)
    assert.equal(task.consecutiveErrors, MAX_CONSECUTIVE_ERRORS)
    assert.equal(task.samples.length, 1 + MAX_CONSECUTIVE_ERRORS)
    assert.equal(task.samples[0].ok, true, 'the last good sample is kept')
    assert.equal((await h.ledger.briefs('conn_a')).length, 0)

    await tick(h)
    assert.equal(calls.length, 1 + MAX_CONSECUTIVE_ERRORS, 'an errored task takes no further samples')
  } finally {
    await h.dispose()
  }
})

test('the brief reads the same however many samples it took', async () => {
  const briefFor = async (unmetCount) => {
    const { sample } = queueSampler([...Array(unmetCount).fill(UNMET), MET, MET])
    const h = await createSchedulerHarness({ sample })
    try {
      await h.ledger.submit('conn_a', resourceTask(h, 'task_a', { requiredConsecutive: 2 }))
      for (let attempt = 0; attempt < unmetCount + 2; attempt += 1) await tick(h)
      const [brief] = await h.ledger.briefs('conn_a')
      assert.ok(brief, 'the watch produced a brief')
      return brief.body
    } finally {
      await h.dispose()
    }
  }
  const quick = await briefFor(0)
  const slow = await briefFor(4)
  assert.equal(quick, slow)
  assert.match(quick, /Task task_a is satisfied: the server resource condition held\./)
  assert.match(quick, /Connection: conn_a/)
  assert.match(quick, /Condition: load1 <= 0\.5/)
  assert.match(quick, /Observed: load1 = 0\.2/)
  assert.match(quick, /The watch has stopped/)
})

test('a simulation criterion produces one brief naming the checker summary', async () => {
  const { sample } = queueSampler([
    { ok: true, status: { state: 'running', summary: 'step 12 of 40' } },
    { ok: true, status: { state: 'finished', summary: 'all 40 steps converged', details: { steps: 40 } } },
  ])
  const h = await createSchedulerHarness({ sample })
  try {
    await h.ledger.submit('conn_a', {
      id: 'task_sim',
      kind: 'wait_for_simulation',
      request: { label: 'ring oscillator', criteria: ['finished'] },
      pollIntervalMs: 60_000,
      nextSampleAt: h.clock.at,
    })
    await tick(h)
    assert.equal((await h.ledger.briefs('conn_a')).length, 0, 'a running simulation wakes nobody')

    await tick(h)
    const [brief] = await h.ledger.briefs('conn_a')
    assert.equal(brief.criterion, 'finished')
    assert.match(brief.body, /the watched simulation finished\./)
    assert.match(brief.body, /Simulation: ring oscillator/)
    assert.match(brief.body, /Summary: all 40 steps converged/)
    assert.match(brief.body, /Details: \{"steps":40\}/)
  } finally {
    await h.dispose()
  }
})

test('cancelling and disposing leave no timer armed', async () => {
  const { sample, calls } = queueSampler([UNMET])
  const h = await createSchedulerHarness({ sample })
  try {
    await h.ledger.submit('conn_a', resourceTask(h, 'task_a', { nextSampleAt: h.clock.at + 60_000 }))
    await h.scheduler.start()
    assert.equal(h.armed().length, 1)
    assert.equal(h.armed()[0].ms, 60_000)

    await h.ledger.cancel('conn_a', 'task_a')
    await h.scheduler.refresh()
    assert.equal(h.armed().length, 0)

    await h.ledger.submit('conn_a', resourceTask(h, 'task_b', { nextSampleAt: h.clock.at + 60_000 }))
    await h.scheduler.start()
    assert.equal(h.armed().length, 1)

    h.scheduler.dispose()
    assert.equal(h.armed().length, 0)
    h.clock.at += 120_000
    await h.scheduler.tick()
    assert.equal(calls.length, 0, 'a disposed scheduler samples nothing')
  } finally {
    await h.dispose()
  }
})

test('a stale context marks the task and takes no sample', async () => {
  const { sample, calls } = queueSampler([MET])
  const h = await createSchedulerHarness({ sample, context: () => ({ connection: undefined }) })
  try {
    await h.ledger.submit('conn_a', resourceTask(h, 'task_a'))
    await h.scheduler.tick()
    const task = await h.ledger.get('conn_a', 'task_a')
    assert.equal(task.state, 'stale')
    assert.equal(task.staleReason, 'connection-missing')
    assert.equal(calls.length, 0)
    assert.equal(h.armed().length, 0)
    assert.equal(h.scheduler.stats.stale, 1)
  } finally {
    await h.dispose()
  }
})

test('a connection the store no longer lists is still sampled from its ledger file', async () => {
  const { sample, calls } = queueSampler([UNMET])
  const h = await createSchedulerHarness({ sample, connections: () => [] })
  try {
    await h.ledger.submit('conn_gone', resourceTask(h, 'task_a'))
    await h.scheduler.tick()
    assert.equal(calls.length, 1)
  } finally {
    await h.dispose()
  }
})

test('a task cancelled while its sample ran records nothing', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const h = await createSchedulerHarness({
    sample: async () => {
      await gate
      return MET
    },
  })
  try {
    await h.ledger.submit('conn_a', resourceTask(h, 'task_a', { requiredConsecutive: 1 }))
    const running = h.scheduler.tick()
    await waitFor(() => h.scheduler.active === 1, 'the sample to start')
    await h.ledger.cancel('conn_a', 'task_a')
    release()
    await running
    const task = await h.ledger.get('conn_a', 'task_a')
    assert.equal(task.state, 'cancelled')
    assert.equal(task.samples.length, 0)
    assert.equal((await h.ledger.briefs('conn_a')).length, 0)
  } finally {
    release()
    await h.dispose()
  }
})
