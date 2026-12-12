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
  const cleanups = []
  let currentKey = ''
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const key = currentKey
      if (!stores.has(key)) stores.set(key, typeof initial === 'function' ? initial() : initial)
      const set = (next) => stores.set(key, typeof next === 'function' ? next(stores.get(key)) : next)
      return [stores.get(key), set]
    },
    useEffect(effect) {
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
    if (typeof node.props?.onClick === 'function') {
      out.buttons.push({ path, text: textOf(node), onClick: node.props.onClick, disabled: node.props.disabled })
    }
    ;(node.children ?? []).forEach((child, index) => walk(child, out, `${path}/${String(node.type)}[${index}]`))
  }

  return {
    react,
    cleanups,
    render(component, props) {
      const out = { words: [], types: [], buttons: [] }
      walk(component(props), out, 'panel')
      return { text: out.words.join('\n'), words: out.words, types: out.types, buttons: out.buttons }
    },
  }
}

function applyPlugin(plugin, { registrations, locale }) {
  const disposers = []
  const ctx = {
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
    sidebarRight: {},
    layout: { selectPanel() {} },
    get: () => undefined,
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
  const window = { __ModuleLoader__: { load: (value) => { definition = value } } }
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
    helpers: plugin.apply.__test,
    /** The panel needs one render to open the state channel and one to read it. */
    async draw() {
      render(panel, { sessionId: 'sess_1' })
      await settle()
      return render(panel, { sessionId: 'sess_1' })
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
    const rendered = await h.draw()
    assert.ok(rendered.words.includes('Task queue'), rendered.text)
    assert.ok(rendered.words.includes('alpha') && rendered.words.includes('beta'), 'one group per connection')
    assert.ok(rendered.words.includes('quiet server'))
    assert.ok(rendered.words.includes('server resource'), rendered.text)
    assert.ok(rendered.words.includes('watching'), rendered.text)
    assert.ok(rendered.words.includes('load1 < 4'), rendered.text)
    assert.match(rendered.text, /next sample: (?!—)\S/, 'a scheduled sample reads as a relative time')
    assert.ok(rendered.words.includes('consecutive: 2/3'), rendered.text)
    assert.ok(rendered.words.includes('last sample: load1 = 0.4'), rendered.text)
    assert.ok(rendered.words.includes('brief: none yet'), rendered.text)
    assert.ok(rendered.words.includes('simulation'), rendered.text)
    assert.ok(rendered.words.includes('brief ready'), rendered.text)
    assert.ok(rendered.words.includes('brief: pending'), rendered.text)
    assert.ok(rendered.words.includes('last sample: all 8 corners converged'), rendered.text)
  } finally {
    await h.dispose()
  }
})

test('a watching task cancels, a terminal task cleans, and a brief can be shown', async () => {
  const h = await createHarness([WATCHING, SATISFIED, DELIVERED])
  try {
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
