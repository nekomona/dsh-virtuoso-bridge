// Compare model-facing fields, not transport envelopes or provider-specific tokenization.
import { registerTools } from '../lib/tools.js'
import { createFakeServer, initialize } from '../tests/mcp-fixtures.mjs'

function measure(catalog) {
  const tools = catalog.map(({ name, description, parameters, inputSchema }) => ({ name, description, inputSchema: parameters ?? inputSchema }))
  return { count: tools.length, chars: JSON.stringify(tools).length }
}

function dsh(exposure) {
  const catalog = []
  const ctx = { tools: { register(tool) { catalog.push(tool) } }, on() {}, get() {} }
  const registration = registerTools({ ctx, manager: { setup: {} }, log() {}, exposure })
  registration.dispose()
  return measure(catalog)
}

async function mcp(exposure, profile, scope) {
  const { server, manager } = createFakeServer()
  manager.watcher = { pendingBriefCount: () => 0 }
  await manager.store.update({ mcp: { exposure, profile, scope, delivery: 'wait' } })
  const { session } = await initialize(server)
  const { response } = await server.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session, 'test-key', {})
  server.dispose()
  return measure(response.result.tools)
}

async function compare(label, load) {
  const full = await load('full')
  const hybrid = await load('hybrid')
  console.log(`${label}: ${full.count} -> ${hybrid.count} tools; ${full.chars} -> ${hybrid.chars} chars; ${(100 * (1 - hybrid.chars / full.chars)).toFixed(1)}% saved`)
}
await compare('DSH', dsh)
for (const [profile, scope] of [['readonly', 'readOnly'], ['core', 'readOnly'], ['core', 'standard'], ['extended', 'admin']]) {
  await compare(`MCP ${profile}/${scope}`, mode => mcp(mode, profile, scope))
}
const direct = { name: 'vbridge_start', arguments: { connection: 'example' } }
const nested = { name: 'vbridge_call', arguments: { operation: direct.name, arguments: direct.arguments } }
console.log('Example nested start overhead (chars):', JSON.stringify(nested).length - JSON.stringify(direct).length)

const { server } = createFakeServer()
await server.admin('mcp.configure', { exposure: 'hybrid' })
const { session } = await initialize(server)
const params = { name: 'vbridge_describe', arguments: { operation: direct.name } }
const { response } = await server.dispatch({ jsonrpc: '2.0', id: 3, method: 'tools/call', params }, session, 'test-key', {})
console.log('Optional start discovery (request + single text result, chars):', JSON.stringify(params).length + response.result.content[0].text.length)
server.dispose()
