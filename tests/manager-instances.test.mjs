import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
function scratch(prefix = 'vb-manager-instances-') {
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

const autoConnection = {
  id: 'conn_lab',
  name: 'lab',
  kind: 'remote',
  host: 'lab.example',
  user: 'designer',
  sshPort: 22,
  sshBackend: 'openssh',
  autoSessions: true,
  remoteWorkDir: '/work/a',
  instancePort: 41001,
  subInstances: [],
  extraEnv: {},
}

/** Store stub that persists upserts in a plain array so selectInstance can be checked. */
function makeStore(connection) {
  const state = { connections: [connection] }
  return {
    state,
    snapshot: () => ({
      connections: state.connections,
      autoStart: [],
      logToCiw: false,
      defaultConnection: state.connections[0]?.id,
      defaultRemoteScratchRoot: '',
    }),
    connection: (ref) => state.connections.find((item) => item.id === ref || item.name === ref),
    upsertConnection: async (input) => {
      const existing = state.connections.find((item) => item.id === input.id)
      const row = { ...(existing ?? {}), ...input }
      if (existing) state.connections = state.connections.map((item) => (item.id === existing.id ? row : item))
      else state.connections.push(row)
      return row
    },
  }
}

function makeManager({ connection = autoConnection, pluginDir = scratch(), dataDir = scratch() } = {}) {
  const store = makeStore({ ...connection })
  const manager = new BridgeManager({
    ctx: {},
    pluginDir,
    dataDir,
    store,
    setup: { probeVenv: async () => ({ ok: true }), cacheDir: dataDir, venvPython: PYTHON ?? 'python' },
    credentials: undefined,
    userQuestions: undefined,
    log: () => {},
    version: 'test',
  })
  return { manager, store }
}

/** Fake discovery helper that reports the workdir filter and refuses a selector during a scan. */
function fakeInstanceHelper(pluginDir) {
  mkdirSync(path.join(pluginDir, 'runtime'), { recursive: true })
  writeFileSync(
    path.join(pluginDir, 'runtime', 'vb_instances.py'),
    [
      'import json, os, sys',
      'args = sys.argv[1:]',
      'profile = args[args.index("--profile") + 1]',
      'work = os.environ.get("VB_REMOTE_WORK_DIR_" + profile, "")',
      'if os.environ.get("VB_TEST_EXPECT_NO_PORT") and "--instance-port" in args:',
      '    print(json.dumps({"ok": False, "error": "instance-port was forwarded during an all-workdir scan"}))',
      '    raise SystemExit(0)',
      'print(json.dumps({',
      '  "ok": True,',
      '  "autoSessions": True,',
      '  "instances": [',
      '    {"port": 41001, "pid": 101, "daemon_pid": 201, "uid": 1000, "work_dir": "/work/a",',
      '     "user": "designer", "instance": "a" * 32},',
      '    {"port": 41002, "pid": 202, "daemon_pid": 302, "uid": 1000, "work_dir": "/work/b",',
      '     "user": "designer", "instance": "b" * 32},',
      '  ],',
      '  "selected": None,',
      '  "expectedWorkDir": work,',
      '  "setupPath": None,',
      '}))',
    ].join('\n'),
    'utf8',
  )
  return pluginDir
}

test('the connection workdir reaches the bridge environment under its profile', () => {
  const { manager } = makeManager()
  const env = manager.buildConnectionEnv(autoConnection, 'dsh_lab')
  assert.equal(env.VB_REMOTE_WORK_DIR_dsh_lab, '/work/a')
  assert.equal(env.VB_AUTO_SESSIONS_dsh_lab, '1')
  assert.equal(env.VB_REMOTE_PORT_dsh_lab, undefined)
})

test('an all-workdir scan clears the workdir filter and the saved selector', { skip: NO_PYTHON }, async () => {
  const pluginDir = fakeInstanceHelper(scratch())
  const { manager } = makeManager({ pluginDir })
  const scoped = await manager.listInstances('lab')
  assert.equal(scoped.expectedWorkDir, '/work/a')
  assert.equal(scoped.draft, false)
  assert.equal(scoped.allWorkDirs, false)

  const scan = await manager.listInstances(
    { ...autoConnection, id: 'conn_scan', name: 'lab-scan', extraEnv: { VB_TEST_EXPECT_NO_PORT: '1' } },
    { allWorkDirs: true },
  )
  assert.equal(scan.expectedWorkDir, '')
  assert.equal(scan.allWorkDirs, true)
  assert.equal(scan.selected, null)
  assert.equal(scan.instances.length, 2)
})

test('a draft connection can run read-only discovery before it is saved', { skip: NO_PYTHON }, async () => {
  const pluginDir = fakeInstanceHelper(scratch())
  const { manager, store } = makeManager({ pluginDir })
  const before = store.state.connections.length
  const result = await manager.listInstances(
    {
      name: 'draft-lab',
      host: 'lab.example',
      user: 'designer',
      autoSessions: true,
      remoteWorkDir: '/work/b',
      extraEnv: { VB_TEST_EXPECT_NO_PORT: '1' },
    },
    { allWorkDirs: true },
  )
  assert.equal(result.draft, true)
  assert.equal(result.expectedWorkDir, '')
  assert.equal(result.connection.name, 'draft-lab')
  assert.equal(store.state.connections.length, before, 'draft discovery does not persist a connection')
})

test('the dashboard instances action accepts an unsaved draft', { skip: NO_PYTHON }, async () => {
  const pluginDir = fakeInstanceHelper(scratch())
  const { manager, store } = makeManager({ pluginDir })
  const before = store.state.connections.length
  const result = await manager.performAction('connection.instances', {
    connection: {
      name: 'draft-lab',
      host: 'lab.example',
      user: 'designer',
      autoSessions: true,
      remoteWorkDir: '/work/b',
      extraEnv: { VB_TEST_EXPECT_NO_PORT: '1' },
    },
    allWorkDirs: true,
  })
  assert.equal(result.ok, true)
  assert.equal(result.draft, true)
  assert.equal(result.expectedWorkDir, '')
  assert.equal(store.state.connections.length, before, 'dashboard discovery does not persist the draft')
})

test('selectInstance stores the port together with the discovered workdir', async () => {
  const { manager, store } = makeManager()
  const result = await manager.selectInstance('lab', 41002, { workDir: '/work/b/', restart: false })
  assert.equal(store.state.connections[0].instancePort, 41002)
  assert.equal(store.state.connections[0].remoteWorkDir, '/work/b/')
  assert.equal(result.instancePort, 41002)
  assert.equal(result.connection.remoteWorkDir, '/work/b/')
  assert.equal(result.restarted, false)
})

test('selectInstance updates the chosen workdir sub-instance in place', async () => {
  const connection = {
    ...autoConnection,
    subInstances: [
      { id: 'sub_a', name: 'a', workDir: '/work/a', autoSessions: true },
      { id: 'sub_b', name: 'b', workDir: '/work/b', autoSessions: true },
    ],
  }
  const { manager, store } = makeManager({ connection })
  const result = await manager.selectInstance('lab', 41003, {
    subInstance: 'sub_a',
    workDir: '/work/c',
    restart: false,
  })
  assert.equal(store.state.connections[0].subInstances[0].instancePort, 41003)
  assert.equal(store.state.connections[0].subInstances[0].workDir, '/work/c')
  assert.equal(store.state.connections[0].subInstances[1].instancePort, undefined)
  assert.equal(result.subInstance.id, 'sub_a')
  assert.equal(store.state.connections[0].instancePort, 41001, 'the base selector is untouched')
})

test('selectInstance restarts an existing runtime against the new selection', async () => {
  const { manager } = makeManager()
  const calls = []
  manager.runtimes.set('rt_conn_lab', {
    id: 'rt_conn_lab',
    connectionId: 'conn_lab',
    connection: autoConnection,
    profile: 'dsh_lab',
    state: 'error',
    actionIds: new Set(),
    agentUsage: new Map(),
    logTail: [],
  })
  manager.startRuntime = async (id, options) => {
    calls.push([id, options])
    return { id }
  }
  const result = await manager.selectInstance('lab', 41002, { workDir: '/work/b', waitMs: 5 })
  assert.deepEqual(calls, [
    ['rt_conn_lab', { waitMs: 5, restart: true }],
  ])
  assert.equal(result.restarted, true)
})

test('selectInstance validates the port and leaves a stopped runtime alone', async () => {
  const { manager } = makeManager()
  await assert.rejects(() => manager.selectInstance('lab', 70000), /between 1 and 65535/)
  const calls = []
  manager.startRuntime = async (...args) => calls.push(args)
  const result = await manager.selectInstance('lab', 41002, { workDir: '/work/b' })
  assert.equal(result.restarted, false)
  assert.deepEqual(calls, [])
})
