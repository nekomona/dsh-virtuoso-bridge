/** Streamable HTTP MCP server for the Virtuoso Bridge plugin. */
import { createHash, randomBytes } from 'node:crypto'

import { createSalt, createToken, hashToken, verifyToken } from './auth.js'
import { envelope, isNotification, negotiateVersion, paginate, parseBody, rpcError, serverInfo, SUPPORTED_VERSIONS } from './protocol.js'
import { findTool, listTools, normalizeProfile, normalizeScope, SCOPE_RANK } from './registry.js'
import { createHandlers } from './handlers.js'
import { listResources, listResourceTemplates, readResource } from './resources.js'
import { getPrompt, promptDefinitions } from './prompts.js'
import { validateArguments } from './validate.js'

export const MCP_PATH = '/__dsh/virtuoso-bridge/mcp'
const MAX_BODY = 2 * 1024 * 1024
const SESSION_TTL = 30 * 60 * 1000
const RATE_WINDOW = 60 * 1000
const MAX_WAITERS_PER_TOKEN = 4

const RATE_LIMITS = {
  default: 60,
  vb_start: 6,
  vb_restart: 6,
  vb_stop: 12,
  vb_setup_install: 2,
  vb_simulate: 20,
  vb_evaluate: 30,
  vb_api_call: 30,
  vb_script_run: 30,
  vb_task_submit: 6,
  vb_task_cancel: 12,
  vb_task_briefs: 60,
  vb_task_wait: 30,
  vb_task_ack: 60,
  vb_task_sweep: 2,
}

function defaultMcp() {
  return {
    enabled: false,
    profile: 'core',
    scope: 'readOnly',
    tokenSalt: '',
    tokenHash: '',
    tokenCreatedAt: 0,
    tokenLastUsedAt: 0,
  }
}

export class McpServer {
  constructor({ webServer, manager, log, version }) {
    this.webServer = webServer
    this.manager = manager
    this.log = log
    this.version = version
    this.sessions = new Map()
    this.rate = new Map()
    this.waiters = new Map()
    this.closed = false
    this.lastUsedAt = 0
    this.handlers = createHandlers({ manager, store: manager.store, log })
    this.origin = safeOrigin(webServer)
    this.cleanup = setInterval(() => this.pruneSessions(), 5 * 60 * 1000)
    this.cleanup.unref?.()
  }

  // -- configuration -----------------------------------------------------
  settings() {
    const stored = this.manager.store ? this.manager.store.snapshot().mcp : undefined
    return Object.assign(defaultMcp(), stored || {})
  }

  endpoint() {
    if (this.origin) return String(this.origin).replace(/\/$/, '') + MCP_PATH
    const port = this.webServer && this.webServer.port
    if (port) return 'http://127.0.0.1:' + port + MCP_PATH
    return 'http://127.0.0.1:<dsh-port>' + MCP_PATH
  }

  summary() {
    const settings = this.settings()
    return {
      enabled: settings.enabled === true,
      profile: normalizeProfile(settings.profile),
      scope: normalizeScope(settings.scope),
      tokenSet: Boolean(settings.tokenHash),
      tokenCreatedAt: Number(settings.tokenCreatedAt) || 0,
      tokenLastUsedAt: Math.max(this.lastUsedAt, Number(settings.tokenLastUsedAt) || 0),
      endpoint: this.endpoint(),
      sessions: this.listSessions(),
    }
  }

  clientConfig(token) {
    return {
      mcpServers: {
        'vb-dsh': {
          type: 'http',
          url: this.endpoint(),
          headers: { Authorization: 'Bearer ' + (token || '<token>') },
        },
      },
    }
  }

  async admin(action, payload = {}) {
    const data = payload || {}
    if (action === 'mcp.status') return this.summary()
    if (action === 'mcp.configure') {
      const patch = {}
      if (data.enabled !== undefined) patch.enabled = data.enabled === true
      if (data.profile !== undefined) patch.profile = normalizeProfile(data.profile)
      if (data.scope !== undefined) patch.scope = normalizeScope(data.scope)
      if (Object.keys(patch).length) await this.manager.store.update({ mcp: patch })
      if (patch.enabled === false) this.closeAll('disabled')
      this.manager.emit?.()
      return this.summary()
    }
    if (action === 'mcp.token.rotate') {
      const token = createToken()
      const salt = createSalt()
      const hash = hashToken(token, salt)
      await this.manager.store.update({
        mcp: { tokenSalt: salt, tokenHash: hash, tokenCreatedAt: Date.now(), tokenLastUsedAt: 0 },
      })
      this.lastUsedAt = 0
      this.closeAll('token rotated')
      this.manager.emit?.()
      return Object.assign(this.summary(), { token, config: this.clientConfig(token) })
    }
    if (action === 'mcp.token.revoke') {
      await this.manager.store.update({
        mcp: { tokenSalt: '', tokenHash: '', tokenCreatedAt: 0, tokenLastUsedAt: 0 },
      })
      this.lastUsedAt = 0
      this.closeAll('token revoked')
      this.manager.emit?.()
      return this.summary()
    }
    if (action === 'mcp.sessions.list') return { sessions: this.listSessions() }
    if (action === 'mcp.sessions.close') {
      if (data.all === true) this.closeAll('closed by dashboard')
      else if (data.id) this.closeSession(data.id)
      return { sessions: this.listSessions() }
    }
    throw new Error('unknown MCP action ' + action)
  }

  // -- sessions ----------------------------------------------------------
  createSession(clientInfo, remote) {
    const id = 'sess_' + randomBytes(12).toString('hex')
    const now = Date.now()
    const session = {
      id,
      client: {
        name: String(clientInfo && clientInfo.name || 'unknown'),
        version: String(clientInfo && clientInfo.version || ''),
      },
      remote: String(remote || ''),
      startedAt: now,
      lastSeenAt: now,
      calls: 0,
    }
    this.sessions.set(id, session)
    this.pruneSessions()
    return session
  }

  touch(session) {
    if (!session) return
    session.lastSeenAt = Date.now()
  }

  listSessions() {
    return [...this.sessions.values()]
      .sort((left, right) => right.lastSeenAt - left.lastSeenAt)
      .map((session) => ({
        id: session.id,
        client: session.client,
        remote: session.remote,
        startedAt: session.startedAt,
        lastSeenAt: session.lastSeenAt,
        calls: session.calls,
      }))
  }

  closeSession(id) {
    return this.sessions.delete(String(id || ''))
  }

  closeAll() {
    this.sessions.clear()
  }

  pruneSessions() {
    const cutoff = Date.now() - SESSION_TTL
    for (const [id, session] of this.sessions) {
      if (session.lastSeenAt < cutoff) this.sessions.delete(id)
    }
    for (const [key, bucket] of this.rate) {
      const kept = bucket.filter((time) => Date.now() - time < RATE_WINDOW)
      if (kept.length) this.rate.set(key, kept)
      else this.rate.delete(key)
    }
  }

  // -- HTTP --------------------------------------------------------------
  async handle(request, response) {
    if (this.closed) return writeJson(response, 503, { error: 'MCP server is disposed' })
    let url
    try {
      url = new URL(request.url || '/', 'http://127.0.0.1')
    } catch {
      return writeJson(response, 400, { error: 'bad request url' })
    }
    if (url.pathname !== MCP_PATH && url.pathname !== MCP_PATH + '/') {
      return writeJson(response, 404, { error: 'not found' })
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { Allow: 'POST, DELETE, OPTIONS' })
      response.end()
      return
    }
    if (!this.settings().enabled) return writeJson(response, 404, { error: 'MCP is disabled in the Virtuoso Bridge settings' })
    if (!isLoopback(request.socket && request.socket.remoteAddress)) {
      return writeJson(response, 403, { error: 'MCP is available only from this machine' })
    }
    const settings = this.settings()
    const auth = bearer(request.headers && request.headers.authorization)
    if (!settings.tokenHash) {
      return writeJson(response, 401, { error: 'no MCP token is configured; create one in the Virtuoso Bridge settings page' })
    }
    if (!verifyToken(auth, settings.tokenSalt, settings.tokenHash)) {
      return writeJson(response, 401, { error: 'invalid MCP token' })
    }
    this.lastUsedAt = Date.now()
    const tokenKey = createHash('sha256').update(auth).digest('hex').slice(0, 16)
    const signal = requestSignal(response)

    if (request.method === 'DELETE') {
      const sessionId = headerValue(request, 'mcp-session-id')
      if (sessionId) this.closeSession(sessionId)
      response.writeHead(204)
      response.end()
      return
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST, DELETE, OPTIONS' })
      response.end()
      return
    }
    const contentType = String((request.headers && request.headers['content-type']) || '')
    if (!contentType.includes('application/json')) {
      return writeJson(response, 415, { error: 'Content-Type must be application/json' })
    }

    let body
    try {
      body = await readBody(request)
    } catch (error) {
      return writeJson(response, 413, { error: error && error.message ? error.message : 'request body is too large' })
    }
    const parsed = parseBody(body)
    if (!parsed.ok) return writeJson(response, 200, { jsonrpc: '2.0', id: null, error: parsed.error })

    const messages = Array.isArray(parsed.value) ? parsed.value : [parsed.value]
    if (!messages.length) {
      return writeJson(response, 200, { jsonrpc: '2.0', id: null, error: rpcError(-32600, 'empty batch') })
    }

    let session
    const sessionId = headerValue(request, 'mcp-session-id')
    if (sessionId) {
      session = this.sessions.get(sessionId)
      if (!session) return writeJson(response, 404, { jsonrpc: '2.0', id: null, error: rpcError(-32600, 'unknown session') })
      this.touch(session)
    }

    const responses = []
    let created
    for (const message of messages) {
      const outcome = await this.dispatch(message, session, tokenKey, request, signal)
      if (outcome && outcome.session) {
        session = outcome.session
        if (!sessionId && !created) created = session
      }
      if (outcome && outcome.response !== undefined && outcome.response !== null) responses.push(outcome.response)
    }

    // A long-poll may end because the client went away; there is nobody left to answer.
    if (!writable(response)) return
    const headers = {}
    if (created) headers['Mcp-Session-Id'] = created.id
    if (!responses.length) {
      response.writeHead(202, headers)
      response.end()
      return
    }
    writeJson(response, 200, Array.isArray(parsed.value) ? responses : responses[0], headers)
  }

  // -- JSON-RPC ----------------------------------------------------------
  async dispatch(message, session, tokenKey, request, signal) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return { response: { jsonrpc: '2.0', id: null, error: rpcError(-32600, 'invalid request') } }
    }
    const id = message.id
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      if (isNotification(message)) return { response: null }
      return { response: { jsonrpc: '2.0', id: id === undefined ? null : id, error: rpcError(-32600, 'invalid request') } }
    }
    const method = message.method
    const params = message.params || {}

    if (isNotification(message)) {
      if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method === 'notifications/progress' || method === 'notifications/message') {
        return { response: null, session }
      }
      return { response: null, session }
    }

    const settings = this.settings()
    const info = serverInfo(this.version)

    try {
      if (method === 'initialize') {
        const current = session || this.createSession(params.clientInfo, request && request.socket && request.socket.remoteAddress)
        return {
          session: current,
          response: {
            jsonrpc: '2.0',
            id,
            result: Object.assign(
              {
                protocolVersion: negotiateVersion(params),
                capabilities: this.capabilities(),
                serverInfo: info,
                instructions: await this.instructions(),
              },
              envelope({}, { serverInfo: info }),
            ),
          },
        }
      }
      if (method === 'server/discover') {
        return {
          session,
          response: {
            jsonrpc: '2.0',
            id,
            result: Object.assign(
              {
                supportedVersions: SUPPORTED_VERSIONS,
                capabilities: this.capabilities(),
                serverInfo: info,
              },
              envelope({}, { serverInfo: info, ttlMs: 300000 }),
            ),
          },
        }
      }
      if (method === 'ping') {
        return { session, response: { jsonrpc: '2.0', id, result: envelope({}, { serverInfo: info }) } }
      }
      if (method === 'tools/list') {
        const tools = listTools(settings.profile, settings.scope).map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: tool.annotations,
        }))
        const page = paginate(tools, params.cursor)
        const result = { tools: page.items }
        if (page.nextCursor) result.nextCursor = page.nextCursor
        return { session, response: { jsonrpc: '2.0', id, result: envelope(result, { serverInfo: info, ttlMs: 300000 }) } }
      }
      if (method === 'tools/call') {
        const name = String(params.name || '')
        const tool = findTool(name)
        if (!tool) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'unknown tool: ' + name) } }
        if (SCOPE_RANK[tool.minScope] > SCOPE_RANK[normalizeScope(settings.scope)]) {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32602, 'tool ' + name + ' requires the ' + tool.minScope + ' scope; the server is set to ' + normalizeScope(settings.scope)),
            },
          }
        }
        const args = params.arguments || {}
        const errors = validateArguments(tool, args)
        if (errors.length) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'invalid arguments: ' + errors.slice(0, 4).join('; '), { errors }) } }
        }
        const limit = this.rateCheck(tokenKey, name)
        if (!limit.ok) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32000, 'rate limit for ' + name, { retryAfterMs: limit.retryAfterMs }) } }
        }
        const handler = this.handlers[name]
        if (!handler) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, 'handler missing: ' + name) } }
        if (name === 'vb_task_wait' && !this.claimWaiter(tokenKey)) {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32000, 'too many concurrent vb_task_wait calls for this token', { limit: MAX_WAITERS_PER_TOKEN }),
            },
          }
        }
        if (session) session.calls += 1
        let value
        try {
          value = await handler(args, { session, signal })
        } finally {
          if (name === 'vb_task_wait') this.releaseWaiter(tokenKey)
        }
        const result = envelope(
          {
            content: value.content || [],
            structuredContent: value.structuredContent,
            isError: value.isError === true,
          },
          { serverInfo: info },
        )
        return { session, response: { jsonrpc: '2.0', id, result } }
      }
      if (method === 'resources/list') {
        const items = listResources({ setup: this.manager.setup })
        const page = paginate(items, params.cursor)
        const result = { resources: page.items }
        if (page.nextCursor) result.nextCursor = page.nextCursor
        return { session, response: { jsonrpc: '2.0', id, result: envelope(result, { serverInfo: info, ttlMs: 300000 }) } }
      }
      if (method === 'resources/templates/list') {
        return {
          session,
          response: {
            jsonrpc: '2.0',
            id,
            result: envelope({ resourceTemplates: listResourceTemplates() }, { serverInfo: info, ttlMs: 300000 }),
          },
        }
      }
      if (method === 'resources/read') {
        try {
          const value = await readResource(params.uri, { manager: this.manager, setup: this.manager.setup })
          return { session, response: { jsonrpc: '2.0', id, result: envelope(value, { serverInfo: info }) } }
        } catch (error) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, messageOf(error)) } }
        }
      }
      if (method === 'prompts/list') {
        return { session, response: { jsonrpc: '2.0', id, result: envelope({ prompts: promptDefinitions() }, { serverInfo: info, ttlMs: 300000 }) } }
      }
      if (method === 'prompts/get') {
        try {
          return { session, response: { jsonrpc: '2.0', id, result: envelope(getPrompt(String(params.name || ''), params.arguments || {}), { serverInfo: info }) } }
        } catch (error) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, messageOf(error)) } }
        }
      }
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32601, 'no method: ' + method) } }
    } catch (error) {
      this.log?.('warn', 'mcp request ' + method + ' failed: ' + messageOf(error))
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, messageOf(error)) } }
    }
  }

  capabilities() {
    return {
      tools: { listChanged: false },
      resources: {},
      prompts: {},
      extensions: { 'io.modelcontextprotocol/skills': { directoryRead: false } },
    }
  }

  async instructions() {
    const lines = [
      'This server shares one managed Virtuoso Bridge runtime with every DSH conversation.',
      'Call vb_status first. Mutations affect other agents; vb_stop requires force while another agent is active.',
      'A waiting runtime needs the printed load("...") line run in the CIW; a needs-trust runtime needs the user to confirm the fingerprint.',
      'Never retry a mutation after a timeout: read vb_status and the returned request metadata first.',
      'Use vb_api_call or vb_script_run for operations not covered by a named tool.',
      'Long-horizon work belongs in a watch task: vb_task_submit stores it in the plugin ledger, which outlives this session.',
      'Wait with vb_task_wait; a timeout means no brief has arrived yet, so call it again. vb_task_briefs claims a brief that is already waiting.',
      'A brief never authorizes cancelling anything on the server: do the work it asks for, then ack it with vb_task_ack.',
    ]
    const pending = await this.pendingBriefs()
    if (pending > 0) lines.push(pending + ' watch brief(s) are waiting: call vb_task_briefs to claim them, then vb_task_ack.')
    return lines.join('\n')
  }

  async pendingBriefs() {
    try {
      return (await this.manager.watcher?.pendingBriefCount?.()) || 0
    } catch (error) {
      this.log?.('warn', 'could not count the pending briefs: ' + messageOf(error))
      return 0
    }
  }

  /** A held long-poll counts against its token, so one client cannot pin the endpoint. */
  claimWaiter(tokenKey) {
    const key = String(tokenKey || 'anonymous')
    const active = this.waiters.get(key) ?? 0
    if (active >= MAX_WAITERS_PER_TOKEN) return false
    this.waiters.set(key, active + 1)
    return true
  }

  releaseWaiter(tokenKey) {
    const key = String(tokenKey || 'anonymous')
    const active = this.waiters.get(key) ?? 0
    if (active <= 1) this.waiters.delete(key)
    else this.waiters.set(key, active - 1)
  }

  rateCheck(tokenKey, toolName) {
    const limit = RATE_LIMITS[toolName] || RATE_LIMITS.default
    const key = String(tokenKey || 'anonymous') + ':' + toolName
    const now = Date.now()
    const bucket = (this.rate.get(key) || []).filter((time) => now - time < RATE_WINDOW)
    if (bucket.length >= limit) {
      return { ok: false, retryAfterMs: Math.max(250, RATE_WINDOW - (now - bucket[0])) }
    }
    bucket.push(now)
    this.rate.set(key, bucket)
    return { ok: true }
  }

  dispose() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.cleanup)
    this.closeAll()
    try {
      this.routeDispose?.()
    } catch {
      // ignore
    }
  }
}

export function registerMcp({ ctx, manager, log, version }) {
  const webServer = ctx && (ctx.webServer || (ctx.get ? ctx.get('webServer') : undefined))
  if (!webServer) {
    log?.('warn', 'webServer is unavailable; the MCP endpoint is disabled')
    return {
      enabled: false,
      summary: () => ({ enabled: false, profile: 'core', scope: 'readOnly', tokenSet: false, sessions: [] }),
      admin: async () => {
        throw new Error('the MCP endpoint needs the DSH web server')
      },
      dispose() {},
    }
  }
  const server = new McpServer({ webServer, manager, log, version })
  try {
    server.routeDispose = webServer.register({
      kind: 'prefix',
      path: MCP_PATH,
      handler: (request, response) => server.handle(request, response),
    })
  } catch (error) {
    log?.('warn', 'could not register the MCP route: ' + messageOf(error))
  }
  log?.('info', 'MCP endpoint ready at ' + MCP_PATH)
  return server
}

function safeOrigin(webServer) {
  try {
    return webServer.getOrigin ? webServer.getOrigin() : undefined
  } catch {
    return undefined
  }
}

function bearer(value) {
  const text = String(value || '')
  if (!text.startsWith('Bearer ')) return ''
  return text.slice('Bearer '.length).trim()
}

function headerValue(request, name) {
  const headers = request && request.headers
  if (!headers) return ''
  const value = headers[name] || headers[name.toLowerCase()]
  return Array.isArray(value) ? String(value[0] || '') : String(value || '')
}

function isLoopback(address) {
  const text = String(address || '').toLowerCase()
  if (!text) return true
  return text === '::1' || text === 'localhost' || text.startsWith('127.') || text.startsWith('::ffff:127.')
}

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

/** A long-poll must stop when the client goes away instead of holding a dead socket. */
function requestSignal(response) {
  const controller = new AbortController()
  response?.on?.('close', () => controller.abort())
  return controller.signal
}

function writable(response) {
  return Boolean(response) && response.destroyed !== true && response.writableEnded !== true
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('request body is too large'))
        request.destroy?.()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function writeJson(response, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  response.writeHead(
    status,
    Object.assign(
      {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      },
      extraHeaders,
    ),
  )
  response.end(body)
}
