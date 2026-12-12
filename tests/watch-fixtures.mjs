import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { TaskLedger } from '../lib/watch/ledger.js'
import { WatchScheduler } from '../lib/watch/scheduler.js'

/** Records timers instead of arming them, so a test never sleeps. */
export function createTimerSink() {
  const timers = []
  return {
    timers,
    setTimer(fn, ms) {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer(timer) {
      if (timer) timer.cleared = true
    },
    pending() {
      return timers.filter((timer) => !timer.cleared)
    },
    async run() {
      const due = timers.splice(0, timers.length)
      await Promise.all(due.filter((timer) => !timer.cleared).map((timer) => timer.fn()))
    },
  }
}

/**
 * A ledger on a temporary directory with an injected clock and timers, so a
 * test never sleeps and never waits for a real debounce.
 */
export async function createLedgerHarness(connectionId = 'conn_a') {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-'))
  const clock = { at: 1_000_000 }
  const sink = createTimerSink()
  const ledger = new TaskLedger({
    dataDir: dir,
    now: () => clock.at,
    setTimer: sink.setTimer,
    clearTimer: sink.clearTimer,
  })
  const ledgerFile = path.join(dir, 'tasks', `${connectionId}.json`)
  return {
    dir,
    clock,
    timers: sink.timers,
    ledger,
    connectionId,
    ledgerFile,
    async readFile() {
      return JSON.parse(await fsp.readFile(ledgerFile, 'utf8'))
    },
    async writeFile(value) {
      await fsp.mkdir(path.dirname(ledgerFile), { recursive: true })
      await fsp.writeFile(ledgerFile, typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
    },
    async runTimers() {
      await sink.run()
    },
    async dispose() {
      await ledger.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}

/**
 * A scheduler over such a ledger. The scheduler keeps its own timer sink so a
 * test can assert exactly which timer is armed.
 */
export async function createSchedulerHarness({
  sample,
  context,
  connections = () => [],
  maxConcurrent,
  maxPerConnection,
  log,
  connectionId = 'conn_a',
} = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-sched-'))
  const clock = { at: 1_000_000 }
  const ledgerSink = createTimerSink()
  const schedulerSink = createTimerSink()
  const ledger = new TaskLedger({
    dataDir: dir,
    now: () => clock.at,
    setTimer: ledgerSink.setTimer,
    clearTimer: ledgerSink.clearTimer,
  })
  const events = []
  const scheduler = new WatchScheduler({
    ledger,
    sample,
    context,
    connections,
    log,
    notify: (event) => events.push(event),
    now: () => clock.at,
    setTimer: schedulerSink.setTimer,
    clearTimer: schedulerSink.clearTimer,
    ...(maxConcurrent === undefined ? {} : { maxConcurrent }),
    ...(maxPerConnection === undefined ? {} : { maxPerConnection }),
  })
  return {
    dir,
    clock,
    ledger,
    scheduler,
    events,
    connectionId,
    armed: () => schedulerSink.pending(),
    async runTimers() {
      await schedulerSink.run()
      await ledgerSink.run()
    },
    async dispose() {
      scheduler.dispose()
      await ledger.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}
