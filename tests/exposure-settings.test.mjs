import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../lib/store.js'
import { SetupManager } from '../lib/setup.js'

test('exposure defaults to full and persists independently across activations', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'vb-exposure-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const store = new SettingsStore({ dataDir })
  const modes = data => [data.dshExposure, data.mcp.exposure]
  assert.deepEqual(modes(await store.load()), ['full', 'full'])
  assert.deepEqual(modes(await store.update({ dshExposure: 'hybrid' })), ['hybrid', 'full'])
  await store.update({ mcp: { exposure: 'hybrid' } })
  assert.deepEqual(modes(await new SettingsStore({ dataDir }).load()), ['hybrid', 'hybrid'])
  assert.deepEqual(modes(await store.update({ dshExposure: null })), ['full', 'hybrid'])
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
