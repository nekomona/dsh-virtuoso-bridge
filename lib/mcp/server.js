/** Streamable HTTP MCP server for the Virtuoso Bridge plugin. */
import { agentResponse } from '../agent-output.js'
import { credentialKey } from '../util.js'
import { DEFAULT_MCP_PORT, McpListener, validPort } from './listener.js'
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
import { hybridTools, direct, describe, invoke, normalizeExposure } from './hybrid.js'
import { findTool, listTools, normalizeProfile, normalizeScope, PROFILE_RANK, SCOPE_RANK, TOOLS } from './registry.js'
import { createHandlers } from './handlers.js'
import { listResources, listResourceTemplates, readResource } from './resources.js'
import { getPrompt, promptDefinitions } from './prompts.js'
import { validateArguments } from './validate.js'
import { validateCodexConfig } from '../watch/codex.js'

export const MCP_PATH = '/__dsh/virtuoso-bridge/mcp'
const MAX_BODY = 2 * 1024 * 1024
const SESSION_TTL = 30 * 60 * 1000
const RATE_WINDOW = 60 * 1000
const MAX_WAITERS_PER_TOKEN = 4
const MAX_STREAMS_PER_TOKEN = 4
/** Issued tokens are a set a human reads in the settings page; more than this is unreadable. */
const MAX_TOKENS = 16
const MAX_TOKEN_NAME = 80
const DEFAULT_TASK_TTL_MS = 24 * 60 * 60 * 1000
const MAX_TASK_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_TASK_RESULT_WAIT_MS = 300_000
/** Only a watch submit is worth a task handle: it is the one call whose result arrives later. */
const TASK_CAPABLE_TOOLS = new Set(['vbridge_task_submit'])
/** Task handles exist in this protocol version only. */
const TASK_PROTOCOL_VERSIONS = new Set(['2025-11-25'])
const DELIVERY_MODES = ['auto', 'handles', 'wait', 'pull']
/**
 * The brief-retrieval tools a session must not see, because one delivery mode
 * owns that job: a handles session reads results with tasks/result, a wait
 * session holds vbridge_task_wait, a pull session claims with vbridge_task_briefs.
 */
const DELIVERY_HIDDEN_TOOLS = {
  handles: new Set(['vbridge_task_wait', 'vbridge_task_briefs']),
  wait: new Set(['vbridge_task_briefs']),
  pull: new Set(['vbridge_task_wait']),
}
const DELIVERY_TOOL = { handles: 'tasks/result', wait: 'vbridge_task_wait', pull: 'vbridge_task_briefs' }

/**
 * A DSH conversation and an MCP client reach the same manager through different
 * names, so manager errors must be translated before they leave this server:
 * "use virtuoso_bridge_runtime action \"start\"" names a tool the MCP client
 * does not have. The bare tool names are rewritten by #mcpNames; the action
 * form resolves through the registry first.
 */
const MCP_TOOL_FOR_DSH_TOOL = {
  virtuoso_bridge_runtime: 'vbridge_status, vbridge_start, vbridge_stop, vbridge_restart, vbridge_select_instance, vbridge_deploy_daemon and vbridge_trust_host',
  virtuoso_bridge_api: 'vbridge_api_call and vbridge_api_describe',
  virtuoso_bridge_script: 'vbridge_script_run, vbridge_script_status, vbridge_script_list and vbridge_script_cancel',
  virtuoso_bridge_setup: 'vbridge_setup_status, vbridge_setup_diagnose, vbridge_setup_install and vbridge_setup_configure',
  virtuoso_bridge_watch_submit: 'vbridge_task_submit',
  virtuoso_bridge_watch_list: 'vbridge_task_list',
  virtuoso_bridge_watch_status: 'vbridge_task_status',
  virtuoso_bridge_watch_cancel: 'vbridge_task_cancel',
  virtuoso_bridge_watch_briefs: 'vbridge_task_briefs',
  virtuoso_bridge_watch_ack: 'vbridge_task_ack',
  virtuoso_bridge_watch_sweep: 'vbridge_task_sweep',
  virtuoso_bridge_watch_notify: 'vbridge_task_notify',
}
const DSH_ACTION = /virtuoso_bridge_([a-z_]+)(?: with)? action \\?"([a-z_]+)\\?"/g
const DSH_TOOL = /virtuoso_bridge_(?:runtime|api|script|setup|watch_[a-z]+)/g

const RATE_LIMITS = {
  default: 60,
  vbridge_start: 6,
  vbridge_restart: 6,
  vbridge_stop: 12,
  vbridge_setup_install: 2,
  vbridge_simulate: 20,
  vbridge_evaluate: 30,
  vbridge_api_call: 30,
  vbridge_script_run: 30,
  vbridge_task_submit: 6,
  vbridge_task_cancel: 12,
  vbridge_task_briefs: 60,
  vbridge_task_wait: 30,
  vbridge_task_ack: 60,
  vbridge_task_sweep: 2,
  vbridge_task_notify: 6,
  'tasks/get': 240,
  'tasks/result': 60,
  'tasks/list': 60,
  'tasks/cancel': 30,
}

function defaultMcp() {
  return {
    enabled: false,
    exposure: 'hybrid',
    profile: 'core',
    scope: 'readOnly',
    parityTools: true,
    delivery: 'auto',
    tokens: [],
  }
}

function normalizeDelivery(value) {
  return DELIVERY_MODES.includes(value) ? value : 'auto'
}

function isWatchTool(name) {
  return name.startsWith('vbridge_task_')
}

/** A one-way digest of a presented token: the key its rate limits, waiters and handles are filed under. */
function tokenDigest(token) {
  return createHash('sha256').update(String(token)).digest('hex').slice(0, 16)
}

function tokenName(value) {
  return String(value ?? '').trim().slice(0, MAX_TOKEN_NAME)
}

function callFailed(value) {
  const data = value?.structuredContent
  return value?.isError === true || data?.ok === false || data?.result?.ok === false
}

/** How a token is shown without revealing it: the head and tail of its key, the middle as dots. */
function maskKey(key) {
  const value = String(key || '')
  if (value.length <= 8) return value
  return `${value.slice(0, 4)}${'.'.repeat(8)}${value.slice(-4)}`
}

export class McpServer {
  constructor({ manager, log, version }) {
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
    /** digest of a presented token -> the record id it matched, so a request costs one scrypt. */
    this.authCache = new Map()
    /** Usage that changed since the last write: the panel reads it, the store keeps it across restarts. */
    this.tokenUsage = new Map()
    this.handlers = createHandlers({ manager, store: manager.store, log })
    this.cleanup = setInterval(() => {
      this.pruneSessions()
      this.#flushUsage().catch((error) => this.log?.('warn', 'could not record the MCP token usage: ' + messageOf(error)))
    }, 5 * 60 * 1000)
    this.cleanup.unref?.()
  }

  // -- configuration -----------------------------------------------------
  settings() {
    const stored = this.manager.store ? this.manager.store.snapshot().mcp : undefined
    const settings = Object.assign(defaultMcp(), stored || {})
    settings.exposure = normalizeExposure(settings.exposure)
    if (!validPort(settings.port)) settings.port = DEFAULT_MCP_PORT
    settings.tokens = Array.isArray(settings.tokens) ? settings.tokens.filter((token) => token && token.salt && token.hash) : []
    return settings
  }

  /** The issued tokens, with the usage this process has seen since the last write. */
  tokens() {
    return this.settings().tokens.map((token) => {
      const usage = this.tokenUsage.get(token.id)
      if (!usage) return token
      return { ...token, lastUsedAt: Math.max(Number(token.lastUsedAt) || 0, usage.lastUsedAt), key: token.key || usage.key }
    })
  }

  /** What a token's sessions may call: its own accessibility, the server switch for the rest. */
  #settingsFor(token) {
    const settings = this.settings()
    if (!token) return settings
    return Object.assign({}, settings, { profile: token.profile ?? settings.profile, scope: token.scope ?? settings.scope })
  }

  endpoint() {
    if (this.listener && !this.listener.server?.listening) return undefined
    return 'http://127.0.0.1:' + (this.listener?.port ?? this.settings().port) + MCP_PATH
  }

  summary({ includeCodex = false } = {}) {
    const settings = this.settings()
    const tokens = this.tokens()
    const sessions = this.listSessions()
    const latest = (pick) => tokens.reduce((value, token) => Math.max(value, Number(pick(token)) || 0), 0)
    return {
      enabled: settings.enabled === true,
      exposure: settings.exposure,
      profile: normalizeProfile(settings.profile),
      scope: normalizeScope(settings.scope),
      parityTools: settings.parityTools !== false,
      delivery: normalizeDelivery(settings.delivery),
      watcher: Boolean(this.#watcher()),
      tokenSet: tokens.length > 0,
      tokenCreatedAt: latest((token) => token.createdAt),
      tokenLastUsedAt: Math.max(this.lastUsedAt, latest((token) => token.lastUsedAt)),
      endpoint: this.endpoint(),
      port: settings.port,
      listenerError: this.listener?.error,
      tokens: tokens.map((token) => ({
        id: token.id,
        name: String(token.name || ''),
        displayName: this.#tokenName(token),
        keyHint: String(token.key || token.id).slice(-4),
        masked: maskKey(token.key || token.id),
        revealable: token.revealable === true,
        ...(includeCodex && token.codex ? { codex: { ...token.codex } } : {}),
        profile: normalizeProfile(token.profile ?? settings.profile),
        scope: normalizeScope(token.scope ?? settings.scope),
        createdAt: Number(token.createdAt) || 0,
        lastUsedAt: Number(token.lastUsedAt) || 0,
        sessions: sessions.filter((session) => session.tokenId === token.id),
      })),
      sessions,
    }
  }

  /**
   * How a token is named everywhere it is shown: the name its owner gave it,
   * else the harness the first session of that token reported, else the last
   * four characters of its key.
   */
  #tokenName(token) {
    const explicit = String(token.name || '').trim()
    if (explicit) return explicit
    const first = [...this.sessions.values()]
      .filter((session) => session.tokenId === token.id)
      .sort((left, right) => left.startedAt - right.startedAt)[0]
    const harness = String(first?.client?.name || '').trim()
    if (harness && harness !== 'unknown') return harness
    return String(token.key || token.id).slice(-4)
  }

  clientConfig(token) {
    return {
      mcpServers: {
        'vbridge-dsh': {
          type: 'http',
          url: this.endpoint(),
          headers: { Authorization: 'Bearer ' + (token || '<token>') },
        },
      },
    }
  }

  async admin(action, payload = {}) {
    const data = payload || {}
    if (action === 'mcp.status') return this.summary({ includeCodex: true })
    if (action === 'mcp.configure') {
      const patch = {}
      if (data.enabled !== undefined) patch.enabled = data.enabled === true
      if (data.port !== undefined) {
        if (!validPort(data.port)) throw new Error('MCP port must be an integer from 1024 to 65535')
        patch.port = data.port
      }
      if (data.exposure !== undefined) patch.exposure = normalizeExposure(data.exposure)
      if (data.profile !== undefined) patch.profile = normalizeProfile(data.profile)
      if (data.scope !== undefined) patch.scope = normalizeScope(data.scope)
      if (data.parityTools !== undefined) patch.parityTools = data.parityTools !== false
      if (data.delivery !== undefined) patch.delivery = normalizeDelivery(data.delivery)
      if (Object.keys(patch).length) await this.manager.store.update({ mcp: patch })
      if (patch.enabled === false || (patch.port !== undefined && this.listener?.port !== patch.port)) {
        this.closeAll()
        this.dropHandles()
      }
      if (patch.enabled !== undefined || patch.port !== undefined) await this.listener?.sync()
      this.manager.emit?.()
      return this.summary({ includeCodex: true })
    }
    if (action === 'mcp.token.create') {
      const codex = data.codex === undefined ? undefined : await validateCodexConfig(data.codex)
      const issued = this.tokens()
      if (issued.length >= MAX_TOKENS) {
        throw new Error('the MCP server already holds ' + MAX_TOKENS + ' access tokens; revoke one before issuing another')
      }
      const settings = this.settings()
      const secret = createToken()
      const salt = createSalt()
      const record = {
        id: 'tok_' + randomBytes(8).toString('hex'),
        name: tokenName(data.name),
        ...(codex ? { codex } : {}),
        salt,
        hash: hashToken(secret, salt),
        key: tokenDigest(secret),
        profile: normalizeProfile(data.profile ?? settings.profile),
        scope: normalizeScope(data.scope ?? settings.scope),
        createdAt: Date.now(),
        lastUsedAt: 0,
      }
      record.revealable = await this.#writeTokenSecret(record.id, secret)
      await this.#writeTokens([...issued, record])
      this.manager.emit?.()
      return Object.assign(this.summary({ includeCodex: true }), { id: record.id, token: secret, config: this.clientConfig(secret) })
    }
    if (action === 'mcp.token.configure') {
      const codex = data.codex === undefined ? undefined : await validateCodexConfig(data.codex)
      const id = String(data.id ?? '')
      const issued = this.tokens()
      const index = issued.findIndex((token) => token.id === id)
      if (index < 0) throw new Error('unknown access token ' + (id || '(none given)'))
      const next = { ...issued[index] }
      if (data.codex !== undefined) {
        if (codex) next.codex = codex
        else delete next.codex
      }
      if (data.name !== undefined) next.name = tokenName(data.name)
      if (data.profile !== undefined) next.profile = normalizeProfile(data.profile)
      if (data.scope !== undefined) next.scope = normalizeScope(data.scope)
      const updated = [...issued]
      updated[index] = next
      await this.#writeTokens(updated)
      // A live session keeps the identifier the sidebar already shows for it.
      for (const session of this.sessions.values()) {
        if (session.tokenId === next.id) session.agentId = this.#agentId(next, session)
      }
      this.manager.emit?.()
      return this.summary({ includeCodex: true })
    }
    if (action === 'mcp.token.reveal') {
      const id = String(data.id ?? '')
      if (!this.tokens().some((token) => token.id === id)) throw new Error('unknown access token ' + (id || '(none given)'))
      const secret = await this.#readTokenSecret(id)
      if (!secret) throw new Error('the secret of this token is not stored; issue a new secret for it')
      return { id, token: secret, config: this.clientConfig(secret) }
    }
    if (action === 'mcp.token.reissue') {
      const id = String(data.id ?? '')
      const issued = this.tokens()
      const index = issued.findIndex((token) => token.id === id)
      if (index < 0) throw new Error('unknown access token ' + (id || '(none given)'))
      const secret = createToken()
      const salt = createSalt()
      const next = { ...issued[index], salt, hash: hashToken(secret, salt), key: tokenDigest(secret), lastUsedAt: 0 }
      // External delivery is opt-in per credential, not inherited by a replacement.
      delete next.codex
      next.revealable = await this.#writeTokenSecret(id, secret)
      const updated = [...issued]
      updated[index] = next
      // The old secret no longer authenticates, so the sessions it opened go with it.
      this.#closeToken(issued[index])
      await this.#writeTokens(updated)
      this.manager.emit?.()
      return Object.assign(this.summary({ includeCodex: true }), { id, token: secret, config: this.clientConfig(secret) })
    }
    if (action === 'mcp.token.revoke') {
      const issued = this.tokens()
      const doomed = data.all === true ? issued : issued.filter((token) => token.id === String(data.id ?? ''))
      if (!doomed.length && data.all !== true) throw new Error('unknown access token ' + (String(data.id ?? '') || '(none given)'))
      const gone = new Set(doomed.map((token) => token.id))
      for (const token of doomed) {
        this.#closeToken(token)
        await this.#clearTokenSecret(token.id)
      }
      await this.#writeTokens(issued.filter((token) => !gone.has(token.id)))
      this.manager.emit?.()
      return this.summary({ includeCodex: true })
    }
    if (action === 'mcp.sessions.list') return { sessions: this.listSessions() }
    if (action === 'mcp.sessions.close') {
      if (data.all === true) this.closeAll()
      else if (data.token) this.#closeTokenSessions(String(data.token))
      else if (data.id) this.closeSession(String(data.id))
      this.manager.emit?.()
      return { sessions: this.listSessions() }
    }
    throw new Error('unknown MCP action ' + action)
  }

  /** Every write of the token list drops what was cached about the old one. */
  async #writeTokens(tokens) {
    this.authCache.clear()
    this.tokenUsage.clear()
    await this.manager.store.update({ mcp: { tokens } })
  }

  /**
   * The secret of a token lives in the credentials service, never in the
   * settings file, so the panel can show it again without keeping it in plain
   * sight. A token issued while that service is off stays hidden for good.
   */
  async #writeTokenSecret(id, secret) {
    const credentials = this.manager.credentials
    if (!credentials) return false
    try {
      await credentials.modifyRecord(credentialKey('mcp-token', id), async () => ({
        kind: 'grant',
        payload: { version: 1, token: secret, updatedAt: Date.now() },
      }))
      return true
    } catch (error) {
      this.log?.('warn', 'could not store the secret of MCP token ' + id + ': ' + messageOf(error))
      return false
    }
  }

  async #readTokenSecret(id) {
    const credentials = this.manager.credentials
    if (!credentials) throw new Error('the credentials service is unavailable; start DSH with the credentials plugin enabled')
    let record
    try {
      record = await credentials.readRecord(credentialKey('mcp-token', id))
    } catch (error) {
      this.log?.('warn', 'could not read the secret of MCP token ' + id + ': ' + messageOf(error))
      return undefined
    }
    if (record?.kind === 'grant') return String(record.payload?.token || '') || undefined
    if (record?.kind === 'api-key') return String(record.key || '') || undefined
    return undefined
  }

  async #clearTokenSecret(id) {
    const credentials = this.manager.credentials
    if (!credentials) return
    try {
      await credentials.deleteRecord(credentialKey('mcp-token', id))
    } catch (error) {
      this.log?.('warn', 'could not drop the secret of MCP token ' + id + ': ' + messageOf(error))
    }
  }

  /**
   * The issued token a presented secret belongs to. A digest remembers the
   * match, so a request costs one scrypt only the first time it presents it.
   */
  #authenticate(auth, digest, issued) {
    if (!auth) return undefined
    const remembered = this.authCache.get(digest)
    if (remembered) {
      const token = issued.find((item) => item.id === remembered)
      if (token) return token
      this.authCache.delete(digest)
    }
    for (const token of issued) {
      if (verifyToken(auth, token.salt, token.hash)) {
        this.authCache.set(digest, token.id)
        return token
      }
    }
    return undefined
  }

  /** The panel reads usage live; the store keeps it across a restart. */
  async #flushUsage() {
    if (!this.tokenUsage.size) return
    const stored = this.settings().tokens
    let changed = false
    const tokens = stored.map((token) => {
      const usage = this.tokenUsage.get(token.id)
      if (!usage) return token
      const next = { ...token, lastUsedAt: Math.max(Number(token.lastUsedAt) || 0, usage.lastUsedAt), key: token.key || usage.key }
      if (next.lastUsedAt !== token.lastUsedAt || next.key !== token.key) changed = true
      return next
    })
    if (!changed) return
    this.tokenUsage.clear()
    await this.manager.store.update({ mcp: { tokens } })
  }

  /** A revoked token takes its sessions, streams and task handles with it. */
  #closeToken(token) {
    this.#closeTokenSessions(token.id)
    for (const [id, handle] of this.handles) {
      if (handle.tokenKey === token.key) this.handles.delete(id)
    }
  }

  #closeTokenSessions(tokenId) {
    for (const [id, session] of this.sessions) {
      if (session.tokenId === tokenId) this.closeSession(id)
    }
  }

  // -- sessions ----------------------------------------------------------
  createSession(clientInfo, remote, token) {
    const id = 'sess_' + randomBytes(12).toString('hex')
    const now = Date.now()
    const session = {
      id,
      tokenId: String(token?.id ?? ''),
      agentId: '',
      client: {
        name: String(clientInfo && clientInfo.name || 'unknown'),
        version: String(clientInfo && clientInfo.version || ''),
      },
      remote: String(remote || ''),
      // initialize replaces this with the mode it detected for this client.
      exposure: this.settings().exposure,
      delivery: this.#resolveDelivery(this.settings().delivery),
      startedAt: now,
      lastSeenAt: now,
      calls: 0,
    }
    this.sessions.set(id, session)
    session.agentId = this.#agentId(token, session)
    this.pruneSessions()
    return session
  }

  /** How the sidebar names this session: the token name and the session id. */
  #agentId(token, session) {
    return (token ? this.#tokenName(token) : 'mcp') + '_' + session.id
  }

  touch(session) {
    if (!session) return
    session.lastSeenAt = Date.now()
  }

  listSessions() {
    const tokens = this.tokens()
    return [...this.sessions.values()]
      .sort((left, right) => right.lastSeenAt - left.lastSeenAt)
      .map((session) => {
        const token = tokens.find((item) => item.id === session.tokenId)
        return {
          id: session.id,
          label: session.agentId || this.#agentId(token, session),
          tokenId: session.tokenId,
          client: session.client,
          remote: session.remote,
          exposure: session.exposure,
          delivery: session.delivery,
          startedAt: session.startedAt,
          lastSeenAt: session.lastSeenAt,
          calls: session.calls,
        }
      })
  }

  closeSession(id) {
    const wanted = String(id || '')
    for (const stream of [...this.streams]) {
      if (stream.sessionId === wanted) this.#closeStream(stream)
    }
    if (!this.sessions.delete(wanted)) return false
    this.manager.closeMcpAgent?.(wanted)
    return true
  }

  closeAll() {
    for (const stream of [...this.streams]) this.#closeStream(stream)
    for (const id of this.sessions.keys()) this.closeSession(id)
  }

  /** A handle belongs to the token that created it; disabling MCP voids every handle. */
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
      if (session.lastSeenAt < cutoff) this.closeSession(id)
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
    const auth = bearer(request.headers && request.headers.authorization)
    const issued = this.tokens()
    if (!issued.length) {
      return writeJson(response, 401, { error: 'no MCP token is configured; create one in the Virtuoso Bridge settings page' })
    }
    if (!auth) return writeJson(response, 401, { error: 'missing MCP bearer token' })
    const digest = tokenDigest(auth)
    const token = this.#authenticate(auth, digest, issued)
    if (!token) {
      return writeJson(response, 401, { error: 'invalid MCP token' })
    }
    const now = Date.now()
    const tokenKey = String(token.key || digest)
    this.lastUsedAt = now
    this.tokenUsage.set(token.id, { lastUsedAt: now, key: tokenKey })
    const signal = requestSignal(response)
    this.#attachWatcher()

    if (request.method === 'DELETE') {
      const sessionId = headerValue(request, 'mcp-session-id')
      const owned = sessionId ? this.sessions.get(sessionId) : undefined
      if (owned && owned.tokenId === token.id) this.closeSession(sessionId)
      response.writeHead(204)
      response.end()
      return
    }
    if (request.method === 'GET') {
      this.#openStream(request, response, tokenKey, token)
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
      // A session another token opened answers exactly like one that never existed.
      if (!session || session.tokenId !== token.id) {
        return writeJson(response, 404, { jsonrpc: '2.0', id: null, error: rpcError(-32600, 'unknown session') })
      }
      this.touch(session)
    }

    const responses = []
    let created
    for (const message of messages) {
      const outcome = await this.dispatch(message, session, tokenKey, request, signal, token)
      if (outcome && outcome.session) {
        session = outcome.session
        if (!sessionId && !created) created = session
      }
      if (outcome?.response != null) responses.push(agentResponse(message, outcome.response))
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
  async dispatch(message, session, tokenKey, request, signal, token) {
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

    const settings = this.#settingsFor(token)
    const hybrid = (session?.exposure ?? settings.exposure) === 'hybrid'
    const info = serverInfo(this.version)
    let finish
    let failed = true

    try {
      if (method === 'initialize') {
        const current = session || this.createSession(params.clientInfo, request && request.socket && request.socket.remoteAddress, token)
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
        const visible = listTools(settings.profile, settings.scope, { parityTools: settings.parityTools !== false })
          .filter((tool) => !this.#hiddenReason(tool.name, mode, settings))
        const catalog = hybrid ? hybridTools(visible, mode) : visible
        const tools = catalog.map((tool) => {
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
        const mode = this.#deliveryMode(session)
        let name = String(params.name || '')
        let args = params.arguments || {}
        const discovery = hybrid && name === describe.name
        if (hybrid && (discovery || name === invoke.name)) {
          const errors = validateArguments(discovery ? describe : invoke, args)
          if (errors.length) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, errors.join('; '), { errors }) } }
          if (params.task != null) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'Use native task submission for handles') } }
          if (discovery) {
            const limit = this.rateCheck(tokenKey, name)
            if (!limit.ok) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32000, 'rate limit for ' + name, { retryAfterMs: limit.retryAfterMs }) } }
            const available = TOOLS.filter(t => !direct(t.name, mode) && !this.#gate(t.name, mode, settings))
            const operation = args.operation === undefined ? null : available.find(t => t.name === args.operation)
            if (args.operation !== undefined && !operation) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'Unknown or unavailable deferred operation') } }
            finish = this.#beginCall(session, describe.name, args, token)
            const data = operation
              ? { operation: operation.name, description: operation.description, inputSchema: operation.inputSchema, annotations: operation.annotations }
              : { operations: available.map(t => t.name) }
            const result = envelope({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false }, { serverInfo: info })
            failed = false
            return { session, response: { jsonrpc: '2.0', id, result } }
          }
          // Unwrap only the transport. The original gate, validator, limiter and handler run below.
          name = args.operation
          args = args.arguments
          if (direct(name, mode)) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'Use the named tool directly: ' + name) } }
        } else if (hybrid && !direct(name, mode)) {
          return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'Use vbridge_call for deferred operations') } }
        }
        const tool = findTool(name)
        if (!tool) return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32602, 'unknown tool: ' + name) } }
        const gate = this.#gate(name, mode, settings)
        if (gate) {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32602, gate.reason + '. To call it: ' + gate.unlock, {
                tool: name,
                kind: gate.kind,
                needs: gate.needs,
                unlock: gate.unlock,
              }),
            },
          }
        }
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
        if (augmented) return this.#createHandle({ name, args, session, token, tokenKey, id, info, ttl: params.task?.ttl })
        if (name === 'vbridge_task_wait' && !this.claimWaiter(tokenKey)) {
          return {
            session,
            response: {
              jsonrpc: '2.0',
              id,
              error: rpcError(-32000, 'too many concurrent vbridge_task_wait calls for this token', { limit: MAX_WAITERS_PER_TOKEN }),
            },
          }
        }
        let value
        try {
          finish = this.#beginCall(session, tool.name, args, token)
          const run = () => handler(args, { session, signal })
          value = await (finish?.run ? finish.run(run) : run())
        } finally {
          if (name === 'vbridge_task_wait') this.releaseWaiter(tokenKey)
        }
        const facing = this.#mcpFacing(value, session, settings)
        const answered = name === 'vbridge_status' ? this.#withAccess(facing, session, settings) : facing
        const result = envelope(
          {
            content: answered.content || [],
            structuredContent: answered.structuredContent,
            isError: answered.isError === true,
          },
          { serverInfo: info },
        )
        failed = callFailed(value) || callFailed(answered)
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
        const payload = this.#mcpFacing(await this.#resultPayload(handle, snapshot), session, settings)
        return { session, response: { jsonrpc: '2.0', id, result: envelope(payload, { serverInfo: info, meta: relatedTask(handle.id), ttlMs: 0 }) } }
      }
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32601, 'no method: ' + method) } }
    } catch (error) {
      this.log?.('warn', 'mcp request ' + method + ' failed: ' + messageOf(error))
      const text = this.#mcpNames(messageOf(error))
      const gated = this.#gatedMentions(text, session, settings)
      const detail = gated.length ? text + ' Not callable in this session: ' + gated.map((item) => item.tool + ' (' + item.reason + ')').join('; ') + '.' : text
      return { session, response: { jsonrpc: '2.0', id, error: rpcError(-32603, detail, gated.length ? { gated } : undefined) } }
    } finally {
      finish?.(failed)
    }
  }

  #beginCall(session, name, args, token) {
    if (session) session.calls += 1
    // Authenticated stateless clients have no initialize/DELETE lifecycle.
    // Group by the issued record (never by its bearer or digest).
    const identity = session ?? (token?.id ? { id: `stateless:${token.id}`, stateless: true } : undefined)
    if (identity) return this.manager.beginMcpCall?.({ session: identity, name, args, tokenName: tokenName(token?.name) })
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
      'Analog integrated circuit work with Cadence Virtuoso and Spectre: call vbridge_status first. Runtimes are shared; check status and request metadata before retrying a timed-out mutation. Confirm host fingerprints with the user.',
    ]
    if (this.#watcher()) {
      const delivery = mode === 'handles' ? 'task: {} then tasks/result' : DELIVERY_TOOL[mode]
      lines.push(`Watches: ${delivery}. A brief never authorizes cancelling server work; act then vbridge_task_ack.`)
    }
    const pending = this.#watcher() ? await this.pendingBriefs() : 0
    if (pending > 0) {
      if (mode === 'handles') {
        lines.push(pending + ' watch brief(s) from earlier sessions are still waiting; this session reads only its own handles, so they stay pending until a wait or pull session claims them or the out-of-band notifier runs.')
      } else {
        lines.push(pending + ' watch brief(s) are waiting: claim them with ' + DELIVERY_TOOL[mode] + ', then vbridge_task_ack.')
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
    return this.#gate(name, mode, settings)?.reason ?? ''
  }

  /**
   * Why this session may not call a tool, and what would unlock it; null when
   * it may. Every gate a client can hit lives here, so tools/list and
   * tools/call can never disagree about what is callable.
   */
  #gate(name, mode, settings = this.settings()) {
    const tool = findTool(name)
    if (!tool) return null
    const profile = normalizeProfile(settings.profile)
    const scope = normalizeScope(settings.scope)
    if (PROFILE_RANK[tool.profile] > PROFILE_RANK[profile]) {
      return {
        kind: 'profile',
        needs: tool.profile,
        reason: 'tool ' + name + ' belongs to the ' + tool.profile + ' profile; this token is allowed the ' + profile + ' profile',
        unlock: 'set this token\'s profile to ' + tool.profile + ' in the Virtuoso Bridge settings',
      }
    }
    if (SCOPE_RANK[tool.minScope] > SCOPE_RANK[scope]) {
      return {
        kind: 'scope',
        needs: tool.minScope,
        reason: 'tool ' + name + ' requires the ' + tool.minScope + ' scope; this token is set to ' + scope,
        unlock: 'set this token\'s scope to ' + tool.minScope + ' in the Virtuoso Bridge settings',
      }
    }
    if (tool.parity === true && settings.parityTools === false) {
      return {
        kind: 'parity',
        reason: 'tool ' + name + ' only mirrors the stock MCP tool list and is switched off in the Virtuoso Bridge settings',
        unlock: 'switch the stock-tool parity verbs on in the Virtuoso Bridge settings',
      }
    }
    if (!isWatchTool(name)) return null
    if (!this.#watcher()) {
      const off = this.manager?.store?.snapshot?.().taskWatcher === false
      return {
        kind: 'watcher',
        reason: 'tool ' + name + ' needs the task watcher, which is ' + (off ? 'switched off in the Virtuoso Bridge settings' : 'unavailable; see the plugin log'),
        unlock: off ? 'switch the task watcher on in the Virtuoso Bridge settings' : 'the plugin must finish starting its task watcher',
      }
    }
    if (DELIVERY_HIDDEN_TOOLS[mode].has(name)) {
      return {
        kind: 'delivery',
        needs: mode,
        reason: 'tool ' + name + ' is not part of this session\'s ' + mode + ' delivery; read briefs with ' + DELIVERY_TOOL[mode],
        unlock: 'read briefs with ' + DELIVERY_TOOL[mode] + ' instead',
      }
    }
    return null
  }

  /**
   * What this session may call, for a tool response: a client that never sees
   * the initialize instructions has no other way to learn that a missing tool
   * is gated rather than absent.
   */
  #accessView(session, settings = this.settings()) {
    const mode = this.#deliveryMode(session)
    const groups = new Map()
    for (const tool of TOOLS) {
      const gate = this.#gate(tool.name, mode, settings)
      if (!gate) continue
      const key = gate.kind + '|' + (gate.needs ?? '') + '|' + gate.unlock
      const group = groups.get(key) ?? { kind: gate.kind, needs: gate.needs, unlock: gate.unlock, tools: [] }
      group.tools.push(tool.name)
      groups.set(key, group)
    }
    const gated = [...groups.values()]
    return {
      profile: normalizeProfile(settings.profile),
      scope: normalizeScope(settings.scope),
      parityTools: settings.parityTools !== false,
      delivery: mode,
      watcher: Boolean(this.#watcher()),
      callableTools: TOOLS.length - gated.reduce((count, group) => count + group.tools.length, 0),
      gated,
      note: 'A tool that is absent from tools/list cannot be called; each group above says what unlocks it.',
    }
  }

  /** The access block as a text block, for a client that reads only content. */
  #accessText(access) {
    const head =
      '--- access: profile=' + access.profile + ' scope=' + access.scope + ' delivery=' + access.delivery +
      ' watcher=' + access.watcher + ' callable=' + access.callableTools + ' ---'
    if (!access.gated.length) return head + '\nEvery tool in the registry is callable in this session.'
    const lines = access.gated.map((group) => '  ' + group.tools.join(', ') + ': ' + group.unlock)
    return head + '\nGated tools and what unlocks them:\n' + lines.join('\n')
  }

  /** vbridge_status is the one tool every profile and scope can call, so it carries the access block. */
  #withAccess(value, session, settings = this.settings()) {
    if (value.isError === true) return value
    const access = this.#accessView(session, settings)
    const hybrid = (session?.exposure ?? settings.exposure) === 'hybrid'
    if (hybrid) {
      delete access.gated
      access.note = 'Use vbridge_describe for deferred operations and vbridge_call to run them.'
    }
    const text = hybrid ? JSON.stringify(access) : this.#accessText(access)
    const content = [...(value.content || []), { type: 'text', text }]
    const structured = value.structuredContent === undefined ? { access } : { ...value.structuredContent, access }
    return { ...value, content, structuredContent: structured }
  }

  /** DSH tool names mean nothing to an MCP client: name the MCP tools instead. */
  #mcpNames(text) {
    let out = String(text).replace(DSH_ACTION, (all, prefix, action) => {
      for (const candidate of ['vbridge_' + action, 'vbridge_' + prefix + '_' + action]) {
        if (findTool(candidate)) return candidate
      }
      return all
    })
    out = out.replace(DSH_TOOL, (all) => MCP_TOOL_FOR_DSH_TOOL[all] ?? all)
    return out
  }

  /** The gated tools a rewritten message names: the next step it asks for may be out of reach. */
  #gatedMentions(text, session, settings = this.settings()) {
    const mode = this.#deliveryMode(session)
    const seen = new Set(String(text).match(/vbridge_[a-z_]+/g) ?? [])
    const gated = []
    for (const name of seen) {
      const gate = this.#gate(name, mode, settings)
      if (gate) gated.push({ tool: name, reason: gate.reason, unlock: gate.unlock })
    }
    return gated
  }

  /**
   * The last step of a tool call: DSH tool names become MCP tool names, and a
   * message that asks for a tool this session may not call says so instead of
   * sending the client into a refusal it cannot explain.
   */
  #mcpFacing(value, session, settings = this.settings()) {
    const content = (value.content || []).map((block) =>
      block.type === 'text' && typeof block.text === 'string' ? { ...block, text: this.#mcpNames(block.text) } : block,
    )
    let structured = value.structuredContent
    if (structured && structured.error && typeof structured.error.message === 'string') {
      structured = { ...structured, error: { ...structured.error, message: this.#mcpNames(structured.error.message) } }
    }
    const text = content.map((block) => (block.type === 'text' ? block.text : '')).join('\n') + '\n' + (structured?.error?.message ?? '')
    const gated = this.#gatedMentions(text, session, settings)
    if (gated.length) {
      content.push({
        type: 'text',
        text: 'Not callable in this session: ' + gated.map((item) => item.tool + ' (' + item.reason + ')').join('; ') + '.',
      })
    }
    const next = { ...value, content }
    if (structured !== undefined) {
      next.structuredContent = gated.length ? { ...structured, gated } : structured
    }
    return next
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
  #createHandle({ name, args, session, token, tokenKey, id, info, ttl }) {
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
    handle.submitted = this.#runSubmit(handle, args, session, token)
    const view = this.#view(handle, { status: 'working', statusMessage: 'the watch request is being submitted' })
    return {
      session,
      response: { jsonrpc: '2.0', id, result: envelope({ task: view }, { serverInfo: info, meta: relatedTask(handle.id), ttlMs: 0 }) },
    }
  }

  async #runSubmit(handle, args, session, token) {
    // Returning a working handle is not completion of the submission.
    const finish = this.#beginCall(session, handle.tool, args, token)
    try {
      const run = () => this.handlers[handle.tool](args, { session })
      const value = await (finish?.run ? finish.run(run) : run())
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
      finish?.(!handle.watchTaskId || Boolean(handle.submitError) || callFailed(handle.result))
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

  #openStream(request, response, tokenKey, token) {
    if (!headerValue(request, 'accept').includes('text/event-stream')) {
      return writeJson(response, 406, { error: 'the notification stream needs Accept: text/event-stream' })
    }
    const sessionId = headerValue(request, 'mcp-session-id')
    if (!sessionId) return writeJson(response, 400, { error: 'the notification stream needs the Mcp-Session-Id header' })
    const session = this.sessions.get(sessionId)
    if (!session || session.tokenId !== String(token?.id ?? '')) return writeJson(response, 404, { error: 'unknown session' })
    this.touch(session)
    // GET is optional. Advertise the remaining methods rather than signalling
    // that the entire MCP transport is temporarily unavailable.
    const watcher = this.#watcher()
    const mode = this.#deliveryMode(session)
    if (!watcher || mode !== 'handles') {
      const error = watcher
        ? 'this session delivers watch results with ' + DELIVERY_TOOL[mode] + '; there is nothing to stream'
        : 'the task watcher is unavailable; there is nothing to stream'
      return writeJson(response, 405, { error }, { Allow: 'POST, DELETE, OPTIONS' })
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
    // Complete the handshake even if no task ever sends an event.
    response.flushHeaders?.()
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
    this.listener?.stop()
  }
}

export function registerMcp({ manager, log, version }) {
  const server = new McpServer({ manager, log, version })
  server.listener = new McpListener(server)
  server.ready = server.listener.sync()
  return server
}

function bearer(value) {
  return /^Bearer[ \t]+(\S+)$/i.exec(String(value || '').trim())?.[1] ?? ''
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
