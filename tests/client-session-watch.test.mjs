import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('trailing VB badge shares one dashboard stream and tracks only active DSH watches', async t => {
  let definition, badge, action, opened, subscribe, watchStatus
  const streams = [], styles = [], cleanups = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore(listen, read) { subscribe = listen; return read() },
  }
  const document = {
    querySelector: () => null,
    createElement: () => ({ dataset: {}, remove() {} }),
    head: { appendChild: style => styles.push(style.textContent) },
  }
  const window = { __ModuleLoader__: { load(value) { definition = value } } }
  const task = { state: 'watching', origin: { kind: 'dsh', sessionId: 'a' } }
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, state: { tasks: [task] } }) })
  class EventSource {
    constructor() { streams.push(this) }
    close() { this.closed = true }
  }
  new Function('window', 'document', 'require', 'fetch', 'EventSource', 'location', source)(
    window, document, () => react, fetch, EventSource, new URL('http://localhost/'),
  )
  definition.factory(() => react).apply({
    locale: { bind: () => key => key, register() {} },
    effect: run => run(), sidebarRightTabs: { register() {} },
    sidebarRight: { openTab(kind) { opened = kind } },
    slots: {
      inject: (_, run) => run(),
      register(slot, component) {
        if (slot.name === 'sidebar.session.row.trailing') badge = component
        if (slot.name === 'sidebar.workspaces.session.row.action') action = component
        if (slot.name === 'conversation.session.panel.activity.item.status' && slot.key === 'virtuoso-bridge') watchStatus = component
      },
    },
  })
  t.after(() => cleanups.forEach(fn => fn()))
  for (const sessionId of ['a', 'b']) {
    assert.equal(badge({ sessionId }), null)
    cleanups.push(subscribe(() => {}))
  }
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(streams.length, 1)
  const icon = badge({ sessionId: 'a' })
  assert.deepEqual(icon.children, ['VB'])
  assert.equal(icon.props.className, 'vb-session-watch')
  for (const status of ['waiting', 'running']) assert.deepEqual(watchStatus({ status, itemId: 'demo' }), icon)
  assert.match(styles.join(''), /\.vb-session-watch::before\{[^}]*animation:vb-watch-orbit/)
  assert.equal(badge({ sessionId: 'b' }), null)
  assert.equal(action({ sessionId: 'b' }), null)
  const hover = action({ sessionId: 'a' })
  assert.equal(hover.type, 'button')
  assert.deepEqual(hover.children, [icon])
  hover.props.onClick()
  assert.equal(opened, 'virtuoso-bridge')
  const update = tasks => streams[0].onmessage({ data: JSON.stringify({ type: 'state', state: { tasks } }) })
  update([task, task])
  assert.deepEqual(badge({ sessionId: 'a' }).children, ['VB'])
  update([{ ...task, state: 'satisfied' }, { ...task, origin: { kind: 'mcp', sessionId: 'a' } }])
  assert.equal(badge({ sessionId: 'a' }), null)
  streams[0].onmessage({ data: JSON.stringify({ type: 'state', state: { tasks: [], watchedSessionIds: ['b'] } }) })
  assert.deepEqual(badge({ sessionId: 'b' }).children, ['VB'])
  cleanups.pop()()
  assert.ok(!streams[0].closed)
  cleanups.pop()()
  assert.ok(streams[0].closed)
})
