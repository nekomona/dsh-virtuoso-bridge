import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const CLIENT_SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Load client.js the way the Harness module loader does and apply it with stubs. */
function loadHelpers() {
  let definition
  const window = {
    __ModuleLoader__: {
      load(value) {
        definition = value
      },
    },
  }
  const react = {
    createElement: () => ({}),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
  }
  const document = {
    head: { appendChild() {} },
    createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
    querySelector: () => null,
    getElementById: () => null,
  }
  const ctx = {
    locale: { bind: () => (key) => key, register: () => () => {} },
    effect(effect) {
      effect()
      return () => {}
    },
    slots: {
      inject(name, provide) {
        provide()
        return () => {}
      },
      register() {
        return () => {}
      },
    },
    sidebarRightTabs: { register: () => {} },
    sidebarRight: {},
    layout: {},
    get: () => undefined,
  }
  new Function('window', 'document', 'require', CLIENT_SOURCE)(window, document, () => react)
  const plugin = definition.factory(() => react)
  plugin.apply(ctx)
  return plugin.apply.__test
}

const connection = (overrides = {}) => ({
  id: 'conn_a',
  name: 'admin',
  kind: 'remote',
  host: 'virtuoso01.example.com',
  user: 'designer',
  sshPort: 22,
  autoSessions: true,
  remoteWorkDir: '/projects/istim/virtuoso_rundir',
  instancePort: 44663,
  subInstances: [],
  ...overrides,
})

test('connections on one SSH endpoint are grouped under one server', () => {
  const helpers = loadHelpers()
  const first = connection()
  const second = connection({ id: 'conn_b', name: 'root', remoteWorkDir: '/work/b' })
  const otherPort = connection({ id: 'conn_c', name: 'user', sshPort: 65081, remoteWorkDir: '' })
  const otherHost = connection({ id: 'conn_d', name: 'example', host: 'virtuoso02.example.com', remoteWorkDir: '' })
  const groups = helpers.groupConnections([first, second, otherPort, otherHost])
  assert.equal(groups.length, 3)
  assert.equal(groups[0].connections.length, 2)
  const label = (user, host, port) => `${user}@${host}${port ? `:${port}` : ''}`
  assert.equal(groups[0].label, label('designer', 'virtuoso01.example.com', ''))
  assert.deepEqual(
    groups.map((group) => group.label),
    [
      label('designer', 'virtuoso01.example.com', ''),
      label('designer', 'virtuoso01.example.com', 65081),
      label('designer', 'virtuoso02.example.com', ''),
    ],
  )
})

test('a discovered row belongs to the connection with its workdir', () => {
  const helpers = loadHelpers()
  const first = connection()
  const second = connection({ id: 'conn_b', name: 'root', remoteWorkDir: '/work/b', instancePort: 41002 })
  const owner = helpers.instanceOwner([first, second], {
    port: 44663,
    work_dir: '/projects/istim/virtuoso_rundir/',
  })
  assert.equal(owner.name, 'admin')
  // A normalized workdir wins over a stale selector on another connection.
  const stale = helpers.instanceOwner(
    [first, { ...second, remoteWorkDir: '/work/z' }],
    { port: 44663, work_dir: '/projects/istim/virtuoso_rundir' },
  )
  assert.equal(stale.name, 'admin')
  // Port is the fallback when no configured workdir matches.
  assert.equal(helpers.instanceOwner([first], { port: 44663, work_dir: '/work/unknown' }).name, 'admin')
  assert.equal(helpers.instanceOwner([first], { port: 49999, work_dir: '/work/unknown' }), undefined)
})

test('workdir sub-instances are matched by their own workdir', () => {
  const helpers = loadHelpers()
  const base = connection({
    remoteWorkDir: '',
    instancePort: undefined,
    subInstances: [
      { id: 'sub_a', name: 'designer', workDir: '/work/a' },
      { id: 'sub_b', name: 'username', workDir: '/work/b' },
    ],
  })
  assert.equal(helpers.connectionTargets(base).length, 3)
  const owner = helpers.instanceOwner([base], { port: 41003, work_dir: '/work/b/' })
  assert.equal(owner.subInstanceId, 'sub_b')
  assert.equal(owner.name, 'admin / username')
})

test('a stale Host build is named instead of showing its raw mismatch', () => {
  const helpers = loadHelpers()
  assert.equal(helpers.instanceErrorHint('unknown connection [object Object]'), 'instances.hostStale')
  assert.equal(helpers.instanceErrorHint('unknown dashboard action connection.select_instance'), 'instances.hostStale')
  assert.equal(
    helpers.instanceErrorHint('DiscoveryError: python3: eval: line 192: syntax error near unexpected token `('),
    'instances.badRemotePython',
  )
  assert.equal(helpers.instanceErrorHint('SSH authentication failed'), 'SSH authentication failed')
})

test('a matching daemon build is a confirmation, not a compatibility warning', () => {
  const { daemonCompatibility } = loadHelpers()
  const match = daemonCompatibility('daemon build: instance-discovery-3')
  assert.deepEqual(match, { build: 'daemon build: instance-discovery-3', warning: '' })
  assert.deepEqual(daemonCompatibility(''), { build: '', warning: '' })
  assert.deepEqual(daemonCompatibility(undefined), { build: '', warning: '' })
  // The mismatch form keeps its reload guidance and stays an actionable hint.
  const mismatch = "Daemon build 'instance-discovery-2' differs from client bundle instance-discovery-3; compatibility is determined by signed protocol/capabilities."
  assert.deepEqual(daemonCompatibility(mismatch), { build: '', warning: mismatch })
})

test('remote workdirs are normalized like posixpath.normpath', () => {
  const { normalizeRemotePath } = loadHelpers()
  assert.equal(normalizeRemotePath('/work/a/'), '/work/a')
  assert.equal(normalizeRemotePath('/work//a/./b/../c'), '/work/a/c')
  assert.equal(normalizeRemotePath('/'), '/')
  assert.equal(normalizeRemotePath('relative/../x'), 'x')
  assert.equal(normalizeRemotePath(''), '')
})
