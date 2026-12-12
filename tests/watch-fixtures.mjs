import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { TaskLedger } from '../lib/watch/ledger.js'

/**
 * A ledger on a temporary directory with an injected clock and timers, so a
 * test never sleeps and never waits for a real debounce.
 */
export async function createLedgerHarness(connectionId = 'conn_a') {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-'))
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
  const ledgerFile = path.join(dir, 'tasks', `${connectionId}.json`)
  return {
    dir,
    clock,
    timers,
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
      const due = timers.splice(0, timers.length)
      await Promise.all(due.filter((timer) => !timer.cleared).map((timer) => timer.fn()))
    },
    async dispose() {
      await ledger.dispose()
      await fsp.rm(dir, { recursive: true, force: true })
    },
  }
}
