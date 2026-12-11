import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BridgeManager } from '../lib/manager.js'

function findPython() {
  for (const candidate of [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8', timeout: 15_000 })
    if (probe.status === 0 && probe.stdout.trim() === '3') return candidate
  }
  return undefined
}

const PYTHON = findPython()
const NO_PYTHON = PYTHON ? false : 'no python3 interpreter on PATH (set VB_TEST_PYTHON to one)'

const dirs = []
function scratch(prefix = 'vb-background-start-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

test.after(() => {
  for (const dir of dirs.reverse()) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Windows may still hold a handle; the OS reclaims it.
    }
  }
})

function makeManager({ connection, pluginDir = scratch(), setup = {}, snapshot = {} } = {}) {
  const dataDir = scratch()
  const store = {
    snapshot: () => ({
      connections: [connection],
      autoStart: [],
      logToCiw: false,
      ciwReport: false,
      autoInstall: false,
      defaultConnection: connection.id,
      defaultRemoteScratchRoot: '',
      ...snapshot,
    }),
    connection: (ref) => (ref === connection.id || ref === connection.name ? connection : undefined),
  }
  const manager = new BridgeManager({
    ctx: {},
    pluginDir,
    dataDir,
    store,
    setup: { probeVenv: async () => ({ ok: true }), cacheDir: dataDir, venvPython: PYTHON ?? 'python', ...setup },
    credentials: undefined,
    userQuestions: undefined,
    log: () => {},
    version: 'test',
  })
  manager.setupStatus = { installed: true }
  return manager
}

const localConnection = {
  id: 'conn_local',
  name: 'local-lab',
  kind: 'local',
  host: '127.0.0.1',
  enabled: true,
  autoSessions: false,
  subInstances: [],
  extraEnv: {},
}

const remoteConnection = {
  id: 'conn_lab',
  name: 'lab',
  kind: 'remote',
  host: 'lab.example',
  user: 'designer',
  sshPort: 22,
  sshBackend: 'openssh',
  autoSessions: true,
  remoteWorkDir: '/work/a',
  subInstances: [],
  extraEnv: {},
}

test('a background start failure stays a runtime error instead of an unhandled rejection', async () => {
  const manager = makeManager({
    connection: localConnection,
    setup: { probeVenv: async () => ({ ok: false, reason: 'the plugin venv is broken on purpose' }) },
  })
  // An unhandled rejection is fatal in the Host: it prints "fatal load failure"
  // and exits the process, so observe them here instead of letting node --test die.
  const rejections = []
  const onRejection = (reason) => rejections.push(reason)
  process.on('unhandledRejection', onRejection)
  try {
    // waitMs 0 is the automatic restart after a dropped tunnel: the caller never
    // awaits the start, so the manager must keep the rejection observed itself.
    const snapshot = await manager.startRuntime('conn_local', { waitMs: 0 })
    assert.equal(snapshot.state, 'starting')
    await new Promise((resolve) => setTimeout(resolve, 250))
    assert.deepEqual(rejections, [], 'a failed background start must not become an unhandled rejection')
    const runtime = manager.runtimes.get('rt_conn_local')
    assert.equal(runtime?.state, 'error')
    assert.match(runtime.error, /the plugin venv is unusable/)
    assert.equal(runtime.errorDetail.stage, 'setup')
  } finally {
    process.off('unhandledRejection', onRejection)
    await manager.dispose().catch(() => {})
  }
})

test('an awaited start still rejects to its caller', async () => {
  const manager = makeManager({
    connection: localConnection,
    setup: { probeVenv: async () => ({ ok: false, reason: 'still broken' }) },
  })
  try {
    await assert.rejects(
      () => manager.startRuntime('conn_local', { waitMs: 5_000 }),
      /the plugin venv is unusable/,
    )
  } finally {
    await manager.dispose().catch(() => {})
  }
})

test('a discovery helper that exits without JSON reports its exit code', { skip: NO_PYTHON }, async () => {
  const pluginDir = scratch()
  mkdirSync(path.join(pluginDir, 'runtime'), { recursive: true })
  writeFileSync(path.join(pluginDir, 'runtime', 'vb_instances.py'), 'raise SystemExit(7)\n', 'utf8')
  const manager = makeManager({ connection: remoteConnection, pluginDir })
  try {
    await assert.rejects(
      () => manager.listInstances('lab'),
      /instance discovery exited with code 7/,
    )
  } finally {
    await manager.dispose().catch(() => {})
  }
})

test('an automatic restart keeps the dropped-tunnel budget', async () => {
  const manager = makeManager({
    connection: localConnection,
    setup: { probeVenv: async () => ({ ok: false, reason: 'still broken on purpose' }) },
  })
  try {
    await manager.startRuntime('conn_local', { waitMs: 0 })
    await new Promise((resolve) => setTimeout(resolve, 250))
    const before = manager.runtimes.get('rt_conn_local')
    assert.equal(before?.state, 'error')
    // Both attempts of the automatic restart are already spent.
    before.tunnelRestarts = 2
    // #onTunnelExit restarts with waitMs 0 and auto: true.
    await manager.startRuntime('conn_local', { restart: true, waitMs: 0, auto: true })
    await new Promise((resolve) => setTimeout(resolve, 250))
    const after = manager.runtimes.get('rt_conn_local')
    assert.notEqual(after, before, 'a restart builds a fresh runtime entry')
    assert.equal(after?.tunnelRestarts, 2, 'the fresh entry must inherit the spent budget, not reset the limit')
  } finally {
    await manager.dispose().catch(() => {})
  }
})

test('a user-requested restart clears the dropped-tunnel budget', async () => {
  const manager = makeManager({
    connection: localConnection,
    setup: { probeVenv: async () => ({ ok: false, reason: 'still broken on purpose' }) },
  })
  try {
    await manager.startRuntime('conn_local', { waitMs: 0 })
    await new Promise((resolve) => setTimeout(resolve, 250))
    manager.runtimes.get('rt_conn_local').tunnelRestarts = 2
    await manager.startRuntime('conn_local', { restart: true, waitMs: 0 })
    await new Promise((resolve) => setTimeout(resolve, 250))
    const after = manager.runtimes.get('rt_conn_local')
    assert.equal(after?.tunnelRestarts, 0, 'a deliberate restart starts with a clean budget')
  } finally {
    await manager.dispose().catch(() => {})
  }
})

test('the dropped-tunnel retry only skips when the endpoint is provably gone', async () => {
  const manager = makeManager({ connection: remoteConnection })
  const server = net.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    assert.equal(
      await manager.sshEndpointReachable({ ...remoteConnection, host: '127.0.0.1', sshPort: port }, { timeoutMs: 1_000 }),
      true,
      'a listening endpoint is reachable',
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
  assert.equal(
    await manager.sshEndpointReachable({ ...remoteConnection, host: '127.0.0.1', sshPort: port }, { timeoutMs: 1_000 }),
    false,
    'a closed port is a conclusive no',
  )
  // A jump host is never contacted directly, so the probe proves nothing.
  assert.equal(await manager.sshEndpointReachable({ ...remoteConnection, jumpHost: 'bastion.example' }), undefined)
  // A local connection has no SSH endpoint at all.
  assert.equal(await manager.sshEndpointReachable(localConnection), undefined)
  await manager.dispose().catch(() => {})
})
