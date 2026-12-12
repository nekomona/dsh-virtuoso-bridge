import test from 'node:test'
import assert from 'node:assert/strict'
import { registerTools } from '../lib/tools.js'
import { runnerEnvironment } from '../lib/confined-script.js'

test('desktop runner retains Node mode without host secrets or Node options', () => {
  const source = { ELECTRON_RUN_AS_NODE: '1', PATH: 'bin', NODE_OPTIONS: 'ignored', VB_SCRIPT_DAEMON_TOKEN: 'private' }
  assert.deepEqual(runnerEnvironment(process.execPath, source), { PATH: 'bin', ELECTRON_RUN_AS_NODE: '1' })
  assert.deepEqual(runnerEnvironment('other-runner', source), { PATH: 'bin' })
})

for (const mode of ['read-only', 'workspace-write']) {
  test(mode + ': provider receives session policy before any script read; no fallback', async () => {
    const session = {}
    const policy = { mode, workspaceRoot: process.cwd(), additionalWritableRoots: [] }
    const defs = new Map()
    let attempts = 0
    const services = {
      sandboxPolicy: { resolve(request) { assert.equal(request.session, session); return policy } },
      sandbox: { async confine(argv, resolved) {
        assert.equal(resolved, policy)
        assert.equal(argv[0], process.execPath)
        assert.ok(argv.at(-1).endsWith('vb_confined.py'))
        attempts++
        throw new Error('fixture provider unavailable')
      } },
    }
    const ctx = {
      get: name => services[name], on: () => () => {},
      tools: { register(def) { defs.set(def.name, def); return () => {} } },
    }
    const manager = { setup: { venvPython: process.execPath }, runScript: () => assert.fail('unconfined') }
    registerTools({ ctx, manager, log: () => {} })
    const run = source => defs.get('virtuoso_bridge_script').execute(
      { action: 'run', description: 'probe', ...source }, { agent: { session } })
    assert.match(await run({ path: 'not-present.py' }), /fixture provider unavailable/)
    assert.match(await run({ code: 'result = 1' }), /fixture provider unavailable/)
    assert.match(await run({ code: 'result = 1', connect: true }), /require Full access/)
    assert.equal(attempts, 2)
  })
}
