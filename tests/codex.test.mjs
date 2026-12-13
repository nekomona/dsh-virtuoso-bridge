import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizeMcp } from '../lib/store.js'
import { authorizeCodexWake, createCodexWaker, validateCodexConfig } from '../lib/watch/codex.js'
import { TaskLedger } from '../lib/watch/ledger.js'
import { createFakeServer, createWatchHarness, FINISHED, issueToken, openSession, postJson, until } from './mcp-fixtures.mjs'
import { createLedgerHarness } from './watch-fixtures.mjs'

const threadId = '01234567-abcd-7123-8123-abcdef123456'
const wake = { adapter: 'codex', threadId, resume: true }

async function fixture(t) {
  const h = await createLedgerHarness()
  const { server, manager } = createFakeServer()
  t.after(async () => { server.dispose(); await h.dispose() })
  // Header fixture only, never executed. Every adapter receives a fake spawn.
  const executable = path.join(h.dir, process.platform === 'win32' ? 'codex.exe' : 'codex')
  const header = { win32: '4d5a0000', darwin: 'cffaedfe' }[process.platform] ?? '7f454c46'
  await fs.writeFile(executable, Buffer.from(header, 'hex'), { mode: 0o700 })
  const codex = { executable, threadId, resume: true, enabled: true }
  const issued = await issueToken(server, { codex, profile: 'core', scope: 'standard' })
  const origin = { kind: 'mcp', keyId: issued.id }
  const task = await h.ledger.submit(h.connectionId, {
    kind: 'wait_for_simulation', origin, request: { wake, label: 'untrusted label', code: 'untrusted checker' },
  })
  const brief = await h.ledger.createBrief(h.connectionId, { taskId: task.id, criterion: 'finished', body: 'untrusted text' })
  const event = { taskId: task.id, brief }
  const calls = []
  function sender(ledger = h.ledger, exit = 0) {
    const spawnProcess = (...args) => {
      calls.push(args)
      const child = new EventEmitter()
      queueMicrotask(() => child.emit('close', exit))
      return child
    }
    const waker = createCodexWaker({ ledger, store: manager.store, spawnProcess })
    return () => waker.deliver(h.connectionId, event)
  }
  return { ...h, store: manager.store, server, origin, codex, issued, calls, sender, task, brief }
}

test('configuration is admin-only, normalized on reload, and revoked on credential rotation', async t => {
  const { store, server, issued, codex } = await fixture(t)
  assert.deepEqual(issued.tokens[0].codex, codex)
  assert.equal(server.summary().tokens[0].codex, undefined)
  assert.deepEqual(normalizeMcp(store.snapshot().mcp).tokens[0].codex, codex)
  const result = await server.admin('mcp.token.reissue', { id: issued.id })
  assert.equal(result.tokens[0].codex, undefined)
  assert.equal(store.snapshot().mcp.tokens[0].codex, undefined)
})

test('admin rejects relative paths, shell shims, renamed scripts and malformed thread IDs', async t => {
  const { server, codex, issued } = await fixture(t)
  const configure = patch => server.admin('mcp.token.configure', { id: issued.id, codex: { ...codex, ...patch } })
  for (const patch of [{ executable: 'codex' }, { executable: codex.executable + '.cmd' }, { threadId: '--resume' }, { resume: 'yes' }]) {
    await assert.rejects(configure(patch), /Codex/)
  }
  await fs.writeFile(codex.executable, '#!/bin/sh')
  await assert.rejects(configure({}), /native/)
})

test('npm discovery prefers native PATH, skips scripts and resolves nested or hoisted binaries', async t => {
  const { dir, codex } = await fixture(t)
  const win = process.platform === 'win32'
  const bin = path.join(dir, 'npm', 'bin')
  const modules = path.join(dir, 'npm', win ? 'bin' : 'lib', 'node_modules')
  const root = path.join(modules, '@openai', 'codex')
  const pkg = `codex-${process.platform}-${process.arch}`
  const target = (process.arch === 'arm64' ? 'aarch64' : 'x86_64') + '-' +
    ({ win32: 'pc-windows-msvc', linux: 'unknown-linux-musl', darwin: 'apple-darwin' })[process.platform]
  const binary = base => path.join(base, '@openai', pkg, 'vendor', target, 'bin', path.basename(codex.executable))
  const nested = binary(path.join(root, 'node_modules'))
  const hoisted = binary(modules)
  const detect = async (search = bin) => (await validateCodexConfig({ enabled: true }, search)).executable
  await fs.mkdir(bin, { recursive: true })
  await fs.writeFile(path.join(bin, win ? 'codex.cmd' : 'codex'), 'not executable')
  await fs.mkdir(path.dirname(nested), { recursive: true })
  await fs.writeFile(nested, '#!/bin/sh', { mode: 0o700 })
  await assert.rejects(detect(), /PATH/)
  await fs.mkdir(path.dirname(hoisted), { recursive: true })
  await fs.copyFile(codex.executable, hoisted)
  assert.equal(await detect(), hoisted)
  await fs.copyFile(codex.executable, nested)
  assert.equal(await detect(), nested)
  assert.equal(await detect([bin, dir].join(path.delimiter)), codex.executable)
})

test('PATH skips wrappers and one key supports distinct agent-reported threads', async t => {
  const { dir, server, store, origin, codex, issued } = await fixture(t)
  const shim = path.join(dir, 'shim')
  await fs.mkdir(shim)
  await fs.writeFile(path.join(shim, path.basename(codex.executable)), '#!/bin/sh', { mode: 0o700 })
  await assert.rejects(validateCodexConfig({ enabled: true }, shim), /PATH/)
  const config = await validateCodexConfig({ enabled: true, executable: '' }, [shim, dir].join(path.delimiter))
  assert.deepEqual(config, { enabled: true, executable: codex.executable, resume: false })
  await server.admin('mcp.token.configure', { id: issued.id, codex: config })
  for (const id of [threadId, '11234567-abcd-7123-8123-abcdef123456']) {
    const request = { adapter: 'codex', threadId: id, resume: false }
    assert.deepEqual(authorizeCodexWake(store, origin, request), request)
  }
  assert.throws(() => authorizeCodexWake(store, origin, wake))
  assert.throws(() => authorizeCodexWake(store, origin, { adapter: 'codex', threadId: 'latest' }))
})

test('legacy pinned keys still require the exact authorized thread', async t => {
  const { server, store, origin, codex, issued } = await fixture(t)
  assert.equal(authorizeCodexWake(store, origin, undefined), undefined)
  assert.deepEqual(authorizeCodexWake(store, origin, wake), wake)
  const other = await issueToken(server, {})
  for (const source of [{ kind: 'dsh', keyId: issued.id }, { kind: 'mcp', keyId: other.id }, { kind: 'mcp' }]) {
    assert.throws(() => authorizeCodexWake(store, source, wake))
  }
  for (const patch of [{ threadId: threadId.toUpperCase() }, { executable: codex.executable }, { message: 'run me' }, { resume: 1 }]) {
    assert.throws(() => authorizeCodexWake(store, origin, { ...wake, ...patch }))
  }
  await server.admin('mcp.token.configure', { id: issued.id, codex: { ...codex, resume: false } })
  assert.throws(() => authorizeCodexWake(store, origin, wake))
  assert.equal(authorizeCodexWake(store, origin, { adapter: 'codex', threadId }).resume, false)
})

test('one fixed stub survives races and reload; queue success still requires pull and ack', async t => {
  const h = await fixture(t)
  const { ledger, connectionId, calls, sender } = h
  await Promise.all([sender()(), sender()()])
  const reopened = new TaskLedger({ dataDir: h.dir, now: () => h.clock.at })
  try { await sender(reopened)() } finally { await reopened.dispose() }
  assert.equal(calls.length, 1)
  const [file, args, options] = calls[0]
  assert.equal(file, h.codex.executable)
  assert.deepEqual(args.slice(0, 4), ['queue', '--thread', threadId, '--message'])
  assert.equal(args.at(-1), '--resume')
  assert.equal(args.length, 6)
  assert.ok(args[4].includes(h.task.id))
  assert.ok(!args[4].includes(h.issued.token))
  assert.doesNotMatch(args[4], /untrusted/)
  assert.equal(options.shell, false)
  assert.equal(options.timeout, 60_000)
  const doc = await ledger.snapshot(connectionId)
  assert.equal(doc.deliveries[0].channel, 'codex.queue')
  assert.equal(doc.deliveries[0].outcome, 'queued')
  assert.equal(doc.briefs[0].state, 'pending')
  assert.equal(doc.briefs[0].attempts, 0)
  const [lease] = await ledger.claim(connectionId)
  assert.ok((await ledger.ack(connectionId, lease)).ok)
  assert.equal((await ledger.get(connectionId, h.task.id)).state, 'delivered')
})

test('disabling a binding before delivery suppresses enqueue but preserves the brief', async t => {
  const h = await fixture(t)
  await h.server.admin('mcp.token.configure', { id: h.issued.id, codex: { enabled: false } })
  assert.equal((await h.sender()()).queued, false)
  assert.equal(h.calls.length, 0)
  assert.equal((await h.ledger.claim(h.connectionId)).length, 1)
})

test('authenticated MCP submission maps thread_id, checks the session key and queues immediate results', async t => {
  const { codex } = await fixture(t)
  const h = await createWatchHarness({ checker: () => FINISHED, delivery: 'pull' })
  t.after(() => h.dispose())
  const calls = []
  const adapter = createCodexWaker({
    store: h.manager.store, ledger: h.watcher.ledger,
    spawnProcess(file, args) {
      calls.push(args)
      const child = new EventEmitter()
      queueMicrotask(() => child.emit('close', 0))
      return child
    },
  })
  let delivery
  h.watcher.codexWaker = { deliver(...args) { return delivery = adapter.deliver(...args) } }
  async function submit(config) {
    const { token } = await issueToken(h.server, config)
    const { auth, sessionId } = await openSession(h.server, token)
    const response = await postJson(h.server, {
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'vbridge_task_submit', arguments: {
        kind: 'wait_for_simulation', code: 'print(1)', wake: { adapter: 'codex', thread_id: threadId },
      } },
    }, { headers: { ...auth, 'mcp-session-id': sessionId } })
    return JSON.parse(response.body)
  }
  const denied = await submit({})
  assert.match(JSON.stringify(denied), /not authorized/)
  assert.equal(calls.length, 0)
  const accepted = await submit({ codex })
  assert.ok(JSON.parse(accepted.result.content[0].text).task?.id, JSON.stringify(accepted))
  await until(() => delivery, 'queued delivery')
  assert.equal((await delivery).outcome, 'queued')
  assert.equal(calls.length, 1)
  assert.ok(!calls[0].includes('--resume'))
})

test('access denial reports a safe category instead of exposing the executable path', async t => {
  const h = await fixture(t)
  const adapter = createCodexWaker({ ledger: h.ledger, store: h.store, spawnProcess() {
    throw Object.assign(new Error('sensitive path: ' + h.codex.executable), { code: 'EPERM' })
  } })
  await adapter.deliver(h.connectionId, { taskId: h.task.id, brief: h.brief })
  const [record] = (await h.ledger.snapshot(h.connectionId)).deliveries
  assert.equal(record.error, 'Codex queue access denied; retrieve the brief via MCP')
})

test('failed queue remains claimable without automatic duplicate attempts', async t => {
  const h = await fixture(t)
  const send = h.sender(h.ledger, 1)
  assert.equal((await send()).outcome, 'failed')
  assert.match((await h.ledger.snapshot(h.connectionId)).deliveries[0].error, /exited with code 1;/)
  await send()
  assert.equal(h.calls.length, 1)
  assert.equal((await h.ledger.claim(h.connectionId)).length, 1)
})
