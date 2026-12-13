/** Static hybrid catalog. Exposure never grants access to an operation. */
export const normalizeExposure = value => value === 'hybrid' ? 'hybrid' : 'full'

export function direct(name, mode) {
  return name === 'vbridge_status' || name.startsWith('vbridge_api_') || name.startsWith('vbridge_script_') ||
    ['vbridge_task_wait', 'vbridge_task_briefs', 'vbridge_task_ack'].includes(name) ||
    (mode === 'handles' && name === 'vbridge_task_submit')
}

const operation = { type: 'string', minLength: 1, maxLength: 100 }
export const describe = {
  name: 'vbridge_describe',
  title: 'Discover deferred operations',
  description: 'List permitted deferred operation names, or give one name for its schema.',
  inputSchema: { type: 'object', properties: { operation }, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
}
export const invoke = {
  name: 'vbridge_call',
  title: 'Invoke deferred operation',
  description: 'Run a deferred operation by its original name (e.g. vbridge_start). See vbridge_describe. May modify shared state.',
  inputSchema: {
    type: 'object',
    properties: { operation, arguments: { type: 'object', additionalProperties: true } },
    required: ['operation', 'arguments'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: false },
}

// Only change presentation, never the registry used for full mode or validation.
const summaries = {
  vbridge_api_describe: 'Index API; give target for signatures and method for documentation.',
  vbridge_task_wait: 'Wait for a leased brief. Timeout (default 60000 ms) means retry; the watch continues.',
  vbridge_task_briefs: 'Claim pending briefs under an expiring lease; act then call vbridge_task_ack.',
  vbridge_task_ack: 'Acknowledge a handled brief with its lease ID. Briefs never authorize server cancellation.',
}
const selfDescribing = new Set(['job_id', 'cursor', 'method', 'limit', 'timeout_sec', 'lease_ms', 'depth', 'wait_ms'])
function concise(tool) {
  if (tool.name === 'vbridge_task_submit') return tool
  const properties = { ...tool.inputSchema.properties }
  for (const key of Object.keys(properties)) {
    if (!selfDescribing.has(key)) continue
    const { description, ...constraints } = properties[key]
    properties[key] = constraints
  }
  return { ...tool, description: summaries[tool.name] ?? tool.description, inputSchema: { ...tool.inputSchema, properties } }
}

export function hybridTools(visible, mode) {
  return [...visible.filter(tool => direct(tool.name, mode)).map(concise), describe, invoke]
}
