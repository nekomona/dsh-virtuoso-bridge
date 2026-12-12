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
const ROTATED = 'tok_test'

/** A stable path segment: a component's source would make every path unreadable. */
const nameOf = (type) => (typeof type === 'function' ? type.name || 'component' : String(type))
const parentOf = (path) => path.slice(0, path.lastIndexOf('/'))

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
    if (node.type === 'pre') out.pres.push({ path, text: textOf(node) })
    if (typeof node.props?.onClick === 'function') {
      out.buttons.push({ path, text: textOf(node), onClick: node.props.onClick, disabled: node.props.disabled })
    }
    if (node.type === 'label') {
      const children = node.children ?? []
      const input = children.find((child) => child?.type === 'input' && child.props?.type === 'checkbox')
      if (input) {
        out.checks.push({
          path,
          text: textOf(node),
          checked: input.props.checked,
          disabled: input.props.disabled,
          onChange: input.props.onChange,
        })
      }
      const control = children.find((child) => child?.type === 'input' || child?.type === 'select')
      if (control && !input) {
        out.fields.push({ path, text: textOf(node), control: control.type, props: control.props })
      }
    }
    ;(node.children ?? []).forEach((child, index) => walk(child, out, `${path}/${nameOf(node.type)}[${index}]`))
  }

  return {
    react,
    cleanups,
    render(component, props) {
      const out = { words: [], types: [], buttons: [], checks: [], fields: [], pres: [] }
      walk(component(props), out, 'panel')
      return {
        text: out.words.join('\n'),
        words: out.words,
        types: out.types,
        buttons: out.buttons,
        checks: out.checks,
        fields: out.fields,
        pres: out.pres,
      }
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
      tokens: [
        {
          id: 'tok_a',
          name: 'reviewer',
          displayName: 'reviewer',
          keyHint: '9f2c',
          profile: 'core',
          scope: 'readOnly',
          createdAt: NOW - 60_000,
          lastUsedAt: NOW,
          sessions: [
            { id: 'sess_a', label: 'reviewer_sess_a', client: { name: 'test-client', version: '1.0' }, calls: 3, lastSeenAt: NOW, delivery: 'handles' },
          ],
        },
        {
          id: 'tok_b',
          name: '',
          displayName: 'qoder',
          keyHint: 'ab12',
          profile: 'extended',
          scope: 'admin',
          createdAt: NOW - 30_000,
          lastUsedAt: 0,
          sessions: [],
        },
      ],
      sessions: [
        { id: 'sess_a', label: 'reviewer_sess_a', client: { name: 'test-client', version: '1.0' }, calls: 3, lastSeenAt: NOW, delivery: 'handles' },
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
    if (target.includes('/action')) {
      const call = JSON.parse(options.body)
      calls.push(call)
      if (call.action === 'mcp.token.create') {
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 'tok_new', token: ROTATED } }) }
      }
    }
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

test('a session row under its token shows the delivery mode initialize detected', async () => {
  const h = await createHarness()
  try {
    const rendered = await h.open('MCP server')
    assert.ok(rendered.words.includes('Delivery: task handles'), rendered.text)
    // The session is identified the way the sidebar identifies it.
    assert.ok(rendered.words.includes('reviewer_sess_a'), rendered.text)
  } finally {
    await h.dispose()
  }
})

test('every issued token carries its own name, accessibility and sessions', async () => {
  const h = await createHarness()
  try {
    const rendered = await h.open('MCP server')
    assert.ok(rendered.words.includes('reviewer'), rendered.text)
    // A token without a name is shown under the name it falls back to.
    assert.ok(rendered.words.includes('qoder'), rendered.text)
    assert.ok(rendered.words.includes('…9f2c'), rendered.text)
    assert.ok(rendered.words.includes('No active sessions.'), rendered.text)

    const nameField = rendered.fields.find((field) => field.props.defaultValue === 'reviewer')
    assert.ok(nameField, rendered.text)
    assert.equal(nameField.props.placeholder, 'reviewer')
    nameField.props.onBlur({ target: { value: 'ci' } })
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.token.configure', payload: { id: 'tok_a', name: 'ci' } })

    // The server-wide defaults and each token have their own selects; this one is the token's.
    const profile = rendered.fields.find((field) => field.control === 'select' && field.props.value === 'core')
    assert.ok(profile, rendered.text)
    profile.props.onChange({ target: { value: 'extended' } })
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.token.configure', payload: { id: 'tok_a', profile: 'extended' } })

    const scope = rendered.fields.find((field) => field.control === 'select' && field.props.value === 'readOnly')
    assert.ok(scope, rendered.text)
    scope.props.onChange({ target: { value: 'standard' } })
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.token.configure', payload: { id: 'tok_a', scope: 'standard' } })

    const revokes = rendered.buttons.filter((button) => button.text === 'Revoke')
    assert.equal(revokes.length, 2, rendered.text)
    revokes.at(-1).onClick()
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.token.revoke', payload: { id: 'tok_b' } })

    const closes = rendered.buttons.filter((button) => button.text === 'Close')
    assert.equal(closes.length, 1, rendered.text)
    closes[0].onClick()
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.sessions.close', payload: { id: 'sess_a' } })
  } finally {
    await h.dispose()
  }
})

test('with no token issued the list says so and issuing one shows it once', async () => {
  const h = await createHarness({ mcp: { ...createState().mcp, tokens: [], sessions: [], tokenSet: false } })
  try {
    let rendered = await h.open('MCP server')
    assert.ok(rendered.words.includes('No token issued yet.'), rendered.text)
    assert.ok(rendered.words.includes('No token configured'), rendered.text)

    const issue = rendered.buttons.find((button) => button.text === 'Issue token')
    assert.ok(issue, rendered.text)
    issue.onClick()
    await settle()
    assert.deepEqual(h.calls.at(-1), { action: 'mcp.token.create', payload: {} })

    rendered = await h.draw()
    assert.ok(rendered.pres.some((pre) => pre.text === ROTATED), rendered.text)
  } finally {
    await h.dispose()
  }
})

test('the token copy sits beside the token and the JSON copy under the configuration', async () => {
  const clipboard = []
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: (text) => clipboard.push(text) } },
  })
  const h = await createHarness()
  try {
    let rendered = await h.open('MCP server')
    const issue = rendered.buttons.find((button) => button.text.includes('Issue token'))
    assert.ok(issue, rendered.text)
    issue.onClick()
    rendered = await h.draw()

    const token = rendered.pres.find((pre) => pre.text === ROTATED)
    assert.ok(token, rendered.text)
    const copy = rendered.buttons.find((button) => button.text === 'Copy')
    assert.ok(copy, rendered.text)
    assert.equal(parentOf(copy.path), parentOf(token.path), 'the token copy shares the token row')

    const config = rendered.pres.find((pre) => pre.text.includes('"mcpServers"'))
    assert.ok(config, rendered.text)
    const copyJson = rendered.buttons.find((button) => button.text === 'Copy JSON')
    assert.ok(copyJson, rendered.text)
    assert.ok(parentOf(copyJson.path).startsWith(parentOf(config.path)), 'the JSON copy belongs to the configuration field')
    assert.ok(rendered.words.indexOf('Copy JSON') > rendered.words.indexOf(config.text), 'the JSON copy sits below the configuration')

    copy.onClick()
    copyJson.onClick()
    assert.deepEqual(clipboard, [ROTATED, config.text])
  } finally {
    await h.dispose()
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator)
    else delete globalThis.navigator
  }
})
