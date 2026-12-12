import assert from 'node:assert/strict'
import test from 'node:test'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BridgeManager } from '../lib/manager.js'
import { RESOURCE_METRICS } from '../lib/watch/predicates.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROBE = path.resolve(HERE, '..', 'runtime', 'watch_probe.py')

/**
 * The probe is exercised with a real interpreter, never with the plugin venv:
 * the parse helpers are all it needs and nothing here reaches the network.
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

const DRIVER = `
import importlib.util, json, sys

spec = importlib.util.spec_from_file_location("watch_probe", sys.argv[1])
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)

sample = "\\n".join([
    "load1 0.42",
    "load5 0.31",
    "memFreeBytes 8589934592",
    "path /scratch",
    "/dev/sdb1              104857600  20971520  83886080  20% /scratch",
    "path /home/username/work",
    "server:/export/home   1048576000 104857600 943718400  10% /home/username/work",
    "path /missing",
    "quotaState ok",
])
print(json.dumps({
    "quote": probe._quote("it's /scratch"),
    "script": probe._remote_script(["/scratch"]),
    "metrics": probe._parse(sample),
    "df": probe._parse_df("server:/export/home   1048576000 104857600 943718400  10% /home/username/work"),
    "dfBad": probe._parse_df("no capacity column here"),
    "empty": probe._parse(""),
}))
`

test('the probe parses into the documented metric set', { skip: NO_PYTHON }, () => {
  const run = spawnSync(PYTHON, ['-u', '-', PROBE], { input: DRIVER, encoding: 'utf8', timeout: 60_000 })
  assert.equal(run.status, 0, run.stderr)
  const out = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1))

  assert.equal(out.metrics.load1, 0.42)
  assert.equal(out.metrics.load5, 0.31)
  assert.equal(out.metrics.memFreeBytes, 8589934592)
  assert.equal(out.metrics.quotaState, 'ok')
  // A path whose df row is missing simply has no reading, so a watch on it can
  // never be satisfied by an absent metric.
  assert.deepEqual(Object.keys(out.metrics.disks).sort(), ['/home/username/work', '/scratch'])
  assert.deepEqual(out.metrics.disks['/scratch'], { freeBytes: 83886080 * 1024, freeRatio: 0.8 })
  assert.deepEqual(out.metrics.disks['/home/username/work'], { freeBytes: 943718400 * 1024, freeRatio: 0.9 })
  assert.deepEqual(out.empty, {})
  // The capacity column is the anchor, so a long filesystem name cannot shift it.
  assert.deepEqual(out.df, { freeBytes: 943718400 * 1024, freeRatio: 0.9 })
  assert.equal(out.dfBad, null)

  for (const key of Object.keys(out.metrics)) {
    assert.ok(key === 'disks' || RESOURCE_METRICS.includes(key), `${key} must be a predicate metric`)
  }
})

test('the probe quotes a path and asks df about it', { skip: NO_PYTHON }, () => {
  const run = spawnSync(PYTHON, ['-u', '-', PROBE], { input: DRIVER, encoding: 'utf8', timeout: 60_000 })
  assert.equal(run.status, 0, run.stderr)
  const out = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1))
  assert.equal(out.quote, "'it'\\''s /scratch'")
  assert.ok(out.script.includes("df -Pk '/scratch'"), out.script)
  assert.ok(out.script.includes('load1'), out.script)
  assert.ok(out.script.includes('quotaState'), out.script)
})

const CONNECTION = {
  id: 'conn_a',
  name: 'probe',
  kind: 'remote',
  host: 'server.example.com',
  user: 'username',
  port: 65432,
}

const STUBS = {
  metrics: `import json, os, sys
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "argv.json"), "w") as handle:
    json.dump(sys.argv[1:], handle)
print("collecting metrics")
print(json.dumps({"ok": True, "metrics": {"load1": 0.25, "quotaState": "ok", "disks": {"/scratch": {"freeBytes": 10, "freeRatio": 0.5}}}}))
`,
  refused: `import json
print(json.dumps({"ok": False, "error": "no route to host"}))
`,
  crashed: `import sys
sys.stderr.write("ssh: connect to host failed\\n")
sys.exit(255)
`,
  silent: `pass
`,
}

/** A manager whose probe helper is a stand-in that needs no server. */
async function withManager(stub, run) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-probe-'))
  try {
    await fsp.mkdir(path.join(dir, 'runtime'), { recursive: true })
    await fsp.mkdir(path.join(dir, 'data', 'logs'), { recursive: true })
    await fsp.writeFile(path.join(dir, 'runtime', 'watch_probe.py'), stub, 'utf8')
    const manager = new BridgeManager({
      ctx: undefined,
      pluginDir: dir,
      dataDir: path.join(dir, 'data'),
      store: {
        snapshot: () => ({
          connections: [CONNECTION],
          defaultConnection: CONNECTION.id,
          defaultRemoteScratchRoot: '',
          logToCiw: false,
          ciwReport: false,
        }),
        connection: (id) => (id === CONNECTION.id ? CONNECTION : undefined),
      },
      setup: { venvPython: PYTHON, cacheDir: path.join(dir, 'cache') },
      credentials: undefined,
      userQuestions: undefined,
      log: () => {},
      version: 'test',
    })
    try {
      await run({ manager, dir })
    } finally {
      await manager.dispose()
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

test('a probe sample returns the metrics of the last stdout line', { skip: NO_PYTHON }, async () => {
  await withManager(STUBS.metrics, async ({ manager, dir }) => {
    const result = await manager.probeResources('conn_a', { paths: ['/scratch', '  ', '/scratch'], timeoutSec: 5 })
    assert.deepEqual(result, {
      ok: true,
      metrics: { load1: 0.25, quotaState: 'ok', disks: { '/scratch': { freeBytes: 10, freeRatio: 0.5 } } },
    })
    const argv = JSON.parse(await fsp.readFile(path.join(dir, 'runtime', 'argv.json'), 'utf8'))
    assert.deepEqual(argv.slice(0, 2), ['--profile', manager.profileFor(CONNECTION)])
    assert.equal(argv[2], '--env-file')
    assert.deepEqual(argv.slice(4, 6), ['--timeout', '5'])
    // Blank and repeated paths never reach the server.
    assert.deepEqual(argv.slice(6), ['--path', '/scratch'])
  })
})

test('a failed probe is data, not an exception', { skip: NO_PYTHON }, async () => {
  await withManager(STUBS.refused, async ({ manager }) => {
    assert.deepEqual(await manager.probeResources('conn_a'), { ok: false, error: 'no route to host' })
  })
  await withManager(STUBS.crashed, async ({ manager }) => {
    const result = await manager.probeResources('conn_a')
    assert.equal(result.ok, false)
    assert.match(result.error, /ssh: connect to host failed/)
  })
  await withManager(STUBS.silent, async ({ manager }) => {
    assert.deepEqual(await manager.probeResources('conn_a'), { ok: false, error: 'the resource probe returned no result' })
  })
})

test('an unknown connection is refused before anything runs', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vb-watch-probe-'))
  try {
    await fsp.mkdir(path.join(dir, 'data', 'logs'), { recursive: true })
    const manager = new BridgeManager({
      ctx: undefined,
      pluginDir: dir,
      dataDir: path.join(dir, 'data'),
      store: { snapshot: () => ({ connections: [CONNECTION] }), connection: () => undefined },
      setup: { venvPython: process.execPath, cacheDir: path.join(dir, 'cache') },
      credentials: undefined,
      userQuestions: undefined,
      log: () => {},
      version: 'test',
    })
    try {
      const result = await manager.probeResources('conn_missing')
      assert.equal(result.ok, false)
      assert.match(result.error, /unknown connection conn_missing/)
    } finally {
      await manager.dispose()
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
