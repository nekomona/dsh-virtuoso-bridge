import { parseCheckerOutput } from '../lib/watch/checker.js'
import { bridgeGuide } from '../lib/bridge-guide.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../lib/store.js'
import { SetupManager } from '../lib/setup.js'

test('exposure defaults to hybrid and persists independently across activations', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'vb-exposure-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const store = new SettingsStore({ dataDir })
  const modes = data => [data.dshExposure, data.mcp.exposure]
  assert.deepEqual(modes(await store.load()), ['hybrid', 'hybrid'])
  assert.deepEqual(modes(await store.update({ dshExposure: 'full' })), ['full', 'hybrid'])
  await store.update({ mcp: { exposure: 'full' } })
  assert.deepEqual(modes(await new SettingsStore({ dataDir }).load()), ['full', 'full'])
  assert.deepEqual(modes(await store.update({ dshExposure: null })), ['full', 'full'])
  assert.deepEqual(modes(await store.update({ mcp: { exposure: 'unknown' } })), ['full', 'full'])
})

test('on-demand skill points to the active watch tools only', async () => {
  const setup = { ensureInstructions: async () => ({ dir: 'docs', exists: true, skills: [] }) }
  const skill = mode => SetupManager.prototype.skillDefinition.call(setup, mode)
  const full = await skill('full')
  const hybrid = await skill('hybrid')
  assert.match(full.content, /virtuoso_bridge_watch_ack/)
  assert.doesNotMatch(full.content, /watch_manage/)
  assert.match(hybrid.content, /virtuoso_bridge_watch_manage/)
  assert.doesNotMatch(hybrid.content, /virtuoso_bridge_watch_ack/)
})

test('multi-stage Spectre guidance prints a valid per-run sample without claiming mission ETA', async () => {
  const sample = bridgeGuide.watch.match(/Example: (\{.*\}) Handle/)[1]
  const { ok, status } = parseCheckerOutput(sample)
  assert.equal(ok, true)
  assert.equal(status.state, 'running')
  assert.equal(status.details.runs[0].progress, 63)
  assert.equal(status.details.runs[0].etaSeconds, 84)
  assert.equal(status.details.etaSeconds, undefined)
  const setup = { ensureInstructions: async () => ({ dir: 'docs', exists: true, skills: [] }) }
  assert.ok((await SetupManager.prototype.skillDefinition.call(setup)).content.includes(bridgeGuide.watch))
})
