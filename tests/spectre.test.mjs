import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { enrichSpectre, normalizeSpectre, spectreCode } from '../lib/watch/spectre.js'

const run = { name: 'TT', log: '/tmp/tt/run.log', startFile: '/tmp/tt/start', exitFile: '/tmp/tt/rc' }
const config = { runs: [run], workload: 'RC ladder' }

test('normalizeSpectre validates and isolates declarative fields', () => {
  assert.deepEqual(normalizeSpectre({ ...config, code: 'no' }), config)
  assert.deepEqual(normalizeSpectre({ runs: [{ log: run.log }] }), { runs: [{ name: 'Run 1', log: run.log }] })
  for (const runs of [null, [], [null], [run, run], [run, { ...run, name: 'new' }], [run, { ...run, log: '/tmp/b' }],
    Array(17).fill(run), [{ ...run, name: 'bad\nname' }]]) assert.throws(() => normalizeSpectre({ runs }))
  assert.throws(() => normalizeSpectre({ ...config, workload: ' ' }))
})

test('generator itself rejects traversal, shell characters and malformed paths in every file field', () => {
  for (const field of ['log', 'startFile', 'exitFile']) {
    for (const path of ['tmp/a', '/tmp/../a', '/tmp/./a', '/tmp//a', '/tmp/$(id)', '/tmp/a;ls', '/tmp/a b',
      '/tmp/a\n', '/tmp/*', '/tmp/\'bad', '/tmp/"bad', '/a/', '/', null, 42, '/' + 'a'.repeat(1024)]) {
      assert.throws(() => spectreCode({ runs: [{ ...run, [field]: path }] }), /absolute UNIX/)
    }
  }
})

// Execute the generated checker offline. No bridge, host, files or shell are used by the fake client.
const python = [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean).find(exe =>
  spawnSync(exe, ['-c', 'import sys; assert sys.version_info >= (3, 8)'], { stdio: 'ignore', timeout: 10000 }).status === 0)
const pythonTest = { skip: python ? false : 'set VB_TEST_PYTHON to an available Python 3 interpreter' }
const stamp = 1797097611
const bar = '9876543210'.split('').map(c => '......' + c).join('')
const transient = "Transient Analysis \x60tr': time = (0 s -> 21 ms)\n    maxstep = 1 ns\nOutput and IC/nodeset summary:\n   save   1 (voltage)\n\n"
const done = '\nNumber of accepted tran steps = 21000333\nspectre completes with 0 errors, 0 warnings, and 1 notice.\n'
function response(log, rc = '', epoch = stamp, mtime = stamp + 500) {
  return 'receipt ' + (epoch ? stamp + ' ' + epoch : '') + '\nreceipt ' + (rc !== '' ? mtime + ' ' + rc : '') + '\n' +
    (log === undefined ? 'missing' : mtime + ' 443\n' + log)
}
function check(runs, replies, assertions) {
  const program = `import contextlib, io, json
from types import SimpleNamespace
replies = json.loads(${JSON.stringify(JSON.stringify(replies))})
commands = []
def fake(command):
    commands.append(command)
    marker = command.split('printf VB_END_')[1][:32]
    assert command.count('printf VB_END_' + marker) == len(replies)
    output = ''.join(reply + 'VB_END_' + marker for reply in replies)
    replies.clear()
    return SimpleNamespace(status='success', output=output)
def connect():
    return SimpleNamespace(run_shell_command=fake)
output = io.StringIO()
with contextlib.redirect_stdout(output):
    exec(${JSON.stringify(spectreCode({ runs }))})
status = json.loads(output.getvalue())
rows = status['details']['runs']
assert not replies and len(commands) == 1
assert commands[0].count('tail -c 65536') == len(rows)
assert all('tail -c 65536' in cmd and 'injected' not in cmd for cmd in commands)
${assertions}
`
  const result = spawnSync(python, ['-c', program], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 10000 })
  assert.ifError(result.error)
  assert.equal(result.status, 0)
}

test('native markers handle unterminated lines, actual start and independent finalization', pythonTest, () => {
  const other = { ...run, name: 'injected "); raise Exception() #', log: '/tmp/ss/log' }
  check([run, other], [response(transient + bar.slice(0, 35)), response(transient + bar + done, '', stamp * 1000)], `
assert status['state'] == 'running' and status['progress'] == 75
assert rows[0]['phase'] == 'transient' and rows[0]['progress'] == 50
assert rows[0]['estimatedSteps'] == 21000000
assert rows[0]['startedAt'] == rows[1]['startedAt'] == ${stamp * 1000}
assert rows[1]['phase'] == 'finalizing' and rows[1]['state'] == 'running'
assert 'injected' in rows[1]['name']
`)
})

test('terminal success requires the configured exit and a successful banner', pythonTest, () => {
  check([run], [response(transient + bar + done, 0)], `
assert status['state'] == 'finished' and status['progress'] == 100
assert rows[0]['endedAt'] == ${(stamp + 500) * 1000} and rows[0]['exitCode'] == 0
`)
  check([run], [response(transient + bar, 0)], "assert status['state'] == 'running' and rows[0]['phase'] == 'finalizing'")
  check([run], [response(transient + bar + done, 1)], "assert status['state'] == 'failed'")
  check([run], [response(undefined, 137)], "assert status['state'] == 'failed' and 'progress' not in status")
  check([run], [response(transient + '\nspectre completes with 2 errors.')], "assert status['state'] == 'failed'")
  check([{ log: run.log }], [response(done, '', null)], "assert status['state'] == 'finished' and 'startedAt' not in rows[0]")
})

test('terminal wall clock wins over CPU, tran and licensing times; log mtime backs missing receipts', pythonTest, () => {
  const log = transient + bar + done + 'Time used: CPU = 200 s, elapsed = 110 s.\n' +
    'Time spent in licensing: elapsed = 425 ms.\nwith elapsed time (wall\n clock): 95.25 s (1m 35s).'
  check([{ log: run.log }], [response(log, '', null)], `
assert rows[0]['runtimeSeconds'] == 95.25
assert rows[0]['endedAt'] == ${(stamp + 500) * 1000}
assert rows[0]['startedAt'] == ${(stamp + 500) * 1000 - 95250}
`)
  check([run], [response(transient + done + 'Time used: CPU = 1 s, elapsed = 425 ms.', 0)],
    "assert rows[0]['runtimeSeconds'] == 0.425")
})

test('ignore stale data, non-native output, prior analyses and missing files', pythonTest, () => {
  const replies = [response(transient + bar + done, 0, stamp, stamp - 10), response(transient + '......8...'),
    response(transient + bar + done + "AC Analysis \x60ac':\n    123 (90.0 %)"), response(undefined),
    response('Output and IC/nodeset summary:\n' + bar), response(transient + bar + done, 0, null)]
  check(replies.map((_, i) => ({ ...run, name: 'n' + i, log: '/tmp/t' + i })), replies, `
assert status['state'] == 'running' and 'progress' not in status
assert all('progress' not in row and row['state'] == 'running' for row in rows)
`)
})

const startedAt = stamp * 1000
const now = startedAt + 100000
const running = { name: run.name, log: run.log, state: 'running', phase: 'transient', startedAt, progress: 50 }
const sample = (at, ...runs) => ({ at, status: { state: 'running', details: { runs } } })
const liveTask = { id: 'current', connectionId: 'lab', request: { spectre: config } }
const measure = (task, rows, history) => enrichSpectre(task, sample(now, ...rows).status, now, history)

test('staggered parallel timing uses wall durations and never reports early completion', () => {
  const first = { ...running, state: 'finished', endedAt: now - 5000, runtimeSeconds: 80 }
  const second = { ...running, name: 'SS', startedAt: startedAt + 20000 }
  const partial = measure(liveTask, [first, second]).details
  assert.equal(partial.startedAt, startedAt)
  assert.equal(partial.endedAt, undefined)
  assert.equal(partial.runtimeSeconds, undefined)
  const final = measure(liveTask, [first, { ...second, state: 'finished', endedAt: now, runtimeSeconds: 75.25 }]).details
  assert.equal(final.endedAt, now)
  assert.equal(final.runtimeSeconds, 95.25)
  assert.equal(final.etaSeconds, 0)
})

test('native and slope ETAs use prior samples; slowest parallel job determines total', () => {
  const slope = { ...running, name: 'SS', log: '/ss/log', startedAt: undefined, progress: 30 }
  const samples = [20, 10].map(delta => sample(now - delta * 1000, { ...running, progress: 50 - delta }, { ...slope, progress: 30 - delta / 2 }))
  const task = { ...liveTask, samples }
  const first = { ...running }
  const status = measure(task, [first, slope])
  assert.equal(first.etaSeconds, 100)
  assert.equal(slope.etaSeconds, 140)
  assert.equal(status.details.etaSeconds, 140)
  assert.equal(measure(task, [first, { ...slope, state: 'finished' }]).details.etaSeconds, 100)
  assert.equal(measure(task, [first, { ...slope, progress: 100, phase: 'finalizing' }]).details.etaSeconds, undefined)
})

test('stalls, restarts, insufficient samples and low progress suppress extrapolation', () => {
  for (const changes of [[], [{ progress: 10 }], [{ progress: 10 }, { progress: 60 }], [{}, {}],
    [{ progress: 10 }, { progress: 20, logId: 'new' }], [{ progress: 10 }, { progress: 20, startedAt: startedAt - 1 }]]) {
    const samples = changes.map((entry, i) => sample(now - (2 - i) * 10000, { ...running, ...entry }))
    assert.equal(measure({ ...liveTask, samples }, [{ ...running }]).details.etaSeconds, undefined)
  }
  const samples = [1, 2].map(p => sample(startedAt + p * 1000, { ...running, progress: p }))
  assert.equal(measure({ ...liveTask, samples }, [{ ...running, progress: 4 }]).details.etaSeconds, undefined)
})

test('warm-start median requires three comparable completed workloads and scales nominal steps', () => {
  const history = [200, 250, 900].map((seconds, id) => {
    const endedAt = startedAt - 2000000
    const row = { ...running, state: 'finished', startedAt: endedAt - seconds * 1000, endedAt, estimatedSteps: 1000 }
    const last = sample(endedAt + 30000, row)
    last.status.state = 'finished'
    return { ...liveTask, id, samples: [last] }
  })
  const current = { ...running, progress: 5, estimatedSteps: 2000 }
  assert.equal(measure(liveTask, [current], history).details.etaSeconds, 400)
  assert.equal(measure(liveTask, [{ ...current, phase: 'waiting' }], history).details.etaSeconds, undefined)
  const rotated = { ...liveTask, samples: [sample(now - 10000, { ...current, logId: 'old' })] }
  assert.equal(measure(rotated, [{ ...current, logId: 'new' }], history).details.etaSeconds, undefined)
  for (const override of [{ connectionId: 'other' }, { subInstanceId: 'other' }, { request: {} }, { request: { spectre: { workload: 'different' } } }, { samples: [] }]) {
    const mixed = history.slice(0, 2).concat({ ...history[2], ...override })
    assert.equal(measure(liveTask, [current], mixed).details.etaSeconds, undefined)
  }
})
