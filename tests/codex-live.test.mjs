import assert from 'node:assert/strict'
import test from 'node:test'
import { createWatchHarness, issueToken, openSession, postJson, RUNNING, FINISHED } from './mcp-fixtures.mjs'

// Explicit opt-in: sends a real notification. Credentials and tasks are ephemeral.
test('live: authenticated MCP watch queues to a dedicated Codex thread', {
  skip: process.env.VB_CODEX_LIVE !== 'dedicated-thread', timeout: 90_000,
}, async t => {
  const executable = process.env.VB_CODEX_EXECUTABLE
  const threadId = process.env.VB_CODEX_TEST_THREAD
  assert.ok(executable && threadId, 'set the native executable and a dedicated test thread')
  let finished = false
  const h = await createWatchHarness({ checker: () => finished ? FINISHED : RUNNING, delivery: 'pull' })
  try {
    const issued = await issueToken(h.server, { name: 'isolated-test', scope: 'standard', profile: 'extended',
      codex: { enabled: true, executable, threadId, resume: true } })
    const session = await openSession(h.server, issued.token)
    const headers = { ...session.auth, 'mcp-session-id': session.sessionId }
    const response = await postJson(h.server, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
      name: 'vbridge_task_submit', arguments: { kind: 'wait_for_simulation', code: 'print(1)',
        wake: { adapter: 'codex', thread_id: threadId, resume: true } },
    } }, { headers })
    const body = JSON.parse(response.body)
    const task = JSON.parse(body.result?.content?.[0]?.text ?? '{}').task
    assert.equal(task?.state, 'watching', body.error?.message || body.result?.content?.[0]?.text)
    assert.equal(task.origin.keyId, issued.id)
    const ledger = h.watcher.ledger
    const record = ledger.recordDelivery.bind(ledger)
    const queued = new Promise(resolve => {
      ledger.recordDelivery = async (connection, entry, options) => {
        const result = await record(connection, entry, options)
        if (entry.channel === 'codex.queue' && entry.outcome !== 'dispatching') resolve(result)
        return result
      }
    })
    finished = true
    h.clock.at += task.pollIntervalMs + 1
    await h.tick()
    const result = await queued
    t.diagnostic(JSON.stringify({ task: task.id, outcome: result.outcome, error: result.error }))
    assert.equal(result.outcome, 'queued')
    assert.equal(result.target, threadId)
    const [brief] = await ledger.briefs(task.connectionId, task.id)
    assert.equal(brief.state, 'pending', 'queuing alone must not acknowledge the notification')
  } finally {
    await h.dispose()
  }
})
