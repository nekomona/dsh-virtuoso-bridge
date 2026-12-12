import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createBriefNotifier,
  DEFAULT_NOTIFY_TIMEOUT_MS,
  MAX_NOTIFY_TIMEOUT_MS,
  NOTIFIER_CHANNEL,
  validateNotifier,
} from '../lib/watch/notify.js'
import { RESUME_INSTRUCTION } from '../lib/watch/wake.js'
import { createTaskWatcher } from '../lib/watch/index.js'
import { createLedgerHarness, createTimerSink } from './watch-fixtures.mjs'
import { createFakeServer, initialize, until } from './mcp-fixtures.mjs'

const CONNECTION = 'conn_a'
const EXE = process.execPath

const BRIEF_BODY = [
  'Task task_1 is satisfied: the watched simulation finished.',
  'Connection: conn_a',
  'Summary: all 8 corners converged',
  'The watch has stopped; this task takes no further samples.',
].join('\n')

/**
 * A child process that records how it was started and finishes on the next
 * turn of the event loop, so a test never sleeps and never spawns anything.
 */
function createSpawn({ code = 0, signal = null, stderr = '', error = null, hang = false } = {}) {
  const calls = []
  const spawnProcess = (command, args, options) => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    const stdin = {
      chunks: [],
      ended: false,
      on(event, listener) {
        if (event === 'error') stdin.errorListener = listener
        return stdin
      },
      write(chunk) {
        stdin.chunks.push(String(chunk))
        return true
      },
      end() {
        stdin.ended = true
      },
    }
    child.stdin = stdin
    child.killed = false
    child.kill = () => {
      child.killed = true
      setImmediate(() => child.emit('close', null, 'SIGKILL'))
      return true
    }
    calls.push({ command, args, options, child, stdin })
    if (!hang) {
      setImmediate(() => {
        if (stderr) child.stderr.emit('data', stderr)
        if (error) child.emit('error', error)
        else child.emit('close', code, signal)
      })
    }
    return child
  }
  return { calls, spawnProcess }
}

function createStore(notifier) {
  const settings = { watch: { notifier: notifier ?? null } }
  return {
    snapshot: () => JSON.parse(JSON.stringify(settings)),
    async update(patch) {
      if (patch?.watch && 'notifier' in patch.watch) settings.watch.notifier = patch.watch.notifier ?? null
      return this.snapshot()
    },
  }
}

/** A real ledger with one task and one pending brief, plus a notifier over it. */
async function createHarness({ stored, spawn, timers } = {}) {
  const h = await createLedgerHarness(CONNECTION)
  const task = await h.ledger.submit(CONNECTION, {
    kind: 'wait_for_simulation',
    origin: { kind: 'mcp', sessionId: 'sess_1' },
    request: { label: 'corner sweep', criteria: ['finished', 'failed'] },
    pollIntervalMs: 60_000,
  })
  const brief = await h.ledger.createBrief(CONNECTION, { taskId: task.id, criterion: 'finished', body: BRIEF_BODY })
  const store = createStore(stored)
  const notifier = createBriefNotifier({
    ledger: h.ledger,
    store,
    log: () => {},
    spawnProcess: spawn?.spawnProcess,
    setTimer: timers?.setTimer ?? setTimeout,
    clearTimer: timers?.clearTimer ?? clearTimeout,
  })
  return {
    ...h,
    task,
    brief,
    store,
    notifier,
    event: { type: 'brief', connectionId: CONNECTION, taskId: task.id, brief },
    deliver: () => notifier.deliver(CONNECTION, { type: 'brief', connectionId: CONNECTION, taskId: task.id, brief }),
    async deliveries() {
      return (await h.ledger.snapshot(CONNECTION)).deliveries
    },
    async briefState() {
      return (await h.ledger.briefs(CONNECTION, task.id))[0]
    },
  }
}

test('a notifier needs an argv array whose first element is an absolute path', () => {
  assert.equal(validateNotifier({ argv: 'notifier --brief' }).ok, false)
  assert.match(validateNotifier({ argv: [] }).error, /non-empty array/)
  assert.match(validateNotifier({ argv: [42] }).error, /non-empty string/)
  assert.match(validateNotifier({ argv: [''] }).error, /non-empty string/)
  assert.match(validateNotifier({ argv: ['notifier'] }).error, /absolute path/)
  assert.match(validateNotifier({ argv: ['./notifier'] }).error, /absolute path/)
  assert.match(validateNotifier({ argv: [`${EXE}\0extra`] }).error, /null byte/)
  assert.match(validateNotifier({ argv: [EXE], mode: 'pipe' }).error, /mode must be one of/)
  assert.match(validateNotifier({ argv: [EXE], mode: 'file' }).error, /absolute path the brief is written to/)
  assert.match(validateNotifier({ argv: [EXE], mode: 'file', file: 'brief.json' }).error, /absolute path the brief is written to/)

  assert.deepEqual(validateNotifier({ argv: [EXE, '--brief'] }).notifier, {
    argv: [EXE, '--brief'],
    mode: 'stdin',
    file: '',
    timeoutMs: DEFAULT_NOTIFY_TIMEOUT_MS,
  })
  assert.equal(validateNotifier({ argv: [EXE], timeoutSec: 600 }).notifier.timeoutMs, MAX_NOTIFY_TIMEOUT_MS)
  assert.equal(validateNotifier({ argv: [EXE], timeoutSec: 0 }).notifier.timeoutMs, 1_000)
})

test('the notifier runs an argv array with no shell and writes the brief to stdin', async () => {
  const spawn = createSpawn()
  const h = await createHarness({ stored: { argv: [EXE, '--brief'], mode: 'stdin' }, spawn })
  try {
    const result = await h.deliver()
    assert.equal(result.delivered, true)
    assert.equal(result.target, EXE)
    assert.equal(spawn.calls.length, 1)
    const call = spawn.calls[0]
    assert.equal(call.command, EXE)
    assert.deepEqual(call.args, ['--brief'])
    assert.equal(call.options.shell, false, 'a notifier is never started through a shell')
    assert.equal(call.options.windowsHide, true)
    for (const value of [call.command, ...call.args]) {
      assert.equal(String(value).includes('converged'), false, 'the brief never appears on the command line')
    }
    const payload = JSON.parse(call.stdin.chunks.join(''))
    assert.equal(payload.body, BRIEF_BODY)
    assert.equal(payload.briefId, h.brief.id)
    assert.equal(payload.taskId, h.task.id)
    assert.equal(payload.channel, NOTIFIER_CHANNEL)
    assert.equal(payload.instruction, RESUME_INSTRUCTION)
    assert.equal(call.stdin.ended, true)
    assert.deepEqual(await h.deliveries(), [
      { briefId: h.brief.id, channel: NOTIFIER_CHANNEL, target: EXE, at: h.clock.at, outcome: 'ok', error: '' },
    ])
    const brief = await h.briefState()
    assert.equal(brief.state, 'pending', 'a notified brief stays claimable until it is acked')
    assert.equal(brief.attempts, 0)
  } finally {
    await h.dispose()
  }
})

test('file mode writes the brief to the configured path and passes only that path', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-notify-file-'))
  const file = path.join(dir, 'brief.json')
  const spawn = createSpawn()
  const h = await createHarness({ stored: { argv: [EXE, '--file'], mode: 'file', file }, spawn })
  try {
    const result = await h.deliver()
    assert.equal(result.delivered, true)
    assert.deepEqual(spawn.calls[0].args, ['--file', file])
    assert.deepEqual(spawn.calls[0].stdin.chunks, [], 'nothing is written to stdin in file mode')
    const payload = JSON.parse(await fsp.readFile(file, 'utf8'))
    assert.equal(payload.body, BRIEF_BODY)
    assert.equal(payload.briefId, h.brief.id)
    assert.deepEqual(await fsp.readdir(dir), ['brief.json'], 'the temporary file is gone')
  } finally {
    await h.dispose()
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('a failing notifier records a delivery failure and keeps the brief pending', async () => {
  const spawn = createSpawn({ code: 3, stderr: 'notifier refused the brief' })
  const h = await createHarness({ stored: { argv: [EXE], mode: 'stdin' }, spawn })
  try {
    const result = await h.deliver()
    assert.equal(result.delivered, false)
    assert.equal(result.outcome, 'failed')
    assert.match(result.error, /code 3/)
    assert.match(result.error, /notifier refused the brief/)
    const [delivery] = await h.deliveries()
    assert.equal(delivery.outcome, 'failed')
    assert.equal(delivery.channel, NOTIFIER_CHANNEL)
    const brief = await h.briefState()
    assert.equal(brief.state, 'pending')
    assert.equal(brief.attempts, 1)
    assert.match(brief.lastFailure, /code 3/)
    const claimed = await h.ledger.claim(CONNECTION, {})
    assert.equal(claimed.length, 1, 'the pull fallback still reaches the brief')
  } finally {
    await h.dispose()
  }
})

test('a program that cannot start, or never finishes, is a delivery failure and never a throw', async () => {
  const throwing = await createHarness({
    stored: { argv: [EXE], mode: 'stdin' },
    spawn: { spawnProcess: () => { throw new Error('spawn ENOENT') } },
  })
  try {
    const result = await throwing.deliver()
    assert.equal(result.delivered, false)
    assert.match(result.error, /spawn ENOENT/)
    assert.equal((await throwing.briefState()).state, 'pending')
  } finally {
    await throwing.dispose()
  }

  const erroring = await createHarness({
    stored: { argv: [EXE], mode: 'stdin' },
    spawn: createSpawn({ error: new Error('the notifier could not be started') }),
  })
  try {
    const result = await erroring.deliver()
    assert.equal(result.outcome, 'failed')
    assert.match(result.error, /could not be started/)
    assert.equal((await erroring.briefState()).attempts, 1)
  } finally {
    await erroring.dispose()
  }

  const sink = createTimerSink()
  const hanging = createSpawn({ hang: true })
  const timed = await createHarness({ stored: { argv: [EXE], mode: 'stdin', timeoutSec: 5 }, spawn: hanging, timers: sink })
  try {
    const pending = timed.deliver()
    await until(() => sink.pending().length > 0, 'the notifier timeout timer')
    await sink.run()
    const result = await pending
    assert.equal(result.delivered, false)
    assert.match(result.error, /did not finish within 5000 ms/)
    assert.equal(hanging.calls[0].child.killed, true)
    assert.equal((await timed.briefState()).state, 'pending')
  } finally {
    await timed.dispose()
  }
})

test('one notifier run per brief: an ok delivery is never sent again', async () => {
  const spawn = createSpawn()
  const h = await createHarness({ stored: { argv: [EXE], mode: 'stdin' }, spawn })
  try {
    assert.equal((await h.deliver()).delivered, true)
    const again = await h.deliver()
    assert.equal(again.delivered, false)
    assert.equal(again.reason, 'already delivered')
    assert.equal(spawn.calls.length, 1)
    assert.equal((await h.deliveries()).length, 1)
  } finally {
    await h.dispose()
  }
})

test('without a usable notifier nothing is spawned and no delivery is recorded', async () => {
  const spawn = createSpawn()
  const missing = await createHarness({ stored: null, spawn })
  try {
    const result = await missing.deliver()
    assert.equal(result.delivered, false)
    assert.equal(result.reason, 'no notifier is configured')
    assert.equal(spawn.calls.length, 0)
    assert.deepEqual(await missing.deliveries(), [])
    assert.equal((await missing.briefState()).attempts, 0)
  } finally {
    await missing.dispose()
  }

  const invalid = await createHarness({ stored: { argv: ['notifier'] }, spawn })
  try {
    const result = await invalid.deliver()
    assert.equal(result.delivered, false)
    assert.match(result.reason, /absolute path/)
    assert.equal(spawn.calls.length, 0)
    assert.deepEqual(await invalid.deliveries(), [])
  } finally {
    await invalid.dispose()
  }
})

test('a brief a puller already claimed is never handed to the notifier', async () => {
  const spawn = createSpawn()
  const h = await createHarness({ stored: { argv: [EXE], mode: 'stdin' }, spawn })
  try {
    const [claimed] = await h.ledger.claim(CONNECTION, {})
    const result = await h.deliver()
    assert.equal(result.delivered, false)
    assert.equal(result.reason, 'brief is leased')
    assert.equal(spawn.calls.length, 0)
    assert.deepEqual(await h.deliveries(), [], 'a skipped brief records no delivery attempt')
    await h.ledger.ack(CONNECTION, { briefId: claimed.briefId, leaseId: claimed.leaseId })
    assert.equal((await h.deliver()).reason, 'brief is acked')
  } finally {
    await h.dispose()
  }
})

test('configure stores a validated notifier and removes it again', async () => {
  const spawn = createSpawn()
  const h = await createHarness({ stored: null, spawn })
  try {
    assert.equal(h.notifier.status().configured, false)
    const stored = await h.notifier.configure({ argv: [EXE, '--brief'], mode: 'stdin', timeoutSec: 30 })
    assert.equal(stored.configured, true)
    assert.deepEqual(stored.notifier.argv, [EXE, '--brief'])
    assert.equal(stored.notifier.timeoutMs, 30_000)
    await assert.rejects(() => h.notifier.configure({ argv: ['relative'] }), /absolute path/)
    assert.equal((await h.deliver()).delivered, true)

    const removed = await h.notifier.configure(null)
    assert.equal(removed.configured, false)
    assert.equal(h.store.snapshot().watch.notifier, null)
    const spawnCalls = spawn.calls.length
    await h.ledger.createBrief(CONNECTION, { taskId: h.task.id, criterion: 'failed', body: BRIEF_BODY })
    assert.equal((await h.notifier.flush(CONNECTION)).configured, false)
    assert.equal(spawn.calls.length, spawnCalls, 'a removed notifier is never started')
  } finally {
    await h.dispose()
  }
})

test('flush delivers every brief that is still pending', async () => {
  const spawn = createSpawn()
  const h = await createHarness({ stored: { argv: [EXE], mode: 'stdin' }, spawn })
  try {
    const second = await h.ledger.submit(CONNECTION, {
      kind: 'wait_for_resource',
      origin: { kind: 'mcp', sessionId: 'sess_2' },
      request: { label: 'quiet server' },
      pollIntervalMs: 60_000,
    })
    await h.ledger.createBrief(CONNECTION, { taskId: second.id, criterion: 'resource-met', body: BRIEF_BODY })

    const value = await h.notifier.flush(CONNECTION)
    assert.equal(value.configured, true)
    assert.equal(value.attempted, 2)
    assert.equal(value.delivered, 2)
    assert.equal(value.failed, 0)
    assert.equal(spawn.calls.length, 2)
    assert.equal((await h.deliveries()).length, 2)

    const again = await h.notifier.flush(CONNECTION)
    assert.equal(again.delivered, 0)
    assert.equal(again.skipped, 2)
    assert.equal(spawn.calls.length, 2, 'a delivered brief is not sent twice')
  } finally {
    await h.dispose()
  }
})

test('the watcher hands a new brief to the configured notifier', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-notify-watcher-'))
  const clock = { at: 2_000_000 }
  const sink = createTimerSink()
  const spawn = createSpawn()
  const store = {
    connection: (ref) => (ref === CONNECTION ? { id: CONNECTION, name: 'alpha', enabled: true, subInstances: [] } : undefined),
    snapshot: () => ({ connections: [{ id: CONNECTION, name: 'alpha' }], watch: { notifier: { argv: [EXE], mode: 'stdin' } } }),
  }
  const manager = {
    ctx: { get: () => undefined },
    runtimes: new Map(),
    connectionRef: (ref) => ref ?? CONNECTION,
    runtimeKeyFor: () => `rt_${CONNECTION}`,
    emit() {},
    async probeResources() {
      return { ok: true, metrics: { load1: 0.2 } }
    },
    async runSampleScript() {
      return { state: 'succeeded', output: '{"state":"running","summary":"3 of 8 corners"}\n' }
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
  // The watcher owns its ledger, so the notifier is bound to that one.
  watcher.notifier = createBriefNotifier({
    ledger: watcher.ledger,
    store,
    log: () => {},
    spawnProcess: spawn.spawnProcess,
    setTimer: sink.setTimer,
    clearTimer: sink.clearTimer,
  })
  try {
    await watcher.start()
    const submitted = await watcher.submit({
      connection: CONNECTION,
      kind: 'wait_for_resource',
      origin: { kind: 'mcp', sessionId: 'sess_1' },
      pollIntervalMs: 10_000,
      request: { predicate: { metric: 'load1', op: '<', value: 4 }, requiredConsecutive: 1, label: 'quiet server' },
    })
    assert.equal(submitted.ok, true)
    clock.at += 10_000
    await watcher.scheduler.tick()

    let deliveries = []
    for (let attempt = 0; attempt < 50 && deliveries.length === 0; attempt += 1) {
      deliveries = (await watcher.ledger.snapshot(CONNECTION)).deliveries
      if (deliveries.length === 0) await new Promise((resolve) => setImmediate(resolve))
    }
    assert.equal(deliveries.length, 1, 'the brief event reached the notifier')
    assert.equal(deliveries[0].channel, NOTIFIER_CHANNEL)
    assert.equal(deliveries[0].outcome, 'ok')
    assert.equal(spawn.calls.length, 1)
    const payload = JSON.parse(spawn.calls[0].stdin.chunks.join(''))
    assert.match(payload.body, /the server resource condition held/)
    assert.equal(watcher.notifierStatus().configured, true)
  } finally {
    await watcher.dispose()
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('the notifier tool needs the admin scope', async () => {
  const { server, manager } = createFakeServer()
  try {
    const init = await initialize(server)
    await manager.store.update({ mcp: { scope: 'standard' } })
    const refused = await server.dispatch(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'vbridge_task_notify', arguments: { action: 'show' } } },
      init.session,
      'test-key',
      {},
    )
    assert.equal(refused.response.error.code, -32602)
    assert.match(refused.response.error.message, /admin scope/)

    await manager.store.update({ mcp: { scope: 'admin' } })
    const allowed = await server.dispatch(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'vbridge_task_notify', arguments: { action: 'show' } } },
      init.session,
      'test-key',
      {},
    )
    // The scope gate passed; this fake manager has no watcher, so the tool is not offered.
    assert.equal(allowed.response.error.code, -32602)
    assert.match(allowed.response.error.message, /needs the task watcher/)
  } finally {
    server.dispose()
  }
})
