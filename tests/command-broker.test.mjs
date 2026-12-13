import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { CommandBrokers } from '../lib/command-broker.js'
import { envForProfile } from '../lib/util.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const python = [process.env.VB_TEST_PYTHON, 'python3', 'python'].filter(Boolean)
  .find(cmd => spawnSync(cmd, ['-V'], { timeout: 5000 }).status === 0)
const skip = !python && 'Python unavailable'
const connection = { id: 'a', host: 'example.invalid', user: 'alice', sshBackend: 'paramiko' }

test('single-flight broker startup, workdir reuse, isolation, revocation and shutdown', { skip }, async t => {
  const owner = new CommandBrokers({ pluginDir: root, dataDir: root, python: () => python })
  t.after(() => owner.dispose())
  const attach = async c => {
    const env = envForProfile(c, 'TEST')
    await owner.attach(c, env, 'TEST')
    return [env.VB_PLUGIN_BROKER_PORT, env.VB_PLUGIN_BROKER_TOKEN]
  }
  const [first, second, other] = await Promise.all([
    attach(connection), attach({ ...connection, remoteWorkDir: '/other' }), attach({ ...connection, id: 'b' }),
  ])
  assert.deepEqual(first, second)
  assert.notEqual(first[0], other[0])
  assert.notEqual(first[1], other[1])
  assert.match(first[1], /^[a-f0-9]{64}$/)
  assert.equal(owner.snapshot('a').state, 'ready')
  await Promise.all([owner.reset('a'), owner.reset('a'), owner.reset('missing')])
  assert.equal(owner.snapshot('a').failures, 0)
  assert.deepEqual(await attach(connection), first)
  assert.deepEqual(await attach({ ...connection, id: 'b' }), other)
  assert.ok(!JSON.stringify(owner.snapshot('a')).includes(first[1]))
  await assert.rejects(attach({ ...connection, user: 'bob' }), /configuration changed/)
  await owner.stop('a')
  assert.equal(owner.snapshot('a'), undefined)
  assert.notEqual((await attach(connection))[1], first[1])
  await owner.dispose()
  await assert.rejects(attach(connection), /closed/)
})

test('broker startup failure does not leave a dead registration', async () => {
  const owner = new CommandBrokers({ pluginDir: root, dataDir: root, python: () => 'nonexistent-broker-python-executable' })
  await assert.rejects(owner.attach(connection, {}, 'TEST'), /failed to start/)
  assert.equal(owner.snapshot('a'), undefined)
  await owner.dispose()
})
