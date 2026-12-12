/** Streamable HTTP MCP server for the Virtuoso Bridge plugin. */
import { createHash, randomBytes } from 'node:crypto'

import { createSalt, createToken, hashToken, verifyToken } from './auth.js'
import {
  envelope,
  isNotification,
  negotiateVersion,
  paginate,
  parseBody,
  relatedTask,
  rpcError,
  serverInfo,
  SUPPORTED_VERSIONS,
  taskStatusFor,
  taskStatusNotification,
  taskView,
} from './protocol.js'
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
const MAX_STREAMS_PER_TOKEN = 4
const DEFAULT_TASK_TTL_MS = 24 * 60 * 60 * 1000
const MAX_TASK_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_TASK_RESULT_WAIT_MS = 300_000
/** Only a watch submit is worth a task handle: it is the one call whose result arrives later. */
const TASK_CAPABLE_TOOLS = new Set(['vb_task_submit'])
/** Task handles exist in this protocol version only. */
const TASK_PROTOCOL_VERSIONS = new Set(['2025-11-25'])
const DELIVERY_MODES = ['auto', 'handles', 'wait', 'pull']
/**
 * The brief-retrieval tools a session must not see, because one delivery mode
 * owns that job: a handles session reads results with tasks/result, a wait
 * session holds vb_task_wait, a pull session claims with vb_task_briefs.
 */
const DELIVERY_HIDDEN_TOOLS = {
  handles: new Set(['vb_task_wait', 'vb_task_briefs']),
  wait: new Set(['vb_task_briefs']),
  pull: new Set(['vb_task_wait']),
}
const DELIVERY_TOOL = { handles: 'tasks/result', wait: 'vb_task_wait', pull: 'vb_task_briefs' }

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
  vb_task_notify: 6,
  'tasks/get': 240,
  'tasks/result': 60,
  'tasks/list': 60,
  'tasks/cancel': 30,
}

function defaultMcp() {
  return {
    enabled: false,
    profile: 'core',
    scope: 'readOnly',
    parityTools: true,
    delivery: 'auto',
    tokenSalt: '',
    tokenHash: '',
    tokenCreatedAt: 0,
    tokenLastUsedAt: 0,
  }
}

function normalizeDelivery(value) {
  return DELIVERY_MODES.includes(value) ? value : 'auto'
}

function isWatchTool(name) {
  return name.startsWith('vb_task_')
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
    this.handles = new Map()
    this.streams = new Set()
    this.subscription = undefined
    this.pushChain = Promise.resolve()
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
      parityTools: settings.parityTools !== false,
      delivery: normalizeDelivery(settings.delivery),
      watcher: Boolean(this.#watcher()),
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
      if (data.parityTools !== undefined) patch.parityTools = data.parityTools !== false
      if (data.delivery !== undefined) patch.delivery = normalizeDelivery(data.delivery)
      if (Object.keys(patch).length) await this.manager.store.update({ mcp: patch })
      if (patch.enabled === false) {
        this.closeAll('disabled')
        this.dropHandles()
      }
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
      this.dropHandles()
      this.manager.emit?.()
      return Object.assign(this.summary(), { token, config: this.clientConfig(token) })
    }
    if (action === 'mcp.token.revoke') {
      await this.manager.store.update({
        mcp: { tokenSalt: '', tokenHash: '', tokenCreatedAt: 0, tokenLastUsedAt: 0 },
      })
      this.lastUsedAt = 0
      this.closeAll('token revoked')
      this.dropHandles()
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
      // initialize replaces this with the mode it detected for this client.
      delivery: this.#resolveDelivery(this.settings().delivery),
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
        delivery: session.delivery,
        startedAt: session.startedAt,
        lastSeenAt: session.lastSeenAt,
        calls: session.calls,
      }))
  }

  closeSession(id) {
    const wanted = String(id || '')
    for (const stream of [...this.streams]) {
      if (stream.sessionId === wanted) this.#closeStream(stream)
    }
    return this.sessions.delete(wanted)
  }

  closeAll() {
    this.sessions.clear()
    for (const stream of [...this.streams]) this.#closeStream(stream)
  }

  /** A handle belongs to the token that created it, so a rotated token voids every handle. */
  dropHandles() {
    this.handles.clear()
  }

  /** The watcher was switched off or on: a handle or a stream cannot outlive it. */
  watcherChanged() {
    this.dropHandles()
    for (const stream of [...this.streams]) this.#closeStream(stream)
    // The subscription belongs to the watcher that was disposed; rebind it to the new one.
    this.subscription?.()
    this.subscription = undefined
    this.#attachWatcher()
  }

  pruneSessions() {
    const now = Date.now()
    const cutoff = now - SESSION_TTL
    for (const [id, session] of this.sessions) {
      if (session.lastSeenAt < cutoff) this.sessions.delete(id)
    }
    for (const [id, handle] of this.handles) {
      if (handle.createdAt + handle.ttl <= now) this.handles.delete(id)
    }
    for (const [key, bucket] of this.rate) {
      const kept = bucket.filter((time) => now - time < RATE_WINDOW)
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
      response.writeHead(204, { Allow: 'GET, POST, DELETE, OPTIONS' })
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
    this.#attachWatcher()

    if (request.method === 'DELETE') {
      const sessionId = headerValue(request, 'mcp-session-id')
      if (sessionId) this.closeSession(sessionId)
      response.writeHead(204)
      response.end()
      return
    }
    if (request.method === 'GET') {
      this.#openStream(request, response, tokenKey)
      return
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'GET, POST, DELETE, OPTIONS' })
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
    this.#attachWatcher()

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
        // A second initialize on the same session renegotiates the delivery mode.
        current.delivery = this.#resolveDelivery(this.#detectDelivery(params))
        this.touch(current)
        return {
          session: current,
          response: {
            jsonrpc: '2.0',
            id,
            result: Object.assign(
              {
                protocolVersion: negotiateVersion(params),
                capabilities: this.capabilities(current),
                serverInfo: info,
                instructions: await this.instructions(current),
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
                capabilities: this.capabilities(session),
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
        const mode = this.#deliveryMode(session)
        const tools = listTools(settings.profile, settings.scope, { parityTools: settings.parityTools !== false })
          .filter((tool) => !this.#hiddenReason(tool.name, mode, settings))
          .map((tool) => {
            const entry = {
              name: tool.name,
              title: tool.title,
              description: tool.description,
              inputSchema: tool.inputSchema,
              annotations: tool.annotations,
            }
            // A handles session has no other way to read a brief, so the submit must be augmented.
            if (mode === 'handles' && TASK_CAPABLE_TOOLS.has(tool.name)) entry.execution = { taskSupport: 'required' }
            return entry
          })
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
        const mode = this.#deliveryMode(session)
        const hidden = this.#hiddenReason(name, mode, settings)
        if (hidden) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, hidden) } }
        const args = params.arguments || {}
        const errors = validateArguments(tool, args)
        if (errors.length) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'invalid arguments: ' + errors.slice(0, 4).join('; '), { errors }) } }
        }
        const augmented = params.task !== undefined && params.task !== null
        if (augmented && mode !== 'handles') {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32602, 'task-augmented execution needs the handles delivery mode; this session delivers watch results with ' + DELIVERY_TOOL[mode]),
            },
          }
        }
        if (augmented && !TASK_CAPABLE_TOOLS.has(name)) {
          return {
            session,
            response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'tool ' + name + ' does not support task-augmented execution') },
          }
        }
        if (!augmented && mode === 'handles' && TASK_CAPABLE_TOOLS.has(name)) {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32602, 'this session delivers watch results as task handles: call ' + name + ' with task: {} and read the brief with tasks/result'),
            },
          }
        }
        const limit = this.rateCheck(tokenKey, name)
        if (!limit.ok) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32000, 'rate limit for ' + name, { retryAfterMs: limit.retryAfterMs }) } }
        }
        const handler = this.handlers[name]
        if (!handler) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, 'handler missing: ' + name) } }
        if (augmented) return this.#createHandle({ name, args, session, tokenKey, id, info, ttl: params.task?.ttl })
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
      if (method === 'tasks/get' || method === 'tasks/result' || method === 'tasks/cancel' || method === 'tasks/list') {
        if (session) session.calls += 1
        const mode = this.#deliveryMode(session)
        if (mode !== 'handles') {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32601, 'no method: ' + method + '; this session delivers watch results with ' + DELIVERY_TOOL[mode]),
            },
          }
        }
        if (!this.#watcher()) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, 'the task watcher is unavailable; see the plugin log') } }
        }
        const limit = this.rateCheck(tokenKey, method)
        if (!limit.ok) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32000, 'rate limit for ' + method, { retryAfterMs: limit.retryAfterMs }) } }
        }
        if (method === 'tasks/list') {
          const own = [...this.handles.values()]
            .filter((handle) => handle.tokenKey === tokenKey)
            .sort((left, right) => right.createdAt - left.createdAt)
          const page = paginate(own, params.cursor)
          const tasks = []
          for (const handle of page.items) tasks.push(this.#view(handle, await this.#snapshot(handle)))
          const result = { tasks }
          if (page.nextCursor) result.nextCursor = page.nextCursor
          return { session, response: { jsonrpc: '2.0', id, result: envelope(result, { serverInfo: info, ttlMs: 0 }) } }
        }
        const taskId = String(params.taskId || '')
        const handle = this.handles.get(taskId)
        // An unknown id and another token's id answer alike: a task id must not be probeable.
        if (!handle || handle.tokenKey !== tokenKey) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'unknown task: ' + taskId) } }
        }
        if (method === 'tasks/get') {
          const view = this.#view(handle, await this.#snapshot(handle))
          return { session, response: { jsonrpc: '2.0', id, result: envelope(view, { serverInfo: info, meta: relatedTask(handle.id), ttlMs: 0 }) } }
        }
        if (method === 'tasks/cancel') {
          const snapshot = await this.#snapshot(handle)
          if (snapshot.status !== 'working') {
            return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'task ' + handle.id + ' is already ' + snapshot.status) } }
          }
          handle.cancelRequested = true
          handle.updatedAt = Date.now()
          await this.#cancelWatch(handle)
          const view = this.#view(handle, { ...snapshot, status: 'cancelled', statusMessage: 'cancelled by the client' })
          this.#schedulePush()
          return { session, response: { jsonrpc: '2.0', id, result: envelope(view, { serverInfo: info, meta: relatedTask(handle.id), ttlMs: 0 }) } }
        }
        if (!this.claimWaiter(tokenKey)) {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32000, 'too many concurrent tasks/result calls for this token', { limit: MAX_WAITERS_PER_TOKEN }),
            },
          }
        }
        let snapshot
        try {
          snapshot = await this.#awaitTerminal(handle, signal)
        } finally {
          this.releaseWaiter(tokenKey)
        }
        // The client went away while the result was pending; there is nobody left to answer.
        if (snapshot.closed) return { session, response: null }
        if (snapshot.status === 'working') {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32000, 'task ' + handle.id + ' is still working; poll tasks/get or call tasks/result again', {
                retryAfterMs: snapshot.pollInterval ?? 5000,
              }),
            },
          }
        }
        const payload = await this.#resultPayload(handle, snapshot)
        return { session, response: { jsonrpc: '2.0', id, result: envelope(payload, { serverInfo: info, meta: relatedTask(handle.id), ttlMs: 0 }) } }
      }
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32601, 'no method: ' + method) } }
    } catch (error) {
      this.log?.('warn', 'mcp request ' + method + ' failed: ' + messageOf(error))
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, messageOf(error)) } }
    }
  }

  capabilities(session) {
    const capabilities = {
      tools: { listChanged: false },
      resources: {},
      prompts: {},
      extensions: { 'io.modelcontextprotocol/skills': { directoryRead: false } },
    }
    // Advertised only to a handles session with a watcher: without one there is nothing a handle could track.
    if (this.#watcher() && this.#deliveryMode(session) === 'handles') {
      capabilities.tasks = { list: {}, cancel: {}, requests: { tools: { call: {} } } }
    }
    return capabilities
  }

  async instructions(session) {
    const mode = this.#deliveryMode(session)
    const lines = [
      'This server shares one managed Virtuoso Bridge runtime with every DSH conversation.',
      'Call vb_status first. Mutations affect other agents; vb_stop requires force while another agent is active.',
      'A waiting runtime needs the printed load("...") line run in the CIW; a needs-trust runtime needs the user to confirm the fingerprint.',
      'Never retry a mutation after a timeout: read vb_status and the returned request metadata first.',
      'Use vb_api_call or vb_script_run for operations not covered by a named tool.',
    ]
    if (this.#watcher()) {
      lines.push('Long-horizon work belongs in a watch task: vb_task_submit stores it in the plugin ledger, which outlives this session.')
      if (mode === 'handles') {
        lines.push('Call vb_task_submit with task: {}: it answers with a handle, and tasks/result returns the brief when the watch finishes.')
        lines.push('A GET stream on this endpoint with Accept: text/event-stream delivers notifications/tasks/status for the handles of this token.')
      } else if (mode === 'wait') {
        lines.push('Wait with vb_task_wait: it returns as soon as a brief exists, and a timeout means no brief has arrived yet, so call it again.')
      } else {
        lines.push('Claim a finished watch with vb_task_briefs: it leases the briefs that are already waiting.')
      }
      lines.push('A brief never authorizes cancelling anything on the server: do the work it asks for, then ack it with vb_task_ack.')
    }
    const pending = this.#watcher() ? await this.pendingBriefs() : 0
    if (pending > 0) {
      if (mode === 'handles') {
        lines.push(pending + ' watch brief(s) from earlier sessions are still waiting; this session reads only its own handles, so they stay pending until a wait or pull session claims them or the out-of-band notifier runs.')
      } else {
        lines.push(pending + ' watch brief(s) are waiting: claim them with ' + DELIVERY_TOOL[mode] + ', then vb_task_ack.')
      }
    }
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

  // -- task handles -------------------------------------------------------

  #watcher() {
    return this.manager && this.manager.watcher ? this.manager.watcher : undefined
  }

  /**
   * The delivery mode of one session: what initialize detected, or the
   * configured override when there is no session to ask.
   */
  #deliveryMode(session) {
    const stored = session?.delivery
    if (stored === 'handles' || stored === 'wait' || stored === 'pull') return stored
    return this.#resolveDelivery(this.settings().delivery)
  }

  /** `auto` resolves to what a client without task handles can do: hold a long-poll. */
  #resolveDelivery(mode) {
    const value = normalizeDelivery(mode)
    return value === 'auto' ? 'wait' : value
  }

  /**
   * Detection at initialize: task handles need a protocol version that has them
   * and a client that declares the tasks capability. Anything else holds a
   * long-poll, which every HTTP client can do.
   */
  #detectDelivery(params) {
    const configured = normalizeDelivery(this.settings().delivery)
    if (configured !== 'auto') return configured
    if (TASK_PROTOCOL_VERSIONS.has(negotiateVersion(params)) && params?.capabilities?.tasks) return 'handles'
    return 'wait'
  }

  /** Why a tool is not offered to this session, or '' when it is. */
  #hiddenReason(name, mode, settings = this.settings()) {
    if (findTool(name)?.parity === true && settings.parityTools === false) {
      return 'tool ' + name + ' only mirrors the stock MCP tool list and is switched off in the Virtuoso Bridge settings'
    }
    if (!isWatchTool(name)) return ''
    if (!this.#watcher()) {
      const off = this.manager?.store?.snapshot?.().taskWatcher === false
      return 'tool ' + name + ' needs the task watcher, which is ' + (off ? 'switched off in the Virtuoso Bridge settings' : 'unavailable; see the plugin log')
    }
    if (DELIVERY_HIDDEN_TOOLS[mode].has(name)) {
      return 'tool ' + name + ' is not part of this session\'s ' + mode + ' delivery; read briefs with ' + DELIVERY_TOOL[mode]
    }
    return ''
  }

  /** Subscribes once, lazily: the watcher may be created after this server. */
  #attachWatcher() {
    if (this.subscription || this.closed) return
    const watcher = this.#watcher()
    if (!watcher || typeof watcher.subscribe !== 'function') return
    this.subscription = watcher.subscribe(() => this.#schedulePush())
  }

  /**
   * A task-augmented call answers at once with a handle and runs the submit in
   * the background: a checker test-run can take as long as the checker timeout,
   * and the watch itself outlives every request.
   */
  #createHandle({ name, args, session, tokenKey, id, info, ttl }) {
    if (!this.#watcher()) {
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, 'the task watcher is unavailable; see the plugin log') } }
    }
    const now = Date.now()
    const handle = {
      id: 'task_' + randomBytes(16).toString('hex'),
      tokenKey,
      sessionId: String(session?.id ?? ''),
      tool: name,
      connectionId: '',
      watchTaskId: '',
      createdAt: now,
      updatedAt: now,
      ttl: clampTtl(ttl),
      submitError: '',
      result: undefined,
      cancelRequested: false,
      submitted: undefined,
    }
    this.handles.set(handle.id, handle)
    handle.submitted = this.#runSubmit(handle, args, session)
    if (session) session.calls += 1
    const view = this.#view(handle, { status: 'working', statusMessage: 'the watch request is being submitted' })
    return {
      session,
      response: { jsonrpc: '2.0', id, result: envelope({ task: view }, { serverInfo: info, meta: relatedTask(handle.id), ttlMs: 0 }) },
    }
  }

  async #runSubmit(handle, args, session) {
    try {
      const value = await this.handlers[handle.tool](args, { session })
      handle.result = value
      if (value?.isError === true) {
        handle.submitError = firstLine(value) || 'the watch request was rejected'
        return
      }
      const structured = value?.structuredContent
      handle.connectionId = String(structured?.connectionId ?? '')
      handle.watchTaskId = String(structured?.task?.id ?? '')
      if (!handle.watchTaskId) handle.submitError = 'the submit returned no watch task'
    } catch (error) {
      handle.submitError = messageOf(error)
    } finally {
      handle.updatedAt = Date.now()
      if (handle.cancelRequested) await this.#cancelWatch(handle)
      this.#schedulePush()
    }
  }

  async #cancelWatch(handle) {
    if (!handle.watchTaskId) return
    const watcher = this.#watcher()
    if (!watcher) return
    try {
      await watcher.cancel({ connection: handle.connectionId, task: handle.watchTaskId })
    } catch (error) {
      this.log?.('warn', 'could not cancel the watch behind ' + handle.id + ': ' + messageOf(error))
    }
  }

  /** The ledger decides the status; a handle only reports it. */
  async #snapshot(handle) {
    if (handle.submitError) {
      return { status: 'failed', statusMessage: handle.submitError, result: handle.result }
    }
    if (!handle.watchTaskId) {
      return { status: 'working', statusMessage: 'the watch request is being submitted' }
    }
    const watcher = this.#watcher()
    if (!watcher) return { status: 'failed', statusMessage: 'the task watcher is unavailable' }
    let view
    try {
      view = await watcher.status({ connection: handle.connectionId, task: handle.watchTaskId })
    } catch (error) {
      return { status: 'failed', statusMessage: messageOf(error) }
    }
    const task = view.task
    const brief = view.briefs.at(-1)
    const status = taskStatusFor(task.state)
    let statusMessage
    if (status === 'working') statusMessage = 'the watch is sampling every ' + task.pollIntervalMs + ' ms'
    else if (status === 'completed') statusMessage = brief ? 'the watch produced a ' + brief.criterion + ' brief' : 'the watch finished'
    else if (task.state === 'stale') statusMessage = task.staleReason || 'the watch went stale'
    else if (task.state === 'cancelled') statusMessage = 'the watch was cancelled'
    else statusMessage = task.lastError || 'the watch stopped in state ' + task.state
    return { status, statusMessage, pollInterval: task.pollIntervalMs, task, brief }
  }

  #view(handle, snapshot) {
    return taskView({
      taskId: handle.id,
      status: snapshot.status,
      statusMessage: snapshot.statusMessage,
      createdAt: handle.createdAt,
      lastUpdatedAt: handle.updatedAt,
      ttl: handle.ttl,
      pollInterval: snapshot.pollInterval,
    })
  }

  /** Blocks until the watch is terminal, the caller goes away or the cap runs out. */
  async #awaitTerminal(handle, signal) {
    await handle.submitted
    const deadline = Date.now() + MAX_TASK_RESULT_WAIT_MS
    for (;;) {
      const snapshot = await this.#snapshot(handle)
      if (snapshot.status !== 'working') return snapshot
      const remaining = deadline - Date.now()
      if (remaining <= 0) return snapshot
      const watcher = this.#watcher()
      if (!watcher) return { status: 'failed', statusMessage: 'the task watcher is unavailable' }
      const waited = await watcher.wait({
        connection: handle.connectionId,
        task: handle.watchTaskId,
        timeoutMs: remaining,
        owner: handle.id,
        signal,
      })
      if (waited.reason === 'closed') return { ...snapshot, closed: true }
    }
  }

  /** The result of the original call: the brief for a finished watch, the failure otherwise. */
  async #resultPayload(handle, snapshot) {
    if (snapshot.result) return snapshot.result
    if (snapshot.status === 'completed') {
      let claimed = []
      try {
        claimed = (await this.#watcher().claim({ connection: handle.connectionId, task: handle.watchTaskId, owner: handle.id })).briefs
      } catch (error) {
        this.log?.('warn', 'could not claim the brief behind ' + handle.id + ': ' + messageOf(error))
      }
      const brief = claimed[0] ?? snapshot.brief
      return {
        content: [{ type: 'text', text: brief?.body || 'the watch finished without a brief body' }],
        structuredContent: {
          ok: true,
          connectionId: handle.connectionId,
          taskId: handle.watchTaskId,
          criterion: brief?.criterion,
          brief: brief
            ? {
              briefId: brief.briefId ?? brief.id,
              leaseId: brief.leaseId,
              criterion: brief.criterion,
              body: brief.body,
              attempts: brief.attempts,
            }
            : undefined,
          task: snapshot.task ? { id: snapshot.task.id, kind: snapshot.task.kind, state: snapshot.task.state } : undefined,
        },
        isError: false,
      }
    }
    const reason = snapshot.statusMessage || 'the watch did not finish'
    return {
      content: [{ type: 'text', text: 'FAILED: ' + reason }],
      structuredContent: { ok: false, connectionId: handle.connectionId, taskId: handle.watchTaskId, status: snapshot.status, reason },
      isError: true,
    }
  }

  // -- notification stream -------------------------------------------------

  #openStream(request, response, tokenKey) {
    if (!headerValue(request, 'accept').includes('text/event-stream')) {
      return writeJson(response, 406, { error: 'the notification stream needs Accept: text/event-stream' })
    }
    const sessionId = headerValue(request, 'mcp-session-id')
    if (!sessionId) return writeJson(response, 400, { error: 'the notification stream needs the Mcp-Session-Id header' })
    const session = this.sessions.get(sessionId)
    if (!session) return writeJson(response, 404, { error: 'unknown session' })
    this.touch(session)
    if (!this.#watcher()) {
      return writeJson(response, 503, { error: 'the task watcher is unavailable; there is nothing to stream' })
    }
    const mode = this.#deliveryMode(session)
    if (mode !== 'handles') {
      return writeJson(response, 503, { error: 'this session delivers watch results with ' + DELIVERY_TOOL[mode] + '; there is nothing to stream' })
    }
    const held = [...this.streams].filter((stream) => stream.tokenKey === tokenKey).length
    if (held >= MAX_STREAMS_PER_TOKEN) {
      return writeJson(response, 429, { error: 'too many notification streams for this token' })
    }
    const stream = { response, tokenKey, sessionId, sent: new Map(), closed: false }
    this.streams.add(stream)
    response.on?.('close', () => this.#closeStream(stream))
    response.on?.('error', () => this.#closeStream(stream))
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    })
    this.#schedulePush()
  }

  #schedulePush() {
    this.pushChain = this.pushChain
      .then(() => this.#pushStatuses())
      .catch((error) => this.log?.('warn', 'could not push a task status: ' + messageOf(error)))
    return this.pushChain
  }

  /** One status notification per stream and handle, and only when something changed. */
  async #pushStatuses() {
    if (!this.streams.size || !this.handles.size) return
    const tokens = new Set([...this.streams].map((stream) => stream.tokenKey))
    for (const handle of this.handles.values()) {
      if (!tokens.has(handle.tokenKey)) continue
      const view = this.#view(handle, await this.#snapshot(handle))
      const key = view.status + '|' + (view.statusMessage ?? '')
      for (const stream of this.streams) {
        if (stream.tokenKey !== handle.tokenKey || stream.sent.get(handle.id) === key) continue
        stream.sent.set(handle.id, key)
        this.#writeStream(stream, taskStatusNotification(view))
      }
    }
  }

  #writeStream(stream, message) {
    if (stream.closed || !writable(stream.response)) return
    try {
      stream.response.write(sseFrame(message))
    } catch {
      this.#closeStream(stream)
    }
  }

  #closeStream(stream) {
    if (stream.closed) return
    stream.closed = true
    this.streams.delete(stream)
    try {
      stream.response.end()
    } catch {
      // The socket is already gone.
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
    this.subscription?.()
    this.subscription = undefined
    this.closeAll()
    this.handles.clear()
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

/** A handle is kept for the requested retention, bounded so the map cannot grow without end. */
function clampTtl(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TASK_TTL_MS
  return Math.min(MAX_TASK_TTL_MS, Math.floor(parsed))
}

function firstLine(value) {
  const text = value?.content?.find?.((item) => item?.type === 'text')?.text ?? ''
  return String(text).split('\n')[0].slice(0, 500)
}

function sseFrame(message) {
  return 'event: message\ndata: ' + JSON.stringify(message) + '\n\n'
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
