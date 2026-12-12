import test from 'node:test'
import assert from 'node:assert/strict'
import { TOOLS, TOOL_NAMES, findTool, listTools, normalizeProfile, normalizeScope, profileSummary } from '../lib/mcp/registry.js'

test('the registry has 46 unique namespaced tools', () => {
  assert.equal(TOOLS.length, 46)
  assert.equal(new Set(TOOL_NAMES).size, 46)
  for (const name of TOOL_NAMES) assert.match(name, /^vbridge_[a-z_]+$/)
})

test('profiles and scopes filter cumulatively', () => {
  assert.equal(listTools('readonly', 'readOnly').length, 11)
  assert.equal(listTools('core', 'readOnly').length, 16)
  assert.equal(listTools('core', 'standard').length, 27)
  assert.equal(listTools('core', 'admin').length, 35)
  assert.equal(listTools('extended', 'readOnly').length, 23)
  assert.equal(listTools('extended', 'admin').length, 46)
  assert.equal(normalizeProfile('nope'), 'core')
  assert.equal(normalizeScope('nope'), 'readOnly')
  assert.equal(profileSummary().length, 3)
})

test('the ten stock-list verbs can be hidden without touching the profiles', () => {
  const parity = TOOLS.filter((tool) => tool.parity === true).map((tool) => tool.name)
  assert.equal(parity.length, 10)
  assert.ok(!parity.includes('vbridge_ciw'), 'vbridge_ciw has no upstream counterpart and stays')
  for (const name of parity) assert.equal(findTool(name).profile, 'extended')

  const hidden = listTools('extended', 'admin', { parityTools: false }).map((tool) => tool.name)
  assert.equal(hidden.length, 36)
  for (const name of parity) assert.ok(!hidden.includes(name), name)
  assert.ok(hidden.includes('vbridge_ciw'))
  // A profile that never exposed a parity verb is unaffected.
  assert.equal(listTools('core', 'admin', { parityTools: false }).length, 35)
  assert.equal(listTools('extended', 'readOnly', { parityTools: false }).length, 17)
})

test('every tool has a schema, description and annotations', () => {
  for (const tool of TOOLS) {
    assert.ok(tool.description.length > 10)
    assert.equal(tool.inputSchema.type, 'object')
    assert.ok(tool.annotations)
    assert.ok(['readOnly', 'standard', 'admin'].includes(tool.minScope))
    assert.ok(['readonly', 'core', 'extended'].includes(tool.profile))
  }
  assert.equal(findTool('vbridge_evaluate').inputSchema.required[0], 'expr')
  assert.equal(findTool('vbridge_script_run').inputSchema.required[0], 'description')
  assert.equal(findTool('vbridge_stop').annotations.destructiveHint, true)
  assert.equal(findTool('vbridge_status').annotations.readOnlyHint, true)
  assert.equal(findTool('vbridge_trust_host').minScope, 'admin')
  assert.equal(findTool('vbridge_list_libraries').profile, 'extended')
  assert.equal(findTool('vbridge_task_submit').minScope, 'standard')
  assert.equal(findTool('vbridge_task_sweep').minScope, 'admin')
  assert.equal(findTool('vbridge_task_notify').minScope, 'admin')
  assert.equal(findTool('vbridge_task_wait').inputSchema.properties.wait_ms.maximum, 300000)
})
