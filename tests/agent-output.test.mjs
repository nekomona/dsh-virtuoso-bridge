import test from 'node:test'
import assert from 'node:assert/strict'
import { agentResponse, withoutCommandEcho } from '../lib/agent-output.js'
import { presentApiResult } from '../lib/api-output.js'
import { createFakeServer, issueToken, openSession, postJson } from './mcp-fixtures.mjs'

const cmd = 'echo ' + 'x'.repeat(995)
const args = { method: 'run_shell_command', args: [cmd] }
const value = { result: { status: 'success', output: 'done', metadata: { cmd }, execution_time: 0.2 } }

test('command suppression matches only submitted shell inputs and preserves recovery details', async t => {
  const compact = withoutCommandEcho(value, args)
  const text = (await presentApiResult({ action: 'call', args, value: compact })).text
  t.diagnostic(`DSH shell result: ${JSON.stringify(value, null, 2).length} -> ${text.length} chars`)
  assert.ok(text.length < 100)
  assert.equal(JSON.parse(text).result.output, 'done')
  assert.equal(value.result.metadata.cmd, cmd)
  for (const patch of [{ target: 'other' }, { args: ['different'] }, { method: 'other' }]) {
    assert.equal(withoutCommandEcho(value, { ...args, ...patch }), value)
  }
  const failure = { metadata: { cmd, request_handle: 'abc' }, errors: [`Shell command failed: ${cmd} (denied)`, 'details'], output: 'denied' }
  assert.deepEqual(withoutCommandEcho(failure, { method: args.method, kwargs: { cmd } }), {
    metadata: { request_handle: 'abc' }, errors: ['Shell command failed (denied)', 'details'], output: 'denied',
  })
})

test('HTTP agents get one compact representation in both catalogs, including nested operations', async t => {
  const { server, manager } = createFakeServer()
  t.after(() => server.dispose())
  manager.callApi = async () => value
  manager.getAgentState = () => ({ runtimes: [{ id: 'r', daemon: { ok: true } }], agents: [{ live: true, sessionId: 'private' }] })
  manager.runScript = async () => ({ id: 'j', state: 'succeeded', result: 0, codePreview: cmd, worker: { pid: 123 }, ciw: { lines: ['warning A'], warnings: 1 } })
  const { token } = await issueToken(server, { profile: 'extended', scope: 'admin' })
  for (const exposure of ['hybrid', 'full']) {
    await server.admin('mcp.configure', { exposure })
    const { auth, sessionId } = await openSession(server, token)
    const call = async (name, input) => {
      const { body } = await postJson(server, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }, { headers: { ...auth, 'mcp-session-id': sessionId } })
      const { result, error } = JSON.parse(body)
      assert.ifError(error)
      assert.deepEqual(Object.keys(result).sort(), ['content', 'isError'])
      assert.equal(result.content.length, 1)
      assert.equal(result.isError, false, body)
      assert.ok(!body.includes(cmd))
      return JSON.parse(result.content[0].text)
    }
    const shell = await call('vbridge_api_call', args)
    assert.deepEqual(shell, withoutCommandEcho(value, args))
    const status = await call('vbridge_status', { sections: ['runtime'] })
    assert.equal(status.state.runtime[0].id, 'r')
    assert.equal(status.state.agents, undefined)
    const job = await call('vbridge_script_run', { code: 'result=0', description: 'test' })
    assert.equal(job.result, 0)
    assert.match(job.ciw, /warning A/)
    assert.equal(job.worker, undefined)
    if (exposure === 'hybrid') assert.ok(Array.isArray((await call('vbridge_call', { operation: 'vbridge_connections', arguments: {} })).connections))
  }
})

test('preserve images, failed results, task leases and non-tool RPCs', () => {
  const image = { type: 'image', data: 'abc', mimeType: 'image/png' }
  const render = (method, data, isError = false) => agentResponse({ method }, { result: { content: [image], structuredContent: data, isError } }).result
  const lease = { brief: { body: 'x'.repeat(201000), leaseId: 'lease' } }
  const response = render('tasks/result', lease)
  assert.deepEqual(JSON.parse(response.content[0].text), lease)
  assert.deepEqual(response.content[1], image)
  assert.equal(render('tools/list', lease).structuredContent, lease)
  const error = render('tools/call', { error: { message: 'blocked' }, gated: ['x'] }, true)
  assert.equal(error.isError, true)
  assert.deepEqual(JSON.parse(error.content[0].text).gated, ['x'])
})
