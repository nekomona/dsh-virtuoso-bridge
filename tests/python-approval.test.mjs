import assert from 'node:assert/strict'
import test from 'node:test'
import { registerTools } from '../lib/tools.js'

function harness(mode = 'workspace-write') {
  const defs = new Map()
  const calls = []
  const asks = []
  const services = {
    sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: process.cwd() }) },
    approval: { request: async req => { asks.push(req); return services.answer } },
  }
  const ctx = { get: name => services[name], on: () => () => {},
    tools: { register(def) { defs.set(def.name, def); return () => {} } } }
  const dispatch = async args => { calls.push(args); return { state: 'succeeded', ok: true } }
  registerTools({ ctx, manager: { runScript: dispatch, watcher: { submit: dispatch }, setup: { venvPython: process.execPath } }, log: () => {} })
  const exec = { callId: 'nested', rootCallId: 'root', agent: { session: {}, id: 'owner' }, signal: new AbortController().signal }
  const run = args => defs.get('virtuoso_bridge_script').execute({ action: 'run', description: 'probe', ...args }, exec)
  const watch = args => defs.get('virtuoso_bridge_watch_submit').execute({ kind: 'wait_for_simulation', ...args }, exec)
  return { run, watch, asks, calls, services, exec }
}
const request = { connection: 'lab', code: 'result = 1', sandbox_permissions: 'danger-full-access', justification: 'Read simulation results.' }

for (const action of ['run', 'watch']) {
  test(action + ' keeps long Python source out of approval titles and audit metadata', async () => {
    const h = harness()
    const code = 'print("source marker")\n'.repeat(500)
    const target = action === 'watch' ? { subInstance: 'design-a' } : { connection: undefined, runtime: 'rt_lab' }
    await h[action]({ ...request, ...target, code, justification: 'Inspect results. '.repeat(50) + '\n' + code })
    const [ask] = h.asks
    for (const title of [ask.reason, ask.displayReason.en, ask.displayReason.zh]) {
      assert.doesNotMatch(title, /source marker|Python source|[\r\n]/)
      assert.ok(title.length < 300)
      assert.ok(title.includes(action === 'watch' ? 'design-a' : 'rt_lab'))
    }
    assert.equal(h.calls.length, 0)
  })

  test(action + ' requires a fresh and explicit one-time approval', async () => {
    const h = harness()
    for (const answer of ['rejected', 'cancelled', 'unavailable', undefined]) {
      h.services.answer = answer
      await h[action](request)
      assert.equal(h.calls.length, 0)
    }
    h.services.answer = 'allowed-once'
    await h[action]({ ...request, path: 'mutable.py', code: undefined })
    assert.equal(h.asks.length, 4)
    assert.equal(h.calls.length, 0)
    await h[action](request)
    assert.equal(h.calls.length, 1)
    const ask = h.asks.at(-1)
    assert.equal(ask.signal, h.exec.signal)
    assert.equal(ask.callId, 'nested')
    assert.equal(ask.reason, ask.displayReason.en)
    assert.match(ask.reason, /lab.*Full access outside the sandbox.*credentials.*remote execution/)
    for (const title of [ask.displayReason.en, ask.displayReason.zh]) {
      assert.ok(title.includes(request.justification))
      assert.ok(!title.includes(request.code))
    }
    if (action === 'watch') assert.match(ask.reason, /recurring.*after restart/)
    else assert.equal(h.calls[0].singleUse, true)
    h.services.answer = 'rejected'
    await h[action](request)
    assert.equal(h.calls.length, 1)
    const readOnly = harness('read-only')
    readOnly.services.answer = 'allowed-once'
    await readOnly[action](request)
    assert.equal(readOnly.asks.length + readOnly.calls.length, 0)
  })
}

test('DSH owns confined jobs and cancellation aborts pending confinement', async () => {
  const h = harness()
  let hooks
  h.services.sandbox = { confine: (argv, policy, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason))
  }) }
  h.services.jobs = { start(spec) {
    assert.equal(spec.owner, 'owner')
    assert.deepEqual(spec.toolCall, { callId: 'nested', rootCallId: 'root' })
    hooks = spec.run()
    return 'vbpython-123'
  } }
  assert.match(await h.run({ code: 'result = 2' }), /DSH job: vbpython-123/)
  hooks.cancel()
  assert.equal((await hooks.done).status, 'killed')
  assert.equal(h.calls.length + h.asks.length, 0)
})
