import assert from 'node:assert/strict'
import test from 'node:test'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSessionWaker, RESUME_INSTRUCTION, WAKE_CHANNEL, WAKE_SOURCE_KIND, wakeText } from '../lib/watch/wake.js'
import { createTaskWatcher } from '../lib/watch/index.js'
import { createLedgerHarness, createTimerSink } from './watch-fixtures.mjs'

const CONNECTION = 'conn_a'
const SESSION = 'sess_1'
const ORIGIN = { kind: 'dsh', agentId: 'agent_1', sessionId: SESSION }

const BRIEF_BODY = [
  'Task task_1 is satisfied: the watched simulation finished.',
  'Connection: conn_a',
  'Summary: all 8 corners converged',
  'The watch has stopped; this task takes no further samples.',
].join('\n')

function createAgent({ id = 'agent_1', sessionId = SESSION, headerDepth = 0, subagentDepth = 0, followup } = {}) {
  return {
    id,
    session: { id: sessionId, header: { delegationDepth: headerDepth } },
    options: { subagentDepth },
    followup: followup ?? (() => {}),
  }
}

function createMessageFactory(messages = []) {
  return async () => ({
    createUserMessage(input) {
      const message = { id: `msg_${messages.length + 1}`, role: 'user', ...input }
      messages.push(message)
      return message
    },
  })
}

function ctxOf(services = {}) {
  return { get: (name) => services[name] }
}

/** A real ledger with one dsh-origin task and one pending brief. */
async function createHarness({ ctx = ctxOf(), loadMessageFactory, origin = ORIGIN, body = BRIEF_BODY } = {}) {
  const h = await createLedgerHarness(CONNECTION)
  const task = await h.ledger.submit(CONNECTION, {
    kind: 'wait_for_simulation',
    origin,
    request: { label: 'corner sweep', criteria: ['finished', 'failed'] },
    pollIntervalMs: 60_000,
  })
  const brief = await h.ledger.createBrief(CONNECTION, { taskId: task.id, criterion: 'finished', body })
  const waker = createSessionWaker({ ctx, ledger: h.ledger, log: () => {}, loadMessageFactory })
  return {
    ...h,
    task,
    brief,
    waker,
    event: { type: 'brief', connectionId: CONNECTION, taskId: task.id, brief },
    async deliver() {
      return waker.deliver(CONNECTION, { type: 'brief', connectionId: CONNECTION, taskId: task.id, brief })
    },
    async deliveries() {
      return (await h.ledger.snapshot(CONNECTION)).deliveries
    },
    async briefState() {
      return (await h.ledger.briefs(CONNECTION, task.id))[0]
    },
  }
}

test('a live agent is woken with the brief and the fixed resume instruction', async () => {
  const messages = []
  const followups = []
  const agent = createAgent({ followup: (message) => followups.push(message) })
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: (id) => (id === SESSION ? agent : undefined), withoutInitiator: (op) => op() },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(messages),
  })
  try {
    const result = await h.deliver()
    assert.equal(result.delivered, true)
    assert.equal(result.outcome, 'ok')
    assert.equal(result.target, SESSION)
    assert.equal(followups.length, 1)
    const text = followups[0].content[0].text
    assert.ok(text.includes(BRIEF_BODY), 'the wake carries the brief body')
    assert.ok(text.endsWith(RESUME_INSTRUCTION), 'the wake ends with the fixed resume instruction')
    assert.equal(followups[0].source.kind, WAKE_SOURCE_KIND)
    assert.deepEqual(await h.deliveries(), [
      { briefId: h.brief.id, channel: WAKE_CHANNEL, target: SESSION, at: h.clock.at, outcome: 'ok', error: '' },
    ])
    const brief = await h.briefState()
    assert.equal(brief.state, 'pending', 'a woken brief stays claimable until it is acked')
    assert.equal(brief.attempts, 0)
  } finally {
    await h.dispose()
  }
})

test('a session with no live agent is activated through the session controller', async () => {
  const resolved = []
  const agent = createAgent({ followup: () => {} })
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: () => undefined },
      sessionController: {
        async resolveAgent(sessionId) {
          resolved.push(sessionId)
          return { agent }
        },
      },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const result = await h.deliver()
    assert.deepEqual(resolved, [SESSION])
    assert.equal(result.outcome, 'ok')
    assert.equal(result.target, SESSION)
  } finally {
    await h.dispose()
  }
})

test('a delegated session and an archived session are refused', async () => {
  const followups = []
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: () => createAgent({ headerDepth: 1, followup: (message) => followups.push(message) }) },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const result = await h.deliver()
    assert.equal(result.delivered, false)
    assert.equal(result.outcome, 'refused')
    assert.match(result.error, /delegated session/)
    assert.equal(followups.length, 0, 'a refused target is never woken')
    assert.equal((await h.briefState()).state, 'pending')
  } finally {
    await h.dispose()
  }

  const activated = []
  const archived = await createHarness({
    ctx: ctxOf({
      agents: { get: () => undefined },
      sessionController: {
        async resolveAgent(sessionId) {
          activated.push(sessionId)
          return { agent: createAgent() }
        },
      },
      workspaceRegistry: { archivedSessionIds: [SESSION] },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const result = await archived.deliver()
    assert.equal(result.outcome, 'refused')
    assert.match(result.error, /archived/)
    assert.deepEqual(activated, [], 'an archived session is never resumed')
    assert.equal((await archived.briefState()).state, 'pending')
  } finally {
    await archived.dispose()
  }
})

test('a subagent target resolves to its tree root', async () => {
  const followups = []
  const root = createAgent({ id: 'agent_root', sessionId: 'sess_root', followup: (message) => followups.push(message) })
  const sub = createAgent({ id: 'agent_sub', sessionId: 'sess_sub', subagentDepth: 1, followup: () => followups.push('sub') })
  const rooted = []
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: (id) => (id === SESSION ? sub : undefined) },
      subagents: {
        rootOf(agent) {
          rooted.push(agent.id)
          return root
        },
      },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const result = await h.deliver()
    assert.deepEqual(rooted, ['agent_sub'])
    assert.equal(result.outcome, 'ok')
    assert.equal(result.target, 'sess_root')
    assert.equal(followups.length, 1, 'only the tree root is woken')
    assert.equal((await h.deliveries())[0].target, 'sess_root')
  } finally {
    await h.dispose()
  }
})

test('a missing optional service degrades to a claimable brief and never throws', async () => {
  const h = await createHarness({ ctx: ctxOf({}), loadMessageFactory: createMessageFactory() })
  try {
    const result = await h.deliver()
    assert.equal(result.delivered, false)
    assert.equal(result.outcome, 'unavailable')
    assert.match(result.error, /agents service is unavailable/)
    const [delivery] = await h.deliveries()
    assert.equal(delivery.outcome, 'unavailable')
    const brief = await h.briefState()
    assert.equal(brief.state, 'pending')
    assert.equal(brief.attempts, 1)
    assert.match(brief.lastFailure, /agents service is unavailable/)
    const claimed = await h.ledger.claim(CONNECTION, {})
    assert.equal(claimed.length, 1, 'the pull fallback still reaches the brief')
  } finally {
    await h.dispose()
  }
})

test('a failed session flush records a delivery failure and keeps the brief pending', async () => {
  const followups = []
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: () => createAgent({ followup: (message) => followups.push(message) }) },
      sessions: { flush: async () => false },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const result = await h.deliver()
    assert.equal(followups.length, 1, 'the turn was queued before persistence was asked')
    assert.equal(result.delivered, false)
    assert.equal(result.outcome, 'error')
    assert.match(result.error, /did not acknowledge/)
    const brief = await h.briefState()
    assert.equal(brief.state, 'pending')
    assert.equal(brief.attempts, 1)
  } finally {
    await h.dispose()
  }

  const throwing = await createHarness({
    ctx: ctxOf({
      agents: { get: () => createAgent() },
      sessions: {
        async flush() {
          throw new Error('session store is offline')
        },
      },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const result = await throwing.deliver()
    assert.equal(result.outcome, 'error')
    assert.match(result.error, /session store is offline/)
    assert.equal((await throwing.briefState()).state, 'pending')
  } finally {
    await throwing.dispose()
  }
})

test('one wake per brief: an ok delivery is never sent again', async () => {
  const followups = []
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: () => createAgent({ followup: (message) => followups.push(message) }) },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    assert.equal((await h.deliver()).delivered, true)
    const again = await h.deliver()
    assert.equal(again.delivered, false)
    assert.equal(again.reason, 'already delivered')
    assert.equal(followups.length, 1)
    assert.equal((await h.deliveries()).length, 1)
  } finally {
    await h.dispose()
  }
})

test('a brief that is not pending, or a watch another channel submitted, is left alone', async () => {
  const followups = []
  const h = await createHarness({
    ctx: ctxOf({
      agents: { get: () => createAgent({ followup: (message) => followups.push(message) }) },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
  })
  try {
    const [claimed] = await h.ledger.claim(CONNECTION, {})
    assert.equal((await h.deliver()).reason, 'brief is leased')
    assert.equal(followups.length, 0)
    await h.ledger.ack(CONNECTION, { briefId: claimed.briefId, leaseId: claimed.leaseId })
    assert.equal((await h.deliver()).reason, 'brief is acked')
    assert.equal((await h.deliveries()).length, 0, 'a skipped brief records no delivery attempt')
  } finally {
    await h.dispose()
  }

  const foreign = await createHarness({
    ctx: ctxOf({
      agents: { get: () => createAgent({ followup: () => {} }) },
      sessions: { flush: async () => true },
    }),
    loadMessageFactory: createMessageFactory(),
    origin: { kind: 'mcp', sessionId: SESSION, client: 'other' },
  })
  try {
    const result = await foreign.deliver()
    assert.equal(result.delivered, false)
    assert.equal(result.reason, 'not a DSH session')
    assert.equal((await foreign.deliveries()).length, 0)
  } finally {
    await foreign.dispose()
  }
})

test('the wake runs without an initiating agent and no DSH package loads at module load', async () => {
  const source = await fsp.readFile(fileURLToPath(new URL('../lib/watch/wake.js', import.meta.url)), 'utf8')
  assert.equal(/^\s*import\s[^\n]*['"]@deepseek-ai/m.test(source), false, 'no static DSH import')
  assert.match(source, /await import\('@deepseek-ai\/dsh-llm'\)/, 'the message factory is imported lazily')

  let wrapped = 0
  const h = await createHarness({
    ctx: ctxOf({
      agents: {
        get: () => createAgent(),
        withoutInitiator(op) {
          wrapped += 1
          return op()
        },
      },
      sessions: { flush: async () => true },
    }),
  })
  try {
    // No injected factory: the lazy import runs and fails in this checkout.
    const result = await h.deliver()
    assert.equal(wrapped, 1, 'the delivery ran inside the without-initiator wrapper')
    assert.equal(typeof result.delivered, 'boolean')
    const [delivery] = await h.deliveries()
    assert.equal(delivery.channel, WAKE_CHANNEL)
    assert.equal((await h.briefState()).state, 'pending')
  } finally {
    await h.dispose()
  }
})

test('the watcher wakes the submitting session when a sample produces a brief', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-wake-'))
  const clock = { at: 2_000_000 }
  const sink = createTimerSink()
  const followups = []
  const agent = createAgent({ followup: (message) => followups.push(message) })
  const store = {
    connection: (ref) => (ref === CONNECTION ? { id: CONNECTION, name: 'alpha', enabled: true, subInstances: [] } : undefined),
    snapshot: () => ({ connections: [{ id: CONNECTION, name: 'alpha' }], defaultConnection: CONNECTION }),
  }
  const manager = {
    ctx: ctxOf({
      agents: { get: (id) => (id === SESSION ? agent : undefined), withoutInitiator: (op) => op() },
      sessions: { flush: async () => true },
    }),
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
  // The watcher owns its ledger, so the injected waker is bound to that one.
  watcher.waker = createSessionWaker({
    ctx: manager.ctx,
    ledger: watcher.ledger,
    log: () => {},
    loadMessageFactory: createMessageFactory(),
  })
  try {
    await watcher.start()
    const submitted = await watcher.submit({
      connection: CONNECTION,
      kind: 'wait_for_resource',
      origin: ORIGIN,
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
    assert.equal(deliveries.length, 1, 'the brief event woke the session')
    assert.equal(deliveries[0].outcome, 'ok')
    assert.equal(deliveries[0].target, SESSION)
    assert.equal(followups.length, 1)
    const text = followups[0].content[0].text
    assert.match(text, /the server resource condition held/)
    assert.ok(text.endsWith(RESUME_INSTRUCTION))
    assert.equal(wakeText({ body: 'x' }).endsWith(RESUME_INSTRUCTION), true)
  } finally {
    await watcher.dispose()
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
