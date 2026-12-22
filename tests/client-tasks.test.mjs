/**
 * The sidebar task queue: watch tasks grouped per connection, one row per task
 * with its state, next sample, progress, last sample and brief, and the Cancel,
 * Clean and Show brief actions.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const CLIENT_SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const PANEL_KEY = '@nekomona/dsh-virtuoso-bridge/dashboard'
const NOW = 1_700_000_000_000

const CONNECTION_A = {
  id: 'conn_a',
  name: 'alpha',
  kind: 'remote',
  host: 'virtuoso01.example.com',
  user: 'designer',
  sshPort: 22,
  autoSessions: true,
  remoteWorkDir: '/work/a',
  instancePort: 44663,
  subInstances: [],
}
const CONNECTION_B = { ...CONNECTION_A, id: 'conn_b', name: 'beta', remoteWorkDir: '/work/b' }

const WATCHING = {
  connectionId: 'conn_a',
  id: 'task_watch',
  origin: { kind: 'dsh', sessionId: 'session-123' },
  kind: 'wait_for_resource',
  state: 'watching',
  label: 'quiet server',
  condition: 'load1 < 4',
  pollIntervalMs: 60_000,
  nextSampleAt: NOW + 30_000,
  consecutive: 2,
  requiredConsecutive: 3,
  consecutiveErrors: 0,
  sampleCount: 2,
  lastSample: { at: NOW - 30_000, ok: true, summary: 'load1 = 0.4' },
  createdAt: NOW - 120_000,
  updatedAt: NOW - 30_000,
}

const SATISFIED = {
  connectionId: 'conn_b',
  id: 'task_brief',
  origin: { kind: 'mcp', keyName: 'reviewer', keyId: 'key_123' },
  kind: 'wait_for_simulation',
  state: 'satisfied',
  label: 'corner sweep',
  pollIntervalMs: 60_000,
  nextSampleAt: 0,
  consecutive: 0,
  requiredConsecutive: 2,
  consecutiveErrors: 0,
  sampleCount: 5,
  lastSample: { at: NOW - 5_000, ok: true, summary: 'all 8 corners converged' },
  brief: {
    id: 'brief_1',
    criterion: 'finished',
    state: 'pending',
    attempts: 0,
    body: 'Task task_brief is satisfied: the watched simulation finished.',
  },
  createdAt: NOW - 600_000,
  updatedAt: NOW - 5_000,
}

const DELIVERED = {
  connectionId: 'conn_b',
  id: 'task_done',
  kind: 'wait_for_resource',
  state: 'delivered',
  label: 'quiet server, delivered',
  condition: 'load1 < 4',
  pollIntervalMs: 60_000,
  nextSampleAt: 0,
  consecutive: 3,
  requiredConsecutive: 3,
  consecutiveErrors: 0,
  sampleCount: 4,
  lastSample: { at: NOW - 60_000, ok: true, summary: 'load1 = 0.2' },
  brief: { id: 'brief_2', criterion: 'resource-met', state: 'acked', attempts: 1, body: 'Task task_done is satisfied.' },
  createdAt: NOW - 900_000,
  updatedAt: NOW - 60_000,
}

function createDocumentStub() {
  const head = { children: new Set() }
  const document = {
    head,
    createElement(tag) {
      const element = { tagName: tag, dataset: {}, textContent: '', removed: false }
      element.remove = () => head.children.delete(element)
      return element
    },
    querySelector() {
      return null
    },
    getElementById: () => null,
  }
  head.appendChild = (element) => head.children.add(element)
  return document
}

/**
 * A React stub with a real hook store, so a click can change state and the next
 * render shows it. Hooks are keyed by their position in the tree.
 */
function createRenderer() {
  const stores = new Map()
  const sectionDefaults = new Map()
  const cleanups = []
  let currentKey = ''
  let hook = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const key = currentKey + ':' + hook++
      if (!stores.has(key)) stores.set(key, typeof initial === 'function' ? initial() : initial)
      const set = (next) => stores.set(key, typeof next === 'function' ? next(stores.get(key)) : next)
      return [stores.get(key), set]
    },
    useEffect(effect, deps) {
      // Section syncs its initial state only when defaultOpen changes.
      if (currentKey.endsWith(':Section') && deps?.length === 1) {
        if (sectionDefaults.has(currentKey) && sectionDefaults.get(currentKey) === deps[0]) return
        sectionDefaults.set(currentKey, deps[0])
      }
      const cleanup = effect()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
  }

  function textOf(node) {
    if (node == null || typeof node === 'boolean') return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return (node.children ?? []).map(textOf).join('')
  }

  function walk(node, out, path) {
    if (node == null || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') {
      out.words.push(String(node))
      return
    }
    if (Array.isArray(node)) {
      node.forEach((child, index) => walk(child, out, `${path}[${index}]`))
      return
    }
    if (typeof node.type === 'function') {
      const key = `${path}:${node.type.name || 'component'}`
      const previous = currentKey
      currentKey = key
      hook = 0
      let rendered
      try {
        rendered = node.type({ ...node.props, children: node.children })
      } finally {
        currentKey = previous
      }
      walk(rendered, out, key)
      return
    }
    out.types.push(node.type)
    if (node.props?.className === 'vb-task' && node.props.ref) out.jumpRows.push(node.props)
    if (node.type === 'progress') out.meters.push(node.props)
    if (node.props?.className === 'vb-sim-bar') out.bars.push([node.props['data-sim'], node.props['data-fill']])
    if (node.type === 'span' && node.props?.['data-sim']) out.segments.push([node.props['data-sim'], node.props.title])
    if (node.props?.onDoubleClick) out.links.push({ ...node.props, text: textOf(node) })
    if (node.props?.className === 'vb-clock vb-muted') out.clocks.push({ ...node.props, text: textOf(node) })
    if (typeof node.props?.onClick === 'function') {
      out.buttons.push({ path, text: textOf(node) || node.props['aria-label'], onClick: node.props.onClick, disabled: node.props.disabled })
    }
    ;(node.children ?? []).forEach((child, index) => walk(child, out, `${path}/${String(node.type)}[${index}]`))
  }

  return {
    react,
    cleanups,
    render(component, props) {
      hook = 0
      const out = { words: [], types: [], buttons: [], meters: [], bars: [], segments: [], clocks: [], links: [], jumpRows: [] }
      walk(component(props), out, 'panel')
      return { ...out, text: out.words.join('\n') }
    },
  }
}

function applyPlugin(plugin, { registrations, locale }) {
  const disposers = []
  const ctx = {
    inject(names, apply) {
      if (names.includes('sessionPanelActivities')) apply(ctx)
    },
    sessionPanelActivities: { register(activity) { locale.activity = activity; return () => { delete locale.activity } } },
    locale: {
      bind: () => (key) => locale.maps.en?.[key] ?? key,
      register: (_namespace, maps) => {
        locale.maps = maps
        return () => {}
      },
    },
    effect(effect) {
      const dispose = effect()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    slots: {
      inject(_name, provide) {
        provide()
        return () => {}
      },
      register(definition, component) {
        registrations.push({ definition, component })
        return () => {}
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { openTab: kind => { locale.openedTab = kind } },
    layout: { selectPanel() {} },
    get: name => name === 'uiWorkspace' ? { openSession: id => { locale.opened = id } } : undefined,
  }
  plugin.apply(ctx)
  return disposers
}

function createState(tasks, overrides = {}) {
  return {
    connections: [CONNECTION_A, CONNECTION_B],
    runtimes: [],
    actions: [],
    agents: [],
    caches: [],
    setup: { installed: true },
    tasks,
    ...overrides,
  }
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Applies the plugin against a stubbed dashboard transport and renders the panel. */
async function createHarness(tasks, stateOverrides = {}) {
  const document = createDocumentStub()
  const { react, cleanups, render } = createRenderer()
  let definition
  const window = { requestAnimationFrame: fn => fn(), confirm: message => locale.confirm?.(message), __ModuleLoader__: { load: (value) => { definition = value } } }
  new Function('window', 'document', 'require', CLIENT_SOURCE)(window, document, () => react)
  const plugin = definition.factory(() => react)
  const registrations = []
  const locale = { maps: {} }
  const disposers = applyPlugin(plugin, { registrations, locale })
  const panel = registrations.find(
    (entry) => entry.definition.name === 'sidebar.right.pane.tab' && entry.definition.key === PANEL_KEY,
  )?.component
  assert.equal(typeof panel, 'function', 'the runtime panel body is registered')

  const previous = {
    fetch: globalThis.fetch,
    EventSource: globalThis.EventSource,
    bridge: globalThis.__DSH_VIRTUOSO_BRIDGE__,
  }
  const state = createState(tasks, stateOverrides)
  const calls = []
  globalThis.__DSH_VIRTUOSO_BRIDGE__ = { origin: 'http://127.0.0.1:7801', basePath: '/vb' }
  globalThis.EventSource = class {
    constructor(url) {
      this.url = url
    }

    close() {
      this.closed = true
    }
  }
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url)
    if (target.includes('/action')) calls.push(JSON.parse(options.body))
    if (target.includes('/bootstrap')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
    return { ok: true, status: 200, json: async () => ({ ok: true, state }) }
  }

  return {
    calls,
    locale,
    slot(name, props) {
      return render(registrations.find(entry => entry.definition.name === 'conversation.session.panel.' + name).component, props)
    },
    helpers: plugin.apply.__test,
    /** The panel needs one render to open the state channel and one to read it. */
    async draw() {
      render(panel, { sessionId: 'sess_1' })
      await settle()
      return render(panel, { sessionId: 'sess_1', useSessions: () => ({ byId: { 'session-123': { title: 'Design session' } } }) })
    },
    async dispose() {
      for (const cleanup of cleanups.reverse()) {
        try {
          cleanup?.()
        } catch {
          // one cleanup must not block the rest
        }
      }
      for (const dispose of disposers) {
        try {
          dispose?.()
        } catch {
          // ignore
        }
      }
      globalThis.fetch = previous.fetch
      globalThis.EventSource = previous.EventSource
      globalThis.__DSH_VIRTUOSO_BRIDGE__ = previous.bridge
    },
  }
}

function taskButtons(rendered) {
  return rendered.buttons.filter((button) => button.path.includes('TaskRow'))
}

test('task navigation opens folded queue and history, focusing only the requested connection and task', async t => {
  const other = { ...WATCHING, id: SATISFIED.id, label: 'same id on another connection' }
  const h = await createHarness([other, SATISFIED, DELIVERED])
  t.after(() => h.dispose())
  const initial = await h.draw()
  initial.buttons.find(button => button.text.startsWith('Task queue')).onClick()
  assert.ok(!(await h.draw()).words.includes(other.label))
  h.helpers.openTaskWatcher({ ...SATISFIED })
  assert.equal(h.locale.openedTab, 'virtuoso-bridge')
  await h.draw() // Queue unfolds, then the matching history section mounts.
  const view = await h.draw()
  assert.deepEqual(view.jumpRows.map(row => row['aria-label']), [SATISFIED.label])
  const [row] = view.jumpRows
  assert.equal(row.tabIndex, -1)
  const calls = []
  row.ref({ isConnected: true, focus: opts => calls.push(opts), scrollIntoView: opts => calls.push(opts) })
  assert.deepEqual(calls, [{ preventScroll: true }, { block: 'center', inline: 'nearest' }])
  assert.deepEqual((await h.draw()).jumpRows, [])
})

test('task navigation survives opening a cold panel and supersedes stale requests', async t => {
  const h = await createHarness([WATCHING, SATISFIED])
  t.after(() => h.dispose())
  h.helpers.openTaskWatcher(WATCHING)
  const cold = await h.draw()
  assert.deepEqual(cold.jumpRows.map(row => row['aria-label']), [WATCHING.label])
  h.helpers.openTaskWatcher(SATISFIED)
  cold.jumpRows[0].ref({ isConnected: true, focus: () => assert.fail('stale row took focus') })
  assert.deepEqual((await h.draw()).jumpRows.map(row => row['aria-label']), [SATISFIED.label])
})

test('tasks are grouped per connection, with unknown connections last', async () => {
  const h = await createHarness([])
  try {
    const groups = h.helpers.groupTasks(
      [SATISFIED, WATCHING, { ...WATCHING, id: 'task_gone', connectionId: 'conn_gone' }],
      [CONNECTION_A, CONNECTION_B],
    )
    assert.deepEqual(
      groups.map((group) => [group.key, group.known, group.tasks.map((task) => task.id)]),
      [
        ['conn_a', true, ['task_watch']],
        ['conn_b', true, ['task_brief']],
        ['conn_gone', false, ['task_gone']],
      ],
    )
    assert.equal(groups[0].label, 'alpha')
    assert.deepEqual(h.helpers.groupTasks([], [CONNECTION_A]), [])
  } finally {
    await h.dispose()
  }
})

test('a watching row shows its kind, state, next sample, progress, last sample and brief', async () => {
  const h = await createHarness([WATCHING, SATISFIED])
  try {
    const collapsed = await h.draw()
    assert.ok(collapsed.words.includes('quiet server'))
    assert.ok(collapsed.words.includes('Session: Design session'))
    assert.doesNotMatch(collapsed.text, /Added:|load1 = 0.4/)
    assert.ok(!collapsed.words.includes('corner sweep'))
    collapsed.buttons.find((button) => button.text === 'History1').onClick()
    const rendered = await h.draw()
    assert.ok(rendered.words.includes('MCP key: reviewer'))
    assert.doesNotMatch(rendered.text, /Added:|brief:|all 8 corners converged/)
    assert.ok(rendered.words.includes('Task queue'), rendered.text)
    assert.ok(rendered.words.includes('alpha') && rendered.words.includes('beta'), 'one group per connection')
    assert.ok(rendered.words.includes('quiet server'))
    assert.ok(rendered.words.includes('server resource'), rendered.text)
    assert.ok(rendered.words.includes('watching'), rendered.text)
    assert.ok(rendered.words.includes('load1 < 4'), rendered.text)
    assert.match(rendered.text, /next sample: (?!—)\S/, 'a scheduled sample reads as a relative time')
    assert.ok(rendered.words.includes('consecutive: 2/3'), rendered.text)
    for (const b of taskButtons(rendered).filter(b => b.text === 'Latest sample')) b.onClick()
    const samples = await h.draw()
    assert.ok(samples.words.includes('load1 = 0.4'))
    assert.ok(rendered.words.includes('simulation'), rendered.text)
    assert.ok(rendered.words.includes('brief ready'), rendered.text)
    assert.ok(samples.words.includes('all 8 corners converged'))
    assert.ok(!samples.text.includes('Task task_brief is satisfied'))
  } finally {
    await h.dispose()
  }
})

test('a watching task cancels, a terminal task cleans, and a brief can be shown', async () => {
  const h = await createHarness([WATCHING, SATISFIED, DELIVERED])
  try {
    const collapsed = await h.draw()
    collapsed.buttons.find((button) => button.text === 'History2').onClick()
    const rendered = await h.draw()
    const buttons = taskButtons(rendered)
    assert.equal(buttons.filter((button) => button.text === 'Cancel').length, 2, 'a task that can still run offers Cancel')
    const clean = buttons.find((button) => button.text === 'Clean')
    assert.ok(clean, 'a terminal task offers Clean')
    assert.equal(rendered.text.includes('Task task_brief is satisfied'), false, 'the brief stays hidden until asked')

    const show = buttons.find((button) => button.text === 'Show brief')
    assert.ok(show, 'a task with a brief offers Show brief')
    show.onClick()
    const opened = await h.draw()
    assert.ok(opened.words.includes('Task task_brief is satisfied: the watched simulation finished.'), opened.text)
    assert.ok(taskButtons(opened).some((button) => button.text === 'Hide brief'))

    buttons.find((button) => button.text === 'Cancel').onClick()
    await settle()
    assert.deepEqual(h.calls.at(-1), {
      action: 'task.cancel',
      payload: { connection: 'conn_a', task: 'task_watch' },
      agentId: 'sess_1',
    })
    clean.onClick()
    await settle()
    assert.deepEqual(h.calls.at(-1), {
      action: 'task.clean',
      payload: { connection: 'conn_b', task: 'task_done' },
      agentId: 'sess_1',
    })
  } finally {
    await h.dispose()
  }
})

test('history alone expands and collapses, including failures and older tasks without metadata', async () => {
  const h = await createHarness([
    DELIVERED,
    { ...SATISFIED, state: 'error', origin: { kind: 'mcp', keyId: 'key_123' } },
    { ...WATCHING, state: 'cancelled', createdAt: undefined },
  ])
  try {
    const closed = await h.draw()
    assert.equal(taskButtons(closed).length, 0)
    closed.buttons.find(button => button.text === 'History2').onClick()
    const partial = await h.draw()
    assert.equal(taskButtons(partial).filter(button => button.text === 'Clean').length, 2)
    partial.buttons.find(button => button.text === 'History1').onClick()
    const opened = await h.draw()
    assert.ok(opened.words.includes('MCP key: key_123'))
    assert.ok(opened.words.includes('Unknown source'))
    assert.doesNotMatch(opened.text, /Added:|Invalid Date/)
    assert.equal(taskButtons(opened).filter((button) => button.text === 'Clean').length, 3)
    for (const button of opened.buttons.filter(b => b.text.startsWith('History'))) button.onClick()
    assert.equal(taskButtons(await h.draw()).length, 0)
  } finally {
    await h.dispose()
  }
})

test('Environment has no bridge row without an established remote connection', async t => {
  const agents = [{ sessionId: 'session-123' }]
  const h = await createHarness([], { runtimes: [
    { id: 'waiting', connectionId: 'conn_a', state: 'waiting', connectionStatus: 'daemon-waiting', agents },
    { id: 'down', connectionId: 'conn_b', state: 'running', connectionStatus: 'tunnel-down', agents },
    { id: 'local', connectionId: 'local', kind: 'local', state: 'running', connectionStatus: 'ok', agents },
  ] })
  t.after(() => h.dispose())
  const release = h.locale.activity.observe('session-123').subscribe(() => {})
  t.after(release)
  await settle()
  assert.deepEqual(h.slot('environment.row', { sessionId: 'session-123' }).types, [])
})

test('Environment shows one row per session connection and hides unrelated sessions and instances', async t => {
  const agents = [{ sessionId: 'current' }]
  const other = [{ sessionId: 'other' }]
  const h = await createHarness([], { runtimes: [
    { id: 'a1', connectionId: 'conn_a', state: 'running', agents, subInstanceName: 'One' },
    { id: 'a2', connectionId: 'conn_a', state: 'running', agents, subInstanceName: 'Two' },
    { id: 'a3', connectionId: 'conn_a', state: 'running', agents: other, subInstanceName: 'Private' },
    { id: 'b', connectionId: 'conn_b', state: 'running', agents },
    { id: 'c', connectionId: 'conn_c', kind: 'remote', state: 'running', name: 'Unused' },
  ] })
  t.after(() => h.dispose())
  t.after(h.locale.activity.observe('current').subscribe(() => {}))
  await settle()
  const rows = sessionId => h.slot('environment.row', { sessionId }).buttons.map(button => button.text)
  assert.deepEqual(rows('current'), ['alpha / One, Two' + CONNECTION_A.host, 'beta' + CONNECTION_B.host])
  assert.deepEqual(rows('other'), ['alpha / Private' + CONNECTION_A.host])
  assert.deepEqual(rows('unrelated'), [])
  assert.deepEqual(rows(undefined), [])
})

test('only a connected session watcher can expose its specific runtime without a direct call', async t => {
  const sim = { ...WATCHING, kind: 'wait_for_simulation', usesBridge: true, subInstanceId: 'one' }
  const h = await createHarness([sim, { ...sim, id: 'local', usesBridge: false, subInstanceId: 'two' },
    { ...WATCHING, id: 'probe', connectionId: 'conn_b' },
    { ...sim, id: 'other', subInstanceId: 'two', origin: { kind: 'dsh', sessionId: 'other' } },
    { ...sim, id: 'mcp', subInstanceId: 'two', origin: { kind: 'mcp', sessionId: 'session-123' } },
    { ...sim, id: 'old', subInstanceId: 'two', state: 'cancelled' }], { runtimes: [
    { id: 'a1', connectionId: 'conn_a', state: 'running', subInstanceId: 'one', subInstanceName: 'First' },
    { id: 'a2', connectionId: 'conn_a', state: 'running', subInstanceId: 'two', subInstanceName: 'Second' },
    { id: 'b', connectionId: 'conn_b', state: 'running' },
  ] })
  t.after(() => h.dispose())
  t.after(h.locale.activity.observe('session-123').subscribe(() => {}))
  await settle()
  const rows = h.slot('environment.row', { sessionId: 'session-123' })
  assert.deepEqual(rows.buttons.map(button => button.text), ['alpha / First' + CONNECTION_A.host])
})

test('session panel exposes active remote environments, previews session watches and jumps to the correct row', async t => {
  const sim = { ...WATCHING, connectionId: 'conn_b', label: 'Corners', kind: 'wait_for_simulation',
    lastSample: { ok: true, runs: [{ state: 'running', progress: 42, etaSeconds: 120 }, { state: 'finished', progress: 100 }] } }
  const h = await createHarness([WATCHING, sim, { ...sim, id: 'other', origin: { kind: 'dsh', sessionId: 'other' } },
    { ...sim, id: 'mcp', origin: { kind: 'mcp', sessionId: 'session-123' } }, { ...sim, id: 'old', state: 'delivered' }], {
    runtimes: [
      { id: 'a', connectionId: 'conn_a', state: 'running', agents: [{ sessionId: 'session-123' }] },
      { id: 'b', connectionId: 'conn_b', state: 'stopped' },
      { id: 'local', kind: 'local', name: 'Local', state: 'running' },
    ],
  })
  t.after(() => h.dispose())
  const activity = h.locale.activity
  assert.equal(activity.title(), 'Watched tasks')
  const source = activity.observe('session-123')
  const release = source.subscribe(() => {})
  t.after(release)
  await settle()
  const items = source.getSnapshot()
  assert.equal(items, source.getSnapshot())
  assert.deepEqual(items.map(item => [item.text, item.status]), [['quiet server', 'waiting'], ['Corners', 'running']])
  assert.notEqual(items[0].id, items[1].id)
  let dismissed = false
  const environment = h.slot('environment.row', { sessionId: 'session-123', dismissOverlay: () => { dismissed = true } })
  assert.equal(environment.buttons.length, 1)
  assert.match(environment.text, /alpha/)
  environment.buttons[0].onClick()
  assert.ok(dismissed)
  assert.equal(h.locale.openedTab, 'virtuoso-bridge')
  const preview = h.slot('activity.item.details', { sessionId: 'session-123', itemId: items[1].id })
  assert.match(preview.text, /beta/)
  assert.equal(preview.meters[0].value, 42)
  assert.equal(preview.segments.length, 2)
  assert.match(preview.clocks[0].text, /Elapsed\d+:\d+Remaining00:02Start\d{4}-\d\d-\d\d \d\d:\d\dETA\d{4}-\d\d-\d\d \d\d:\d\d/)
  assert.equal(preview.buttons.length, 0)
  assert.equal(items[1].action.kind, 'goto')
  items[1].action.onClick()
  assert.deepEqual((await h.draw()).jumpRows.map(row => row['aria-label']), ['Corners'])
})

test('simulation meters show aggregate and expandable per-run progress without mistaking 100% for success', async () => {
  const lastSample = { ok: true, progress: 68.6, etaSeconds: 151, phase: 'transient', runs: [
    { name: 'TT', progress: 100, state: 'finished', etaSeconds: 1 },
    { name: 'FF', progress: 100, state: 'running', etaSeconds: 2 },
    { name: 'SS', progress: 5.8, state: 'running', phase: 'startup', etaSeconds: 3720 },
    { name: 'DC', state: 'running', etaSeconds: null },
  ] }
  const h = await createHarness([{ ...WATCHING, kind: 'wait_for_simulation', lastSample }])
  try {
    const collapsed = await h.draw()
    assert.deepEqual(collapsed.meters.map((m) => m.value), [5.8])
    assert.ok(collapsed.words.includes('5.8%'))
    assert.ok(collapsed.words.includes('transient'))
    assert.match(collapsed.clocks[0].text, /est:01:02/)
    collapsed.buttons.find((b) => b.text === 'Runs4').onClick()
    const view = await h.draw()
    assert.deepEqual(view.meters.map((m) => [m['aria-label'], m.max, m.value]), [
      ['Simulation progress', 100, 5.8], ['TT', 100, 100], ['FF', 100, undefined], ['SS', 100, 5.8], ['DC', 100, undefined],
    ])
    assert.deepEqual(view.bars[2], ['running', 'bounce'])
    assert.equal(view.clocks[0].text.split('est:')[1], view.clocks[3].text.split('est:')[1])
    for (const text of ['Finished', 'Finalizing', 'startup', '01:02']) assert.ok(view.words.includes(text), text)
    assert.equal(view.words.filter(w => w.startsWith('next sample:')).length, 1)
    assert.equal(view.words.filter(word => word === ' / est:').length, 4)
  } finally {
    await h.dispose()
  }
})

test('run strip stays in run order and matches expanded meters, including a failure without progress', async t => {
  const runs = [
    { name: 'Queued', state: 'running', phase: 'waiting' },
    { name: 'TT', state: 'running', progress: 48 },
    { name: 'FF', state: 'failed' },
    { name: 'SS', state: 'finished', progress: 100 },
  ]
  const h = await createHarness([{ ...WATCHING, kind: 'wait_for_simulation', lastSample: { ok: true, runs } }])
  t.after(() => h.dispose())
  const collapsed = await h.draw()
  assert.deepEqual(collapsed.bars, [['failed', 'progress']])
  assert.deepEqual(collapsed.segments, [
    ['pending', 'Queued: Pending'], ['running', 'TT: Running'], ['failed', 'FF: Failed'], ['finished', 'SS: Finished'],
  ])
  collapsed.buttons.find(b => b.text === 'Runs4').onClick()
  const expanded = await h.draw()
  assert.deepEqual(expanded.segments, collapsed.segments)
  assert.deepEqual(expanded.bars.slice(1), [
    ['pending', 'solid'], ['running', 'progress'], ['failed', 'solid'], ['finished', 'progress'],
  ])
})

test('setup, resource waits and post-processing bounce; completed runs retain finished status', async t => {
  const sim = { ...WATCHING, kind: 'wait_for_simulation' }
  const finished = { state: 'finished', progress: 100 }
  const h = await createHarness([
    WATCHING,
    { ...sim, id: 'starting', lastSample: { ok: true, runs: [{ state: 'running', phase: 'initializing' }] } },
    { ...sim, id: 'processing', lastSample: { ok: true, progress: 100, phase: 'processing', runs: [finished, finished] } },
  ])
  t.after(() => h.dispose())
  const view = await h.draw()
  assert.deepEqual(view.bars, [['processing', 'bounce'], ['setup', 'bounce'], ['processing', 'bounce']])
  assert.deepEqual(view.segments, [['finished', '#1: Finished'], ['finished', '#2: Finished']])
})

test('non-simulation phases bounce despite retained percentages in the sidebar and hover preview', async t => {
  const tasks = ['setup', 'post-processing', 'finalizing'].map(phase => ({
    ...WATCHING, kind: 'wait_for_simulation', id: phase,
    lastSample: { ok: true, state: 'running', phase, progress: 100, runs: [{ state: 'running', progress: 100 }] },
  }))
  const h = await createHarness(tasks)
  t.after(() => h.dispose())
  const view = await h.draw()
  assert.deepEqual(view.bars, [['setup', 'bounce'], ['processing', 'bounce'], ['running', 'bounce']])
  const items = h.locale.activity.observe('session-123').getSnapshot()
  assert.equal(items.length, 3)
  for (const item of items) {
    const preview = h.slot('activity.item.details', { sessionId: 'session-123', itemId: item.id })
    assert.equal(preview.bars[0][1], 'bounce')
    assert.equal(preview.meters[0].value, undefined)
    assert.ok(!preview.words.includes('100%'))
  }
})

test('without aggregate progress the bar follows the latest ETA, then falls back to the lowest live percentage', async () => {
  const sim = { ...WATCHING, kind: 'wait_for_simulation' }
  const h = await createHarness([
    { ...sim, lastSample: { ok: true, runs: [{ progress: 12, etaSeconds: 60 }, { progress: 72, etaSeconds: 600 }] } },
    { ...sim, id: 'partial', lastSample: { ok: true, runs: [{ etaSeconds: 600 }, { progress: 20, etaSeconds: 100 }, { progress: 0 }] } },
  ])
  try {
    const view = await h.draw()
    assert.deepEqual(view.meters.map(m => m.value), [72, 0])
    assert.match(view.clocks[0].text, /est:00:10/)
  } finally {
    await h.dispose()
  }
})

test('task clock uses the latest live run estimate anchored to the sample time', async () => {
  const at = Date.now() - 90_000
  const lastSample = { ok: true, at, runs: [
    { state: 'running', etaSeconds: 300 },
    { state: 'failed', etaSeconds: 9000 },
    { state: 'running', phase: 'finalizing', etaSeconds: 8000 },
    { state: 'running' },
    { state: 'running', etaSeconds: 120 },
  ] }
  const h = await createHarness([{ ...WATCHING, kind: 'wait_for_simulation', lastSample }])
  try {
    const { clocks } = await h.draw()
    assert.match(clocks[0].text, /est:00:04/)
    assert.ok(clocks[0].title.endsWith(new Date(at + 300_000).toLocaleString()))
  } finally {
    await h.dispose()
  }
})

test('zero progress is measured; invalid progress is indeterminate and stale estimates stay hidden', async () => {
  const sim = { ...WATCHING, kind: 'wait_for_simulation' }
  const h = await createHarness([
    { ...sim, lastSample: { ok: true, progress: 0, etaSeconds: 9 } },
    { ...sim, id: 'invalid', lastSample: { ok: true, progress: 103, etaSeconds: -1 } },
    { ...SATISFIED, lastSample: { ok: true, progress: 100, etaSeconds: 43 } },
  ])
  try {
    const view = await h.draw()
    assert.deepEqual(view.meters.map(m => m.value), [0, undefined])
    assert.ok(view.words.includes('00:01'))
    view.buttons.find((b) => b.text === 'History1').onClick()
    const history = await h.draw()
    assert.ok(history.words.includes('100%'))
    assert.equal(history.words.filter(word => word === ' / est:').length, 2)
  } finally {
    await h.dispose()
  }
})

test('history uses reported wall time and opens the titled DSH session on double click', async () => {
  const h = await createHarness([{ ...WATCHING, state: 'delivered', kind: 'wait_for_simulation',
    lastSample: { ok: true, at: NOW, startedAt: NOW - 95000, endedAt: NOW, runtimeSeconds: 91 } }])
  try {
    const view = await h.draw()
    view.buttons.find(b => b.text === 'History1').onClick()
    const history = await h.draw()
    assert.match(history.clocks[0].text, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}00:01\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    assert.doesNotMatch(history.clocks[0].text, /est:/)
    assert.match(history.clocks[0].title, /Elapsed: 91s/)
    history.links.find(link => link.text === 'Session: Design session').onDoubleClick()
    assert.equal(h.locale.opened, 'session-123')
  } finally { await h.dispose() }
})

test('server folders are independent', async () => {
  const h = await createHarness([], { connections: [CONNECTION_A, { ...CONNECTION_B, host: 'other.example.com' }] })
  try {
    const view = await h.draw()
    view.buttons.find(b => b.text.includes(CONNECTION_A.host)).onClick()
    const folded = await h.draw()
    assert.ok(!folded.words.includes('alpha'))
    assert.ok(folded.words.includes('beta'))
  } finally { await h.dispose() }
})

test('percentage fallback yields total duration, unknown time stays blank', async () => {
  const at = Date.now()
  const task = { ...WATCHING, kind: 'wait_for_simulation', createdAt: at - 60000 }
  const h = await createHarness([{ ...task, lastSample: { ok: true, at, progress: 25 } },
    { ...task, id: 'none', lastSample: { ok: true, at } }])
  try {
    const { clocks } = await h.draw()
    assert.match(clocks[0].title, /Estimated duration: 4m/)
    assert.match(clocks[1].text, /est:--:--.* --:--$/)
    assert.doesNotMatch(clocks[1].title, /Estimated duration/)
  } finally { await h.dispose() }
})

test('history trash requires confirmation and targets only its own connection', async () => {
  const h = await createHarness([WATCHING, DELIVERED, { ...SATISFIED, connectionId: 'conn_a' }])
  try {
    const buttons = (await h.draw()).buttons.filter(b => b.text === 'Clear completed history')
    assert.equal(buttons.length, 2)
    assert.equal(buttons.filter(b => b.disabled).length, 1)
    const trash = buttons.find(b => !b.disabled)
    h.locale.confirm = () => false
    trash.onClick()
    assert.equal(h.calls.length, 0)
    h.locale.confirm = message => message.includes('beta')
    trash.onClick()
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'task.cleanHistory', payload: { connection: 'conn_b' }, agentId: 'sess_1' })
  } finally { await h.dispose() }
})

test('failed sample is identified even with its details folded', async () => {
  const h = await createHarness([{ ...WATCHING, lastSample: { ok: false, error: 'Read failed' } }])
  try {
    const view = await h.draw()
    assert.doesNotMatch(view.text, /Read failed/)
    view.buttons.find(b => b.text === 'Latest sample: Failed').onClick()
    assert.match((await h.draw()).text, /Read failed/)
  } finally { await h.dispose() }
})

test('durations over 99 hours do not wrap at midnight', async () => {
  const h = await createHarness([{ ...DELIVERED, kind: 'wait_for_simulation', lastSample: { ok: true, at: NOW, runtimeSeconds: 360121 } }])
  try {
    const view = await h.draw()
    view.buttons.find(b => b.text === 'History1').onClick()
    assert.ok((await h.draw()).words.includes('100:02'))
  } finally { await h.dispose() }
})

test('the queue shows an empty state instead of an empty card', async () => {
  const h = await createHarness([])
  try {
    const rendered = await h.draw()
    assert.ok(rendered.words.includes('Task queue'), rendered.text)
    assert.ok(rendered.words.includes('No watch tasks yet.'), rendered.text)
    assert.equal(taskButtons(rendered).length, 0)
  } finally {
    await h.dispose()
  }
})

test('an MCP session is identified by its token name and session id', async () => {
  const mcpSessionId = 'sess_0123456789abcdef01234567'
  const label = 'reviewer_' + mcpSessionId
  const h = await createHarness([], {
    agents: [
      { sessionId: label, calls: 3, lastUsedAt: NOW, active: true },
      { sessionId: 'dsh_session_0123456789', calls: 1, lastUsedAt: NOW, active: true },
    ],
    runtimes: [{ id: 'rt_1', connectionId: 'conn_a', name: 'alpha', state: 'running', agents: [{ sessionId: label, lastUsedAt: NOW }] }],
    mcp: { sessions: [{ id: mcpSessionId, label }] },
  })
  try {
    const rendered = await h.draw()
    // The agent row and the attached-agents line both name it in full.
    assert.ok(rendered.words.filter((word) => word === label).length >= 2, rendered.text)
    assert.equal(rendered.text.includes('review…'), false, 'an MCP label is never shortened')
    // A session that belongs to no token keeps the short form.
    assert.ok(rendered.words.includes('dsh_se…6789'), rendered.text)
  } finally {
    await h.dispose()
  }
})
