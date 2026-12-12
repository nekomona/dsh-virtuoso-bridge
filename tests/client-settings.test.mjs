/**
 * The configuration panel switches: the task watcher switch applies live
 * through the task.watcher action, the parity switch configures the MCP
 * server, and every session row shows the delivery mode initialize detected.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const CLIENT_SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const NOW = 1_700_000_000_000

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
 * A React stub with a real hook store, keyed by position, and effects that
 * re-run only when their dependencies change: a section folds on click and
 * stays folded, exactly as it does in the browser.
 */
function createRenderer() {
  const stores = new Map()
  const effects = new Map()
  const cleanups = []
  let currentKey = ''
  let hookIndex = 0

  const nextKey = () => `${currentKey}#${hookIndex++}`

  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const key = nextKey()
      if (!stores.has(key)) stores.set(key, typeof initial === 'function' ? initial() : initial)
      const set = (next) => stores.set(key, typeof next === 'function' ? next(stores.get(key)) : next)
      return [stores.get(key), set]
    },
    useEffect(effect, deps) {
      const key = nextKey()
      const previous = effects.get(key)
      const unchanged =
        previous &&
        deps &&
        previous.deps &&
        deps.length === previous.deps.length &&
        deps.every((value, index) => value === previous.deps[index])
      if (unchanged) return
      previous?.cleanup?.()
      const cleanup = effect()
      const entry = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
      effects.set(key, entry)
      if (entry.cleanup) cleanups.push(entry.cleanup)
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
      const previousKey = currentKey
      const previousIndex = hookIndex
      currentKey = key
      hookIndex = 0
      let rendered
      try {
        rendered = node.type({ ...node.props, children: node.children })
      } finally {
        currentKey = previousKey
        hookIndex = previousIndex
      }
      walk(rendered, out, key)
      return
    }
    out.types.push(node.type)
    if (typeof node.props?.onClick === 'function') {
      out.buttons.push({ path, text: textOf(node), onClick: node.props.onClick, disabled: node.props.disabled })
    }
    if (node.type === 'label') {
      const input = (node.children ?? []).find((child) => child?.type === 'input' && child.props?.type === 'checkbox')
      if (input) {
        out.checks.push({
          path,
          text: textOf(node),
          checked: input.props.checked,
          disabled: input.props.disabled,
          onChange: input.props.onChange,
        })
      }
    }
    ;(node.children ?? []).forEach((child, index) => walk(child, out, `${path}/${String(node.type)}[${index}]`))
  }

  return {
    react,
    cleanups,
    render(component, props) {
      const out = { words: [], types: [], buttons: [], checks: [] }
      walk(component(props), out, 'panel')
      return { text: out.words.join('\n'), words: out.words, types: out.types, buttons: out.buttons, checks: out.checks }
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

function createState(overrides = {}) {
  return {
    connections: [],
    runtimes: [],
    actions: [],
    agents: [],
    caches: [],
    logs: [],
    jobs: [],
    tasks: [],
    setup: { installed: true },
    settings: {
      source: {},
      pythonPath: '',
      autoInstall: false,
      autoStart: [],
      defaultConnection: '',
      logToCiw: false,
      ciwReport: true,
      maxScripts: 4,
      cacheDir: '',
      installSshExtra: true,
      defaultRemoteScratchRoot: '',
      taskWatcher: true,
    },
    mcp: {
      enabled: true,
      profile: 'extended',
      scope: 'admin',
      parityTools: true,
      delivery: 'auto',
      watcher: true,
      tokenSet: true,
      tokenCreatedAt: NOW,
      endpoint: 'http://127.0.0.1:7801/vb/__dsh/virtuoso-bridge/mcp',
      sessions: [
        { id: 'sess_a', client: { name: 'test-client', version: '1.0' }, calls: 3, lastSeenAt: NOW, delivery: 'handles' },
      ],
    },
    ...overrides,
  }
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Applies the plugin against a stubbed dashboard transport and renders the configuration panel. */
async function createHarness(stateOverrides = {}) {
  const document = createDocumentStub()
  const { react, cleanups, render } = createRenderer()
  let definition
  const window = { __ModuleLoader__: { load: (value) => { definition = value } } }
  new Function('window', 'document', 'require', CLIENT_SOURCE)(window, document, () => react)
  const plugin = definition.factory(() => react)
  const registrations = []
  const locale = { maps: {} }
  const disposers = applyPlugin(plugin, { registrations, locale })
  const panel = registrations.find((entry) => entry.definition.name === 'main')?.component
  assert.equal(typeof panel, 'function', 'the configuration panel is registered')

  const previous = {
    fetch: globalThis.fetch,
    EventSource: globalThis.EventSource,
    bridge: globalThis.__DSH_VIRTUOSO_BRIDGE__,
  }
  const state = createState(stateOverrides)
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
    /** The page needs one render to open the state channel, one to read it and one to build its draft. */
    async draw() {
      let rendered
      for (let attempt = 0; attempt < 3; attempt += 1) {
        rendered = render(panel, {})
        await settle()
      }
      return render(panel, {})
    },
    /** A collapsed section only renders its body once its fold is clicked. */
    async open(title) {
      let rendered = await this.draw()
      const fold = rendered.buttons.find((button) => button.text.includes(title))
      assert.ok(fold, `the ${title} section is rendered`)
      fold.onClick()
      rendered = render(panel, {})
      await settle()
      return render(panel, {})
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

test('the task watcher switch applies live through the dashboard action', async () => {
  const h = await createHarness()
  try {
    const rendered = await h.open('Task watcher')
    const toggle = rendered.checks.find((check) => check.text.includes('Watch long-horizon conditions'))
    assert.ok(toggle, rendered.text)
    assert.equal(toggle.checked, true)

    toggle.onChange({ target: { checked: false } })
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'task.watcher', payload: { enabled: false } })
  } finally {
    await h.dispose()
  }
})

test('a switched-off watcher renders unchecked and an unavailable ledger says so', async () => {
  const h = await createHarness({ settings: { ...createState().settings, taskWatcher: false }, mcp: { ...createState().mcp, watcher: false } })
  try {
    const rendered = await h.open('Task watcher')
    const toggle = rendered.checks.find((check) => check.text.includes('Watch long-horizon conditions'))
    assert.equal(toggle.checked, false)
    assert.equal(rendered.text.includes('The ledger could not be opened'), false, 'a switched-off watcher is not reported as broken')
  } finally {
    await h.dispose()
  }

  const broken = await createHarness({ mcp: { ...createState().mcp, watcher: false } })
  try {
    const rendered = await broken.open('Task watcher')
    assert.ok(rendered.words.includes('The ledger could not be opened; see the plugin log.'), rendered.text)
  } finally {
    await broken.dispose()
  }
})

test('the parity switch configures the MCP server', async () => {
  const h = await createHarness()
  try {
    const rendered = await h.open('MCP server')
    const toggle = rendered.checks.find((check) => check.text.includes('Also offer the stock MCP tool names'))
    assert.ok(toggle, rendered.text)
    assert.equal(toggle.checked, true)

    toggle.onChange({ target: { checked: false } })
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.configure', payload: { parityTools: false } })
  } finally {
    await h.dispose()
  }
})

test('a session row shows the delivery mode initialize detected', async () => {
  const h = await createHarness()
  try {
    const rendered = await h.open('MCP server')
    assert.ok(rendered.words.includes('Delivery: task handles'), rendered.text)
  } finally {
    await h.dispose()
  }
})
