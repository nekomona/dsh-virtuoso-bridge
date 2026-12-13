/**
 * DSH wake delivery: a brief becomes one ordinary follow-up turn in the session
 * that submitted the watch.
 *
 * Nothing here throws into the watcher. Every attempt ends as a delivery
 * record, so a missing service, a refused target or a failed flush leaves the
 * brief claimable through the pull tools instead of losing it.
 */
import { randomUUID } from 'node:crypto'

// External plugins cannot resolve the host's private workspace packages.
// Mirror DSH's immutable user message for this single text block only.
function createWakeMessage({ content, source }) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze(content[0])]),
    source: Object.freeze(source),
  })
}

export const WAKE_CHANNEL = 'dsh.followup'
export const WAKE_SOURCE_KIND = 'virtuoso-bridge/watch'
export const MAX_WAKE_TEXT = 8_000

/**
 * The one fixed instruction every wake ends with, so a client that lost its
 * context still acts correctly.
 */
export const RESUME_INSTRUCTION =
  'Resume the work this watch was waiting on and report what it found. This message carries no credentials and authorizes no cancellation on the server.'

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

function depthOf(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** The text an agent is woken with: the brief plus the fixed resume instruction. */
export function wakeText(brief) {
  return [
    'A virtuoso-bridge watch you submitted reached its finishing criterion.',
    String(brief?.body ?? '').trim(),
    RESUME_INSTRUCTION,
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, MAX_WAKE_TEXT)
}

/**
 * @param ctx - the plugin Context; a missing one means there is no DSH channel.
 * @param ledger - the authoritative ledger; delivery attempts are recorded here.
 * @param log - `(level, message)`, optional.
 * @param loadMessageFactory - overrides the standalone factory for tests.
 */
export function createSessionWaker({ ctx, ledger, log, loadMessageFactory } = {}) {
  function service(name) {
    try {
      return typeof ctx?.get === 'function' ? ctx.get(name) : undefined
    } catch {
      return undefined
    }
  }

  function archived(sessionId) {
    const ids = service('workspaceRegistry')?.archivedSessionIds
    return Array.isArray(ids) ? ids.includes(sessionId) : false
  }

  let factory
  async function messageFactory() {
    if (factory) return factory
    if (!loadMessageFactory) return createWakeMessage
    const loaded = await loadMessageFactory()
    const create = loaded?.createUserMessage
    if (typeof create !== 'function') throw new Error('the DSH message factory is unavailable')
    factory = create
    return factory
  }

  /**
   * The agent a brief may be delivered to, or the reason it may not. A
   * delegated session is refused; a subagent resolves to its tree root, because
   * reminder delivery never routes through subagent routing.
   */
  async function resolve(sessionId) {
    const agents = service('agents')
    const controller = service('sessionController')
    const canRead = typeof agents?.get === 'function'
    const canActivate = typeof controller?.resolveAgent === 'function'
    if (!canRead && !canActivate) return { outcome: 'unavailable', error: 'the DSH agents service is unavailable' }

    let agent = canRead ? agents.get(sessionId) : undefined
    if (!agent && canActivate) {
      const resolved = await controller.resolveAgent(sessionId)
      if (!resolved?.agent) {
        return { outcome: 'unavailable', error: resolved?.error ? messageOf(resolved.error) : `session ${sessionId} could not be resolved` }
      }
      agent = resolved.agent
    }
    if (!agent) return { outcome: 'unavailable', error: `session ${sessionId} has no live agent` }

    if (depthOf(agent.session?.header?.delegationDepth) > 0) {
      return { outcome: 'refused', error: `session ${sessionId} is a delegated session; reminders are not delivered to it` }
    }
    if (depthOf(agent.options?.subagentDepth) > 0) {
      const subagents = service('subagents')
      let root
      try {
        root = typeof subagents?.rootOf === 'function' ? subagents.rootOf(agent) : undefined
      } catch (error) {
        return { outcome: 'refused', error: `the tree root of ${sessionId} could not be resolved: ${messageOf(error)}` }
      }
      if (!root || root === agent) return { outcome: 'refused', error: `session ${sessionId} is a subagent session with no tree root` }
      if (depthOf(root.session?.header?.delegationDepth) > 0) {
        return { outcome: 'refused', error: 'the tree root of this watch is a delegated session' }
      }
      agent = root
    }

    const target = String(agent.session?.id ?? agent.id ?? sessionId)
    if (archived(target)) return { outcome: 'refused', target, error: `session ${target} is archived` }
    if (typeof agent.followup !== 'function') return { outcome: 'unavailable', target, error: 'the resolved agent cannot take a follow-up' }
    const sessions = service('sessions')
    if (typeof sessions?.flush !== 'function') {
      return { outcome: 'unavailable', target, error: 'the DSH session persistence service is unavailable' }
    }
    return { agent, target, sessions }
  }

  async function attempt(task, brief) {
    const sessionId = String(task.origin?.sessionId ?? '')
    if (archived(sessionId)) return { outcome: 'refused', target: sessionId, error: `session ${sessionId} is archived` }
    const resolved = await resolve(sessionId)
    if (resolved.outcome) return { ...resolved, target: resolved.target ?? sessionId }

    const create = await messageFactory()
    const message = create({
      content: [{ type: 'text', text: wakeText(brief) }],
      source: { kind: WAKE_SOURCE_KIND },
    })
    resolved.agent.followup(message)
    // A queued turn that persistence never acknowledged is not a delivery: the
    // brief stays claimable rather than being reported as woken.
    const flushed = await resolved.sessions.flush(resolved.agent.session)
    if (!flushed) throw new Error('session persistence did not acknowledge the brief')
    return { outcome: 'ok', target: resolved.target, error: '' }
  }

  async function withoutInitiator(operation) {
    const agents = service('agents')
    if (typeof agents?.withoutInitiator !== 'function') return operation()
    // A watcher timer is shared process-local work, not an agent's own turn.
    return agents.withoutInitiator(operation)
  }

  async function alreadyDelivered(connectionId, briefId) {
    const doc = await ledger.snapshot(connectionId)
    return doc.deliveries.some(
      (entry) => entry.briefId === briefId && entry.channel === WAKE_CHANNEL && entry.outcome === 'ok',
    )
  }

  /**
   * Delivers one brief. Returns `{ delivered, outcome, target, error }` or
   * `{ delivered: false, reason }` when nothing was attempted; it never throws.
   */
  async function deliver(connectionId, event = {}) {
    const briefId = String(event?.brief?.id ?? '')
    if (!briefId) return { delivered: false, reason: 'no brief' }
    if (typeof ctx?.get !== 'function') return { delivered: false, reason: 'no DSH context' }

    let task
    let brief
    try {
      task = await ledger.get(connectionId, event.taskId ?? event.brief?.taskId)
      if (!task) return { delivered: false, reason: 'unknown task' }
      // Only a watch a DSH session submitted may wake a DSH session.
      if (task.origin?.kind !== 'dsh' || !task.origin.sessionId) return { delivered: false, reason: 'not a DSH session' }
      brief = (await ledger.briefs(connectionId, task.id)).find((item) => item.id === briefId)
      if (!brief) return { delivered: false, reason: 'unknown brief' }
      if (brief.state !== 'pending') return { delivered: false, reason: `brief is ${brief.state}` }
      if (await alreadyDelivered(connectionId, briefId)) return { delivered: false, reason: 'already delivered' }
    } catch (error) {
      log?.('warn', `could not read brief ${briefId}: ${messageOf(error)}`)
      return { delivered: false, reason: messageOf(error) }
    }

    let result
    try {
      result = await withoutInitiator(() => attempt(task, brief))
    } catch (error) {
      result = { outcome: 'error', target: String(task.origin.sessionId), error: messageOf(error) }
    }

    try {
      if (result.outcome !== 'ok') {
        // A puller may have claimed the brief while the wake ran; recording a
        // failure must never void that lease.
        const latest = (await ledger.briefs(connectionId, task.id)).find((item) => item.id === briefId)
        if (!latest || latest.state !== 'pending') {
          return { delivered: false, reason: `brief is ${latest?.state ?? 'gone'}` }
        }
      }
      await ledger.recordDelivery(connectionId, {
        briefId,
        channel: WAKE_CHANNEL,
        target: result.target,
        outcome: result.outcome,
        error: result.error,
      })
    } catch (error) {
      log?.('warn', `could not record the wake of brief ${briefId}: ${messageOf(error)}`)
      return { delivered: false, reason: messageOf(error) }
    }

    const suffix = result.error ? ` (${result.error})` : ''
    log?.(result.outcome === 'ok' ? 'info' : 'warn', `brief ${briefId} to ${result.target}: ${result.outcome}${suffix}`)
    return { delivered: result.outcome === 'ok', outcome: result.outcome, target: result.target, error: result.error }
  }

  return { deliver }
}
