/**
 * A history entry shows what the call was asked to do and what came back, for
 * every tool and not only for scripts.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const CLIENT_SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const PANEL_KEY = '@nekomona/dsh-virtuoso-bridge/dashboard'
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

/** A React stub with a real hook store, so a click changes the next render. */
function createRenderer() {
  const stores = new Map()
  const cleanups = []
  let currentKey = ''
  let hookIndex = 0
  const nextHookKey = () => `${currentKey}#${hookIndex++}`
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const key = nextHookKey()
      if (!stores.has(key)) stores.set(key, typeof initial === 'function' ? initial() : initial)
      const set = (next) => stores.set(key, typeof next === 'function' ? next(stores.get(key)) : next)
      return [stores.get(key), set]
    },
    useEffect(effect) {
      const cleanup = effect()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    useCallback: (fn) => fn,
    useRef: (initial) => {
      const key = nextHookKey()
      if (!stores.has(key)) stores.set(key, { current: initial })
      return stores.get(key)
    },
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
      hookIndex = 0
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
      out.buttons.push({ path, text: textOf(node), onClick: node.props.onClick })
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

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

async function createHarness(state) {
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

  const previous = { fetch: globalThis.fetch, EventSource: globalThis.EventSource, bridge: globalThis.__DSH_VIRTUOSO_BRIDGE__ }
  globalThis.__DSH_VIRTUOSO_BRIDGE__ = { origin: 'http://127.0.0.1:7801', basePath: '/vb' }
  globalThis.EventSource = class {
    close() {
      this.closed = true
    }
  }
  globalThis.fetch = async (url) => {
    if (String(url).includes('/bootstrap')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
    return { ok: true, status: 200, json: async () => ({ ok: true, state }) }
  }

  return {
    /** The panel needs one render to open the state channel and one to read it. */
    async draw() {
      render(panel, { sessionId: 'sess_1' })
      await settle()
      return render(panel, { sessionId: 'sess_1' })
    },
    dispose() {
      for (const cleanup of [...cleanups, ...disposers].reverse()) {
        try {
          cleanup?.()
        } catch {
          // one cleanup must not block the rest
        }
      }
      globalThis.fetch = previous.fetch
      globalThis.EventSource = previous.EventSource
      globalThis.__DSH_VIRTUOSO_BRIDGE__ = previous.bridge
    },
  }
}

const AGENT = { sessionId: 'sess_1', calls: 1, lastUsedAt: NOW, active: true, labels: [] }

function stateWith(actions, agents = [AGENT]) {
  return {
    connections: [],
    runtimes: [],
    caches: [],
    setup: { installed: true },
    tasks: [],
    agents,
    actions,
    jobs: [],
    logs: [],
  }
}

/** Opens the agent row, then the named history entry. */
async function openEntry(h, label) {
  const listed = await h.draw()
  const agentHead = listed.buttons.find((button) => button.path.includes('AgentHistory'))
  assert.ok(agentHead, 'the agent row can be opened')
  agentHead.onClick()
  const opened = await h.draw()
  const entry = opened.buttons.find((button) => button.text.includes(label))
  assert.ok(entry, `the history entry ${label} is listed`)
  entry.onClick()
  return h.draw()
}

test('an API call entry shows its arguments and its answer', async () => {
  const h = await createHarness(
    stateWith([
      {
        id: 'act_1',
        kind: 'api.call',
        label: 'client.library.get()',
        state: 'succeeded',
        agentId: 'sess_1',
        startedAt: NOW,
        finishedAt: NOW,
        input: '{\n  "target": "client.library",\n  "method": "get",\n  "args": [\n    "analogLib"\n  ]\n}',
        output: '{"ok":true,"value":{"path":"/pdk/analogLib"}}',
      },
    ]),
  )
  try {
    const rendered = await openEntry(h, 'client.library.get()')
    assert.ok(rendered.words.includes('Input'), rendered.text)
    assert.match(rendered.text, /"method": "get"/)
    assert.match(rendered.text, /analogLib/)
    assert.ok(rendered.words.includes('Result'), rendered.text)
    assert.match(rendered.text, /\/pdk\/analogLib/)
    assert.equal(rendered.text.includes('No content.'), false, rendered.text)
  } finally {
    h.dispose()
  }
})

test('an execute_skill entry shows its SKILL source as code', async () => {
  const h = await createHarness(
    stateWith([
      {
        id: 'act_1',
        kind: 'api.call',
        label: 'client.execute_skill()',
        state: 'succeeded',
        agentId: 'sess_1',
        startedAt: NOW,
        finishedAt: NOW,
        meta: { target: 'client', method: 'execute_skill' },
        codePreview: '(getWorkingDir())',
        input: '{\n  "method": "execute_skill"\n}',
        output: '{"ok":true,"value":"/work"}',
      },
    ]),
  )
  try {
    const rendered = await openEntry(h, 'client.execute_skill()')
    assert.ok(rendered.words.includes('Code'), rendered.text)
    assert.ok(rendered.words.includes('(getWorkingDir())'), rendered.text)
    assert.match(rendered.text, /\/work/)
  } finally {
    h.dispose()
  }
})

test('a call the label already names is listed once', async () => {
  const h = await createHarness(
    stateWith(
      [
        {
          id: 'act_1',
          kind: 'api.call',
          label: 'client.library.get()',
          state: 'succeeded',
          agentId: 'sess_1',
          startedAt: NOW,
          finishedAt: NOW,
          input: '{}',
          output: '{}',
        },
      ],
      [{ ...AGENT, labels: [{ time: NOW, label: 'client.library.get', actionId: 'act_1' }] }],
    ),
  )
  try {
    const rendered = await openEntry(h, 'client.library.get()')
    const heads = rendered.buttons.filter((button) => button.text.includes('client.library.get'))
    assert.equal(heads.length, 1, rendered.text)
  } finally {
    h.dispose()
  }
})
