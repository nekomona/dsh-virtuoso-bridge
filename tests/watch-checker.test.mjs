import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BridgeManager } from '../lib/manager.js'
import {
  CHECKER_STATES,
  MAX_CHECKER_TAIL,
  checkerStatusFrom,
  parseCheckerOutput,
  sampleSimulation,
  submitSimulationTask,
} from '../lib/watch/checker.js'
import { createLedgerHarness } from './watch-fixtures.mjs'

const status = (value) => JSON.stringify(value)

/** A started script settles on its own; poll instead of holding a wait timer. */
async function waitForSettled(manager, jobId, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const job = manager.getScript(jobId)
    if (job.state !== 'running') return job
    if (Date.now() > deadline) throw new Error(`script ${jobId} did not settle`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('the last stdout line is the checker status', () => {
  const result = parseCheckerOutput(
    `polling the log\n${status({ state: 'running', summary: '3 of 8 corners', progress: 0.375, details: 'corner 4 running' })}\n\n`,
  )
  assert.equal(result.ok, true)
  assert.deepEqual(result.status, {
    state: 'running',
    summary: '3 of 8 corners',
    progress: 0.375,
    details: 'corner 4 running',
  })
})

test('a status needs nothing beyond a state and a summary', () => {
  const result = parseCheckerOutput(status({ state: 'finished', summary: 'all corners converged' }))
  assert.equal(result.ok, true)
  assert.deepEqual(result.status, { state: 'finished', summary: 'all corners converged' })
  assert.equal(parseCheckerOutput(status({ state: 'failed', summary: 'x', progress: '12/40' })).status.progress, '12/40')
})

test('everything outside the contract is rejected with the output tail', () => {
  const cases = [
    ['no output at all', '', /printed no output/, ''],
    ['a plain text line', 'simulation finished\n', /not JSON/, 'simulation finished'],
    ['a JSON array', '[1, 2]\n', /not a JSON object/, '[1, 2]'],
    ['an unknown state', status({ state: 'done', summary: 'x' }), /state must be one of/, 'done'],
    ['a missing summary', status({ state: 'finished' }), /summary/, 'finished'],
    ['a blank summary', status({ state: 'finished', summary: '   ' }), /summary/, 'finished'],
  ]
  for (const [name, stdout, error, tail] of cases) {
    const result = parseCheckerOutput(stdout)
    assert.equal(result.ok, false, name)
    assert.match(result.error, error, name)
    if (tail) assert.ok(result.tail.includes(tail), `${name}: the tail must keep the output (${result.tail})`)
  }
  for (const state of CHECKER_STATES) {
    assert.equal(parseCheckerOutput(status({ state, summary: 's' })).ok, true, state)
  }
})

test('a long output tail is bounded', () => {
  const noise = 'x'.repeat(MAX_CHECKER_TAIL * 2)
  const result = parseCheckerOutput(`${noise}\nnot json\n`)
  assert.equal(result.ok, false)
  assert.ok(result.tail.length <= MAX_CHECKER_TAIL)
})

test('a settled job becomes a status or a reason', () => {
  const ok = checkerStatusFrom({ state: 'succeeded', output: status({ state: 'running', summary: 'still going' }) })
  assert.deepEqual(ok, { ok: true, status: { state: 'running', summary: 'still going' } })
  assert.match(checkerStatusFrom({ state: 'timeout' }).error, /timed out/)
  assert.match(checkerStatusFrom({ state: 'cancelled' }).error, /cancelled/)
  const failed = checkerStatusFrom({ state: 'failed', error: 'NameError: nope', errorOutput: 'Traceback' })
  assert.match(failed.error, /failed: NameError: nope/)
  assert.equal(failed.tail, 'Traceback')
})

test('a sample runs the checker from the task request and reports a thrown runner', async () => {
  const seen = []
  const run = async (options) => {
    seen.push(options)
    return { state: 'succeeded', output: status({ state: 'finished', summary: 'done' }) }
  }
  const result = await sampleSimulation({
    run,
    task: { request: { code: 'print(1)', filePath: undefined, timeoutSec: 30 } },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(seen, [{ code: 'print(1)', filePath: undefined, timeoutSec: 30 }])

  const thrown = await sampleSimulation({
    run: async () => {
      throw new Error('the script runner is gone')
    },
    task: { request: { code: 'print(1)' } },
  })
  assert.equal(thrown.ok, false)
  assert.match(thrown.error, /the script runner is gone/)
  assert.equal(thrown.tail, '')
})

test('a rejected checker stores no task', async () => {
  const h = await createLedgerHarness()
  try {
    const result = await submitSimulationTask({
      ledger: h.ledger,
      connectionId: h.connectionId,
      request: { code: 'print("done")' },
      run: async () => ({ state: 'succeeded', output: 'done\n' }),
    })
    assert.equal(result.ok, false)
    assert.match(result.error, /not JSON/)
    assert.equal(result.tail, 'done')
    assert.deepEqual(await h.ledger.list(h.connectionId), [])
    assert.deepEqual(await h.ledger.briefs(h.connectionId), [])
  } finally {
    await h.dispose()
  }
})

test('a terminal first run creates the task and its brief at once', async () => {
  const h = await createLedgerHarness()
  try {
    const result = await submitSimulationTask({
      ledger: h.ledger,
      connectionId: h.connectionId,
      request: { code: 'print(1)', label: 'corner sweep', criteria: ['finished'] },
      run: async () => ({
        state: 'succeeded',
        output: status({ state: 'finished', summary: 'all 8 corners converged', details: 'worst slack 12 ps' }),
      }),
      origin: { kind: 'agent', id: 'agent_1' },
      subInstanceId: 'sub_1',
      pollIntervalMs: 30_000,
    })
    assert.equal(result.ok, true)
    assert.equal(result.status.state, 'finished')
    assert.equal(result.brief.criterion, 'finished')
    assert.match(result.brief.body, /corner sweep/)
    assert.match(result.brief.body, /all 8 corners converged/)
    assert.equal(result.task.state, 'satisfied')
    assert.equal(result.task.terminal.criterion, 'finished')
    assert.equal(result.task.subInstanceId, 'sub_1')
    assert.equal((await h.ledger.briefs(h.connectionId)).length, 1)
    // A satisfied task takes no further samples.
    await assert.rejects(() => h.ledger.appendSample(h.connectionId, result.task.id, { ok: true }), /no longer samples/)
  } finally {
    await h.dispose()
  }
})

test('a running first run stores a watching task with the next sample one interval later', async () => {
  const h = await createLedgerHarness()
  try {
    const result = await submitSimulationTask({
      ledger: h.ledger,
      connectionId: h.connectionId,
      request: { code: 'print(1)', label: 'corner sweep' },
      run: async () => ({ state: 'succeeded', output: status({ state: 'running', summary: '3 of 8 corners' }) }),
      pollIntervalMs: 30_000,
    })
    assert.equal(result.ok, true)
    assert.equal(result.brief, undefined)
    assert.equal(result.task.state, 'watching')
    assert.equal(result.task.kind, 'wait_for_simulation')
    assert.equal(result.task.pollIntervalMs, 30_000)
    assert.equal(result.task.nextSampleAt, h.clock.at + 30_000)
    // The stored request is what every later sample re-runs.
    assert.equal(result.task.request.code, 'print(1)')
    assert.deepEqual(await h.ledger.briefs(h.connectionId), [])
  } finally {
    await h.dispose()
  }
})

test('a failed first run satisfies the default criteria', async () => {
  const h = await createLedgerHarness()
  try {
    const result = await submitSimulationTask({
      ledger: h.ledger,
      connectionId: h.connectionId,
      request: { code: 'print(1)' },
      run: async () => ({ state: 'succeeded', output: status({ state: 'failed', summary: 'spectre exited with 1' }) }),
    })
    assert.equal(result.ok, true)
    assert.equal(result.brief.criterion, 'failed')
    assert.equal(result.task.state, 'satisfied')
  } finally {
    await h.dispose()
  }
})

/**
 * A sample must be invisible to the script surface: no job record, no action,
 * no place in the job history and no leftover directory. The stand-in runner
 * cannot execute the script, which is enough: what matters is that the sample
 * settled and left nothing behind.
 */
test('an ephemeral sample leaves no job record, action or history entry', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-sample-'))
  const cacheDir = path.join(dir, 'cache')
  try {
    const manager = new BridgeManager({
      ctx: undefined,
      pluginDir: dir,
      dataDir: path.join(dir, 'data'),
      store: {
        snapshot: () => ({ connections: [], maxScripts: 4, logToCiw: false, ciwReport: false }),
        connection: () => undefined,
      },
      setup: { venvPython: process.execPath, cacheDir, probeVenv: async () => ({ ok: true }) },
      credentials: undefined,
      userQuestions: undefined,
      log: () => {},
      version: 'test',
    })
    try {
      // The job history is already full: a sample that took a slot would push
      // the oldest record out.
      for (let index = 0; index < 40; index += 1) {
        manager.jobs.set(`job_${index}`, { id: `job_${index}`, state: 'succeeded', createdAt: index })
      }

      const sample = await manager.runSampleScript({ code: 'result = 1\n' })
      assert.notEqual(sample.state, 'running')
      assert.ok(sample.finishedAt, 'the sample must settle before it is reported')
      assert.equal(manager.jobs.size, 40)
      assert.ok(manager.jobs.has('job_0'), 'a sample must not consume the job-history bound')
      assert.equal(manager.actions.size, 0)
      assert.ok(manager.listScripts().every((job) => job.id !== sample.id))
      assert.deepEqual(await fsp.readdir(path.join(cacheDir, 'watch')), [])
      assert.equal(manager.sampleJobs.size, 0)

      // A real script still records itself, so the contrast is not vacuous.
      const script = await manager.runScript({ code: 'result = 1\n', waitMs: 0 })
      assert.ok(manager.listScripts().some((job) => job.id === script.id))
      assert.equal(manager.actions.size, 1)
      const settled = await waitForSettled(manager, script.id)
      assert.notEqual(settled.state, 'running')
    } finally {
      await manager.dispose()
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

/**
 * A checker is a JSON builder: the agent writes a script whose LAST stdout line
 * is the status object. These builders run under a real Python 3 interpreter,
 * so a malfunctioning one is rejected for what it actually printed, and nothing
 * is stored for the agent to clean up later.
 */
function findPython() {
  for (const candidate of [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean)) {
    try {
      const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
        encoding: 'utf8',
        timeout: 15_000,
      })
      if (probe.status === 0 && probe.stdout.trim() === '3') return candidate
    } catch {
      // try the next candidate
    }
  }
  return undefined
}

const PYTHON = findPython()
const NO_PYTHON = PYTHON ? false : 'no python3 interpreter on PATH (set VB_TEST_PYTHON to one)'

/** Runs one builder the way a sample job does: the script's stdout is the job output. */
function runBuilder(code) {
  const proc = spawnSync(PYTHON, ['-c', code], { encoding: 'utf8', timeout: 15_000 })
  if (proc.status === 0) return { state: 'succeeded', output: proc.stdout ?? '', errorOutput: proc.stderr ?? '' }
  const stderr = String(proc.stderr ?? '').trim()
  return {
    state: 'failed',
    output: proc.stdout ?? '',
    errorOutput: stderr,
    error: stderr.split('\n').at(-1) || `the builder exited with ${proc.status}`,
  }
}

/** The mistakes an agent makes when it builds the status by hand. */
const BROKEN_BUILDERS = {
  // The status is printed, and then a friendly log line follows it.
  trailingLog: 'import json\nprint(json.dumps({"state": "running", "summary": "3 of 8 corners"}))\nprint("checker done")',
  // The dict itself is printed: a Python repr, not JSON.
  pythonRepr: 'print({"state": "running", "summary": "3 of 8 corners"})',
  // A state the contract does not know.
  wrongState: 'import json\nprint(json.dumps({"state": "done", "summary": "all corners converged"}))',
  // No summary at all.
  noSummary: 'import json\nprint(json.dumps({"state": "finished"}))',
  // A summary that is a number, not text.
  numericSummary: 'import json\nprint(json.dumps({"state": "finished", "summary": 8}))',
  // The status goes to stderr, so stdout carries nothing.
  toStderr: 'import json, sys\nprint(json.dumps({"state": "running", "summary": "3 of 8 corners"}), file=sys.stderr)',
  // Hand-built JSON that is never closed.
  truncated: 'print(\'{"state": "finished", "summary": "all corners converged"\')',
  // The builder crashes before it prints anything.
  crash: 'raise SystemExit("the status file is missing")',
}

/** What an agent should write after one of those rejections. */
const CORRECT_BUILDER = `import json

corners, done = 8, 3
status = {
    "state": "running" if done < corners else "finished",
    "summary": f"{done} of {corners} corners",
    "progress": done / corners,
    "details": "worst slack 12 ps",
}
print(json.dumps(status))  # the last stdout line, and nothing after it`

test('a malfunctioning JSON builder is rejected and stores nothing', { skip: NO_PYTHON }, async () => {
  const expectations = [
    ['trailingLog', /not JSON/, 'checker done'],
    ['pythonRepr', /not JSON/, "state': 'running'"],
    ['wrongState', /state must be one of/, 'done'],
    ['noSummary', /summary/, 'finished'],
    ['numericSummary', /summary/, '8'],
    ['toStderr', /printed no output/, ''],
    ['truncated', /not JSON/, 'all corners converged'],
    ['crash', /the checker failed/, 'the status file is missing'],
  ]
  const h = await createLedgerHarness()
  try {
    for (const [name, error, tail] of expectations) {
      const result = await submitSimulationTask({
        ledger: h.ledger,
        connectionId: h.connectionId,
        request: { code: BROKEN_BUILDERS[name], label: name },
        run: async ({ code }) => runBuilder(code),
      })
      assert.equal(result.ok, false, name)
      assert.match(result.error, error, name)
      if (tail) assert.ok(result.tail.includes(tail), `${name}: the tail must show what was printed (${result.tail})`)
    }
    // A rejected builder leaves nothing behind for a later agent to trip over.
    assert.deepEqual(await h.ledger.list(h.connectionId), [])
    assert.deepEqual(await h.ledger.briefs(h.connectionId), [])
  } finally {
    await h.dispose()
  }
})

test('the corrected JSON builder is accepted and stored as a watching task', { skip: NO_PYTHON }, async () => {
  const h = await createLedgerHarness()
  try {
    const result = await submitSimulationTask({
      ledger: h.ledger,
      connectionId: h.connectionId,
      request: { code: CORRECT_BUILDER, label: 'corner sweep' },
      run: async ({ code }) => runBuilder(code),
      pollIntervalMs: 30_000,
    })
    assert.equal(result.ok, true)
    assert.deepEqual(result.status, {
      state: 'running',
      summary: '3 of 8 corners',
      progress: 0.375,
      details: 'worst slack 12 ps',
    })
    assert.equal(result.brief, undefined)
    assert.equal(result.task.state, 'watching')
    assert.equal(result.task.request.code, CORRECT_BUILDER)
    assert.equal(result.task.nextSampleAt, h.clock.at + 30_000)
    assert.deepEqual(await h.ledger.briefs(h.connectionId), [])
  } finally {
    await h.dispose()
  }
})
