import assert from 'node:assert/strict'
import test from 'node:test'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { registerTools } from '../lib/tools.js'
import { createTaskWatcher } from '../lib/watch/index.js'
import { createTimerSink } from './watch-fixtures.mjs'

const SUBMIT = 'virtuoso_bridge_watch_submit'
const LIST = 'virtuoso_bridge_watch_list'
const STATUS = 'virtuoso_bridge_watch_status'
const CANCEL = 'virtuoso_bridge_watch_cancel'
const BRIEFS = 'virtuoso_bridge_watch_briefs'
const ACK = 'virtuoso_bridge_watch_ack'
const SWEEP = 'virtuoso_bridge_watch_sweep'
const NOTIFY = 'virtuoso_bridge_watch_notify'
const WATCH_TOOLS = [SUBMIT, LIST, STATUS, CANCEL, BRIEFS, ACK, SWEEP, NOTIFY]

const EXEC = { agent: { id: 'agent_1', session: { id: 'sess_1' } } }
const ALPHA = { id: 'conn_a', name: 'alpha', enabled: true, subInstances: [] }
const BETA = { id: 'conn_b', name: 'beta', enabled: true, subInstances: [] }

const RUNNING = '{"state":"running","summary":"3 of 8 corners"}\n'
const FINISHED = '{"state":"finished","summary":"all 8 corners converged"}\n'

function createStore(connections, defaultConnection = '') {
  return {
    connection(ref) {
      if (!ref) return undefined
      const wanted = String(ref)
      return connections.find((item) => item.id === wanted) ?? connections.find((item) => item.name === wanted)
    },
    snapshot() {
      return { connections: connections.map((item) => ({ ...item })), defaultConnection }
    },
  }
}

/**
 * A real watcher (real ledger, real scheduler) over a temporary directory, with
 * the bridge manager stubbed to the two things a sample needs: the resource
 * probe and the checker runner. Timers and the clock are injected, so a test
 * drives ticks instead of sleeping.
 */
async function createHarness({ connections = [ALPHA], defaultConnection = '', probe, checker, host, settings } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-tools-'))
  const workspace = path.join(dir, 'workspace')
  await fsp.mkdir(workspace, { recursive: true })
  const clock = { at: 1_000_000 }
  const sink = createTimerSink()
  const store = createStore(connections, defaultConnection)
  if (settings) {
    const snapshot = store.snapshot
    store.snapshot = () => ({ ...snapshot(), ...settings })
    store.onChange = fn => { settings.changed = fn }
  }
  const probes = []
  const runs = []
  const manager = {
    ctx: host,
    ready: Promise.resolve(),
    setup: {},
    runtimes: new Map(),
    connectionRef(ref) {
      if (ref) {
        const runtime = this.runtimes.get(String(ref))
        return runtime ? runtime.connectionId : ref
      }
      const settings = store.snapshot()
      if (settings.defaultConnection && store.connection(settings.defaultConnection)) return settings.defaultConnection
      if (settings.connections.length === 1) return settings.connections[0].id
      if (!settings.connections.length) throw new Error('no server connection is configured; add one in the Virtuoso Bridge settings')
      throw new Error(`connection is required; choose one of ${settings.connections.map((item) => item.name).join(', ')}`)
    },
    runtimeKeyFor(connection, sub) {
      return sub ? `rt_${connection.id}_${sub.id}` : `rt_${connection.id}`
    },
    emit() {},
    async probeResources(connectionId, options) {
      probes.push({ connectionId, ...options })
      return probe ? probe(connectionId, options) : { ok: true, metrics: { load1: 0.2 } }
    },
    async runSampleScript(options) {
      runs.push(options)
      return { state: 'succeeded', output: checker ? checker(options) : RUNNING }
    },
  }
  manager.watcher = createTaskWatcher({
    manager,
    store,
    dataDir: dir,
    log: () => {},
    now: () => clock.at,
    setTimer: sink.setTimer,
    clearTimer: sink.clearTimer,
  })
  await manager.watcher.start()

  const registrations = []
  const promptSections = []
  const ctx = {
    tools: {
      register(definition) {
        registrations.push(definition)
        return () => {}
      },
    },
    on() {
      return () => {}
    },
    get(name) {
      if (name === 'systemPrompt') {
        return {
          section(definition) {
            promptSections.push(definition)
            return () => {}
          },
        }
      }
      if (name === 'sandboxPolicy') return { resolve: () => ({ mode: 'danger-full-access' }) }
      if (name === 'workingDirectory') return { ensure: async () => workspace }
      return undefined
    },
  }
  const tools = registerTools({ exposure: 'full', ctx, manager, log: () => {} })

  return {
    dir,
    clock,
    connections,
    manager,
    watcher: manager.watcher,
    probes,
    runs,
    registrations,
    promptSections,
    workspace,
    async call(name, args = {}, exec = EXEC) {
      const definition = registrations.find((item) => item.name === name)
      assert.ok(definition, `${name} is registered`)
      const value = await definition.execute(args, exec)
      return { value, text: definition.output.render(args, value)[0].text }
    },
    async tick() {
      await manager.watcher.scheduler.tick()
    },
    async dispose() {
      tools.dispose()
      await manager.watcher.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

function goalHost() {
  const goal = { id: 'goal', revision: 3, phase: 'active', activation: 'armed', roundsStarted: 1, maxGoalRounds: 5 }
  const calls = []
  const services = {
    agents: { get: id => id === 'sess_1' ? EXEC.agent : undefined },
    goals: {
      get: () => goal,
      disarm() { calls.push('hold'); goal.activation = 'disarmed' },
      resume(agent, ref) { calls.push(ref); goal.activation = 'armed'; goal.revision++ },
    },
  }
  return { get: key => key === 'goals' ? new Proxy(services.goals, {}) : services[key], goal, calls, services }
}

const resourceWatch = { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<=', value: 2 } }

test('dashboard marks only simulation watches that use a bridge connection', async t => {
  const h = await createHarness()
  t.after(() => h.dispose())
  await h.call(SUBMIT, resourceWatch)
  for (const connect of [true, false]) {
    await h.call(SUBMIT, { kind: 'wait_for_simulation', label: connect ? 'connected' : 'local', code: 'print(1)', connect })
  }
  const rows = h.watcher.stateTasks({ includeOrigin: true })
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.filter(row => row.usesBridge).map(row => row.label), ['connected'])
})

test('active session watches remain navigable past the dashboard connection cap', async t => {
  const h = await createHarness()
  t.after(() => h.dispose())
  for (let i = 0; i < 21; i++) await h.call(SUBMIT, resourceWatch)
  assert.equal(h.watcher.stateTasks({ includeOrigin: true }).length, 21)
  assert.equal(h.watcher.stateTasks().length, 20)
})

test('goal hold is on by default, scoped to the origin and released on last cancel or live opt-out', async t => {
  const host = goalHost()
  const settings = {}
  const h = await createHarness({ host, settings })
  t.after(() => h.dispose())
  const first = await h.call(SUBMIT, resourceWatch)
  assert.deepEqual(host.calls, ['hold'])
  settings.blockGoalWhileWatching = true
  settings.changed()
  const second = await h.call(SUBMIT, resourceWatch)
  await h.watcher.submit({ ...resourceWatch, request: resourceWatch, origin: { kind: 'mcp', sessionId: 'sess_1' } })
  await h.call(CANCEL, { task: first.value.task.id })
  assert.deepEqual(host.calls, ['hold'])
  await h.call(CANCEL, { task: second.value.task.id })
  assert.deepEqual(host.calls, ['hold', { id: 'goal', revision: 3 }])
  await h.call(SUBMIT, resourceWatch)
  settings.blockGoalWhileWatching = false
  settings.changed()
  assert.deepEqual(host.calls.slice(2), ['hold', { id: 'goal', revision: 4 }])
})

test('terminal brief still wakes the session before the goal hold is released', async t => {
  const host = goalHost()
  const h = await createHarness({ host, settings: { blockGoalWhileWatching: true } })
  t.after(() => h.dispose())
  h.watcher.waker = { async deliver() { host.calls.push('wake') } }
  await h.call(SUBMIT, { ...resourceWatch, requiredConsecutive: 1 })
  h.clock.at += 60_000
  await h.tick()
  await h.watcher.stateTimer.fn()
  assert.deepEqual(host.calls, ['hold', 'wake', { id: 'goal', revision: 3 }])
})

test('watch release never rearms a changed goal or one already disarmed by DSH', async t => {
  const host = goalHost()
  const h = await createHarness({ host, settings: { blockGoalWhileWatching: true } })
  t.after(() => h.dispose())
  const first = await h.call(SUBMIT, resourceWatch)
  host.goal.revision++
  await h.call(CANCEL, { task: first.value.task.id })
  const second = await h.call(SUBMIT, resourceWatch)
  await h.call(CANCEL, { task: second.value.task.id })
  assert.deepEqual(host.calls, ['hold'])
})

test('a resource watch is stored and the answer says it is being watched', async () => {
  const h = await createHarness()
  try {
    const { value, text } = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      label: 'wait for the scratch disk',
      predicate: { metric: 'diskFreeBytes', path: '/scratch', op: '>=', value: 10_000_000_000 },
      pollIntervalMs: 30_000,
    })
    assert.equal(value.ok, true)
    assert.equal(value.connectionId, 'conn_a')
    assert.equal(value.task.kind, 'wait_for_resource')
    assert.equal(value.task.state, 'watching')
    assert.equal(value.task.pollIntervalMs, 30_000)
    assert.equal(value.task.nextSampleAt, h.clock.at + 30_000)
    assert.equal(value.task.requiredConsecutive, 2)
    assert.equal(value.task.origin.kind, 'dsh')
    assert.equal(value.task.origin.sessionId, 'sess_1')
    assert.match(text, /watching/)
    assert.match(text, /diskFreeBytes on \/scratch >= 10000000000/)
    assert.match(text, /"wait for the scratch disk"/)
    assert.equal((await h.watcher.ledger.list('conn_a')).length, 1)
  } finally {
    await h.dispose()
  }
})

test('a poll interval below the floor is raised rather than rejected', async () => {
  const h = await createHarness()
  try {
    const { value } = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 4 },
      pollIntervalMs: 250,
    })
    assert.equal(value.ok, true)
    assert.equal(value.task.pollIntervalMs, 10_000)
  } finally {
    await h.dispose()
  }
})

test('a malformed predicate is refused and nothing is stored', async () => {
  const h = await createHarness()
  try {
    const { value, text } = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      predicate: { metric: 'diskFreeBytes', op: '>=', value: 1 },
    })
    assert.equal(value.ok, false)
    assert.match(value.error.message, /needs an absolute path/)
    assert.match(text, /^FAILED: /)
    assert.deepEqual(await h.watcher.ledger.list('conn_a'), [])
  } finally {
    await h.dispose()
  }
})

test('an unknown kind and a disabled connection are refused', async () => {
  const h = await createHarness({ connections: [ALPHA, { ...BETA, enabled: false }] })
  try {
    const kind = await h.call(SUBMIT, { kind: 'wait_for_a_promotion', connection: 'alpha' })
    assert.equal(kind.value.ok, false)
    assert.match(kind.value.error.message, /unknown watch kind/)
    const disabled = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      connection: 'beta',
      predicate: { metric: 'load1', op: '<', value: 4 },
    })
    assert.equal(disabled.value.ok, false)
    assert.match(disabled.value.error.message, /is disabled/)
    assert.deepEqual(await h.watcher.ledger.list('conn_b'), [])
  } finally {
    await h.dispose()
  }
})

test('a checker that breaks the contract stores nothing and returns its tail', async () => {
  const h = await createHarness({ checker: () => 'Traceback (most recent call last)\nsimulation finished\n' })
  try {
    const { value, text } = await h.call(SUBMIT, { kind: 'wait_for_simulation', code: 'print(1)' })
    assert.equal(value.ok, false)
    assert.match(value.error, /not JSON/)
    assert.match(value.tail, /simulation finished/)
    assert.match(text, /^FAILED: /)
    assert.match(text, /Checker output tail/)
    assert.deepEqual(await h.watcher.ledger.list('conn_a'), [])
    assert.deepEqual(await h.watcher.ledger.briefs('conn_a'), [])
  } finally {
    await h.dispose()
  }
})

test('a checker that already reports a terminal state hands over the brief at once', async () => {
  const h = await createHarness({ checker: () => FINISHED })
  try {
    const { value, text } = await h.call(SUBMIT, {
      kind: 'wait_for_simulation',
      code: 'print(1)',
      label: 'corner sweep',
      pollIntervalMs: 30_000,
    })
    assert.equal(value.ok, true)
    assert.equal(value.task.state, 'satisfied')
    assert.equal(value.status.state, 'finished')
    assert.equal(value.brief.criterion, 'finished')
    assert.match(text, /already satisfied \(finished\)/)
    assert.match(text, /all 8 corners converged/)
  } finally {
    await h.dispose()
  }
})

test('a checker file resolves against the Session working directory and runs locally', async () => {
  const h = await createHarness()
  try {
    await fsp.writeFile(path.join(h.workspace, 'checker.py'), 'print(1)\n', 'utf8')
    const { value } = await h.call(SUBMIT, { kind: 'wait_for_simulation', path: 'checker.py' })
    assert.equal(value.ok, true)
    const expected = path.join(h.workspace, 'checker.py')
    assert.equal(value.task.request.filePath, expected)
    assert.equal(h.runs.length, 1)
    assert.equal(h.runs[0].filePath, expected)
    assert.equal(h.runs[0].local, true)
    assert.equal(h.runs[0].connect, false)
    assert.equal(h.runs[0].sessionId, 'watch:conn_a')
  } finally {
    await h.dispose()
  }
})

test('code and path together are refused', async () => {
  const h = await createHarness()
  try {
    const { value } = await h.call(SUBMIT, { kind: 'wait_for_simulation', code: 'print(1)', path: 'checker.py' })
    assert.equal(value.ok, false)
    assert.match(value.error.message, /either code or path/)
  } finally {
    await h.dispose()
  }
})

test('list is scoped to one connection, filters by state and defaults to the default connection', async () => {
  const h = await createHarness({ connections: [ALPHA, BETA], defaultConnection: 'conn_b' })
  try {
    await h.call(SUBMIT, { kind: 'wait_for_resource', connection: 'alpha', predicate: { metric: 'load1', op: '<', value: 4 } })
    const beta = await h.call(SUBMIT, { kind: 'wait_for_resource', predicate: { metric: 'load1', op: '<', value: 4 } })
    assert.equal(beta.value.connectionId, 'conn_b')

    const all = await h.call(LIST, {})
    assert.equal(all.value.connectionId, 'conn_b')
    assert.equal(all.value.tasks.length, 1)
    assert.match(all.text, /1 watch task\(s\) on conn_b/)

    const alpha = await h.call(LIST, { connection: 'conn_a' })
    assert.equal(alpha.value.tasks.length, 1)
    assert.equal(alpha.value.tasks[0].connectionId, 'conn_a')
    assert.ok(!alpha.text.includes('conn_b'))

    const cancelled = await h.call(LIST, { connection: 'conn_a', state: 'cancelled' })
    assert.deepEqual(cancelled.value.tasks, [])
    assert.match(cancelled.text, /0 watch task\(s\) on conn_a/)
  } finally {
    await h.dispose()
  }
})

test('without a default connection an ambiguous call is refused, not guessed', async () => {
  const h = await createHarness({ connections: [ALPHA, BETA] })
  try {
    const { value } = await h.call(LIST, {})
    assert.equal(value.ok, false)
    assert.match(value.error.message, /connection is required; choose one of alpha, beta/)
  } finally {
    await h.dispose()
  }
})

test('same-tick resource watches share one probe and retry together on the next tick', async () => {
  let failed = true
  const h = await createHarness({ probe: () => failed ? { ok: false, error: 'offline' } : { ok: true, metrics: { load1: 1, load5: 3 } } })
  try {
    const ids = []
    for (const metric of ['load1', 'load5']) {
      const submitted = await h.call(SUBMIT, { kind: 'wait_for_resource', predicate: { metric, op: '<', value: 2 } })
      ids.push(submitted.value.task.id)
    }
    h.clock.at += 60_000
    await h.tick()
    assert.equal(h.probes.length, 1)
    failed = false
    h.clock.at += 60_000
    await h.tick()
    assert.equal(h.probes.length, 2)
    for (const [index, task] of ids.entries()) {
      const { value } = await h.call(STATUS, { task })
      assert.deepEqual(value.task.samples.map(s => s.ok), [false, true])
      assert.equal(value.task.consecutive, 1 - index)
    }
  } finally {
    await h.dispose()
  }
})

test('status explains why a watch has not fired yet', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.9 } }) })
  try {
    const submitted = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 0.1 },
    })
    h.clock.at += 60_000
    await h.tick()

    const { value, text } = await h.call(STATUS, { task: submitted.value.task.id })
    assert.equal(value.ok, true)
    assert.equal(value.task.samples.length, 1)
    assert.equal(value.task.samples[0].ok, true)
    assert.equal(value.task.consecutive, 0)
    assert.deepEqual(value.briefs, [])
    assert.match(text, /samples: 1/)
    assert.deepEqual(h.probes, [{ connectionId: 'conn_a', paths: [], timeoutSec: 20 }])

    const unknown = await h.call(STATUS, { task: 'task_missing' })
    assert.equal(unknown.value.ok, false)
    assert.match(unknown.value.error.message, /unknown task task_missing/)
  } finally {
    await h.dispose()
  }
})

test('a satisfied watch is claimed once and only the right lease acks it', async () => {
  const h = await createHarness({ probe: () => ({ ok: true, metrics: { load1: 0.1 } }) })
  try {
    const submitted = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 4 },
      requiredConsecutive: 1,
    })
    h.clock.at += 60_000
    await h.tick()

    const claimed = await h.call(BRIEFS, {})
    assert.equal(claimed.value.ok, true)
    assert.equal(claimed.value.briefs.length, 1)
    const brief = claimed.value.briefs[0]
    assert.equal(brief.taskId, submitted.value.task.id)
    assert.equal(brief.criterion, 'resource-met')
    assert.match(claimed.text, new RegExp(`brief ${brief.briefId} for ${brief.taskId}`))
    assert.match(claimed.text, /load1 = 0\.1/)

    // A second claimer cannot take a leased brief.
    const again = await h.call(BRIEFS, {})
    assert.deepEqual(again.value.briefs, [])
    assert.match(again.text, /no pending brief on conn_a/)

    const wrong = await h.call(ACK, { brief: brief.briefId, lease: 'lease_nope' })
    assert.equal(wrong.value.ok, false)
    assert.match(wrong.text, /^FAILED: lease mismatch/)

    const acked = await h.call(ACK, { brief: brief.briefId, lease: brief.leaseId })
    assert.equal(acked.value.ok, true)
    assert.equal(acked.value.brief.state, 'acked')
    assert.match(acked.text, /acked brief /)

    const task = await h.watcher.ledger.get('conn_a', submitted.value.task.id)
    assert.equal(task.state, 'delivered')
  } finally {
    await h.dispose()
  }
})

test('a cancelled watch stops sampling and never produces a brief', async () => {
  const h = await createHarness()
  try {
    const submitted = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      predicate: { metric: 'load1', op: '<', value: 4 },
    })
    const { value, text } = await h.call(CANCEL, { task: submitted.value.task.id })
    assert.equal(value.ok, true)
    assert.equal(value.task.state, 'cancelled')
    assert.match(text, /cancelled/)

    h.clock.at += 120_000
    await h.tick()
    assert.deepEqual(h.probes, [])
    assert.deepEqual((await h.call(BRIEFS, {})).value.briefs, [])

    const missing = await h.call(CANCEL, { task: 'task_missing' })
    assert.equal(missing.value.ok, false)
    assert.match(missing.value.error.message, /unknown task/)
  } finally {
    await h.dispose()
  }
})

test('sweep marks a disabled connection stale and keeps a pending brief', async () => {
  const h = await createHarness({ connections: [ALPHA, BETA], defaultConnection: 'conn_a', checker: () => FINISHED })
  try {
    const watching = await h.call(SUBMIT, {
      kind: 'wait_for_resource',
      connection: 'conn_b',
      predicate: { metric: 'load1', op: '<', value: 4 },
    })
    // A terminal first run leaves a pending brief that a sweep must never drop.
    const satisfied = await h.call(SUBMIT, { kind: 'wait_for_simulation', connection: 'conn_a', code: 'print(1)' })
    assert.equal(satisfied.value.task.state, 'satisfied')

    h.connections[1].enabled = false
    const { value, text } = await h.call(SWEEP, {})
    assert.equal(value.ok, true)
    assert.deepEqual(value.stale, [{ connectionId: 'conn_b', taskId: watching.value.task.id, reason: 'connection-disabled' }])
    assert.deepEqual(value.removed, [])
    assert.match(text, /swept: 1 stale, 0 removed/)
    assert.match(text, /stale .* on conn_b: connection-disabled/)

    const task = await h.watcher.ledger.get('conn_b', watching.value.task.id)
    assert.equal(task.state, 'stale')
    assert.equal(task.staleReason, 'connection-disabled')
    const briefs = await h.watcher.ledger.briefs('conn_a', satisfied.value.task.id)
    assert.equal(briefs.length, 1)
    assert.equal(briefs[0].state, 'pending')
  } finally {
    await h.dispose()
  }
})

test('every watch tool reports an unavailable watcher instead of failing the turn', async () => {
  const registrations = []
  const ctx = {
    tools: {
      register(definition) {
        registrations.push(definition)
        return () => {}
      },
    },
    on() {
      return () => {}
    },
    get() {
      return undefined
    },
  }
  registerTools({ exposure: 'full', ctx, manager: { ready: Promise.resolve(), setup: {} }, log: () => {} })
  const args = { kind: 'wait_for_resource', task: 'task_1', brief: 'brief_1', lease: 'lease_1' }
  for (const name of WATCH_TOOLS) {
    const definition = registrations.find((item) => item.name === name)
    assert.ok(definition, `${name} is registered`)
    const value = await definition.execute(args, EXEC)
    assert.equal(value.ok, false, name)
    assert.match(value.error.message, /the task watcher is unavailable/, name)
  }
})

test('the prompt routes analog work to the bridge skill', async () => {
  const h = await createHarness()
  try {
    const section = h.promptSections.find((item) => item.name === 'virtuoso-bridge')
    assert.ok(section.text.length <= 300)
    assert.ok(h.registrations.reduce((sum, tool) => sum + tool.description.length, 0) <= 1500)
    assert.match(section.text, /analog integrated circuit.*Virtuoso.*Spectre.*virtuoso-bridge skill/)
  } finally {
    await h.dispose()
  }
})
