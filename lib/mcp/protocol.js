/** JSON-RPC framing, version negotiation, pagination and task shapes for the MCP endpoint. */

export const PROTOCOL_VERSION = '2025-11-25'
export const SUPPORTED_VERSIONS = ['2025-11-25', '2024-11-05']
export const SERVER_TITLE = 'Virtuoso Bridge (DSH-managed)'
export const PAGE_SIZE = 50

export function serverInfo(version) {
  return {
    name: 'virtuoso-bridge-dsh',
    version: String(version || '0.0.0'),
    title: SERVER_TITLE,
  }
}

export function rpcError(code, message, data) {
  const error = { code, message }
  if (data !== undefined) error.data = data
  return error
}

export function envelope(result, options = {}) {
  const payload = Object.assign({}, result)
  payload.resultType = 'complete'
  payload._meta = Object.assign({}, result && result._meta, options.meta, {
    'io.modelcontextprotocol/serverInfo': options.serverInfo,
  })
  payload.ttlMs = options.ttlMs === undefined ? 60000 : options.ttlMs
  payload.cacheScope = options.cacheScope || 'private'
  return payload
}

export function isNotification(message) {
  return Boolean(message) && message.id === undefined
}

export function requestVersion(params) {
  const meta = (params && params._meta) || {}
  return String(meta['io.modelcontextprotocol/protocolVersion'] || (params && params.protocolVersion) || '')
}

export function negotiateVersion(params) {
  const requested = requestVersion(params)
  if (SUPPORTED_VERSIONS.includes(requested)) return requested
  return PROTOCOL_VERSION
}

export function encodeCursor(offset) {
  return Buffer.from(String(offset), 'utf8').toString('base64url')
}

export function decodeCursor(cursor) {
  if (!cursor) return 0
  try {
    const value = Number.parseInt(Buffer.from(String(cursor), 'base64url').toString('utf8'), 10)
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

export function paginate(items, cursor, pageSize = PAGE_SIZE) {
  const list = Array.isArray(items) ? items : []
  const start = decodeCursor(cursor)
  const chunk = list.slice(start, start + pageSize)
  const next = start + pageSize < list.length ? encodeCursor(start + pageSize) : undefined
  return { items: chunk, nextCursor: next, total: list.length }
}

export function parseBody(text) {
  if (!text || !String(text).trim()) return { ok: false, error: rpcError(-32700, 'Parse error: empty body') }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (error) {
    return { ok: false, error: rpcError(-32700, 'Parse error: ' + (error && error.message ? error.message : String(error))) }
  }
}

// -- tasks extension (2025-11-25) ------------------------------------------

export const TASK_STATUSES = ['working', 'input_required', 'completed', 'failed', 'cancelled']

/**
 * One ledger task state as the status a `tasks/*` client polls. A watch that
 * produced a brief is complete even when its delivery failed: the result is
 * still retrievable, and the brief stays claimable.
 */
export function taskStatusFor(state) {
  switch (String(state ?? '')) {
    case 'watching':
      return 'working'
    case 'satisfied':
    case 'delivered':
    case 'undelivered':
      return 'completed'
    case 'cancelled':
      return 'cancelled'
    default:
      return 'failed'
  }
}

/** The `Task` object every task response and status notification carries. */
export function taskView({ taskId, status, statusMessage, createdAt, lastUpdatedAt, ttl, pollInterval }) {
  const view = {
    taskId: String(taskId ?? ''),
    status: TASK_STATUSES.includes(status) ? status : 'failed',
    createdAt: new Date(Number(createdAt) || 0).toISOString(),
    lastUpdatedAt: new Date(Number(lastUpdatedAt) || 0).toISOString(),
    ttl: Number.isFinite(Number(ttl)) ? Number(ttl) : null,
  }
  if (statusMessage) view.statusMessage = String(statusMessage)
  if (Number.isFinite(Number(pollInterval)) && Number(pollInterval) > 0) view.pollInterval = Number(pollInterval)
  return view
}

/** Ties a response to the task it belongs to, as the extension requires. */
export function relatedTask(taskId) {
  return { 'io.modelcontextprotocol/related-task': { taskId: String(taskId ?? '') } }
}

export function taskStatusNotification(view) {
  return { jsonrpc: '2.0', method: 'notifications/tasks/status', params: view }
}
