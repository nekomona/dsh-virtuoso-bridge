/**
 * The admin out-of-band notifier: a brief that no session could be woken for
 * also reaches a program an administrator configured.
 *
 * The program is always started from an argv array with no shell, so nothing
 * in a brief can be read as a command, and the brief never appears on the
 * command line: it is written to the child's stdin, or to a file whose path is
 * passed instead.
 *
 * Nothing here throws into the watcher. Every attempt ends as a delivery
 * record, so a missing program or a non-zero exit leaves the brief claimable
 * through the pull tools instead of losing it.
 */
import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { RESUME_INSTRUCTION } from './wake.js'

export const NOTIFIER_CHANNEL = 'notifier.argv'
export const NOTIFIER_MODES = ['stdin', 'file']
export const DEFAULT_NOTIFY_TIMEOUT_MS = 15_000
export const MAX_NOTIFY_TIMEOUT_MS = 120_000
export const MAX_NOTIFY_OUTPUT = 2_000

let temporaryCount = 0

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

/**
 * Validates one notifier configuration. The executable must be an absolute
 * path and every argument must already be a string, because nothing is ever
 * joined into a command line.
 */
export function validateNotifier(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  if (!Array.isArray(value.argv) || value.argv.length === 0) {
    return { ok: false, error: 'argv must be a non-empty array of strings' }
  }
  const argv = []
  for (const item of value.argv) {
    if (typeof item !== 'string' || !item.trim()) return { ok: false, error: 'every argv element must be a non-empty string' }
    if (item.includes('\0')) return { ok: false, error: 'an argv element must not contain a null byte' }
    argv.push(item)
  }
  if (!path.isAbsolute(argv[0])) {
    return { ok: false, error: 'argv[0] must be the absolute path of the executable' }
  }
  const mode = value.mode === undefined || value.mode === null || value.mode === '' ? 'stdin' : String(value.mode)
  if (!NOTIFIER_MODES.includes(mode)) {
    return { ok: false, error: `mode must be one of ${NOTIFIER_MODES.join(', ')}` }
  }
  let file = ''
  if (mode === 'file') {
    file = typeof value.file === 'string' ? value.file.trim() : ''
    if (!file || !path.isAbsolute(file)) {
      return { ok: false, error: 'mode "file" needs the absolute path the brief is written to' }
    }
  }
  const requested = Number(
    value.timeoutMs ?? (value.timeoutSec === undefined || value.timeoutSec === null ? undefined : Number(value.timeoutSec) * 1000),
  )
  const timeoutMs = Number.isFinite(requested)
    ? Math.min(MAX_NOTIFY_TIMEOUT_MS, Math.max(1_000, Math.floor(requested)))
    : DEFAULT_NOTIFY_TIMEOUT_MS
  return { ok: true, notifier: { argv, mode, file, timeoutMs } }
}

/** What a notifier program receives: the brief plus the fixed resume instruction. */
export function notifierPayload({ connectionId, task, brief }) {
  return {
    channel: NOTIFIER_CHANNEL,
    connectionId: String(connectionId ?? ''),
    taskId: String(task?.id ?? ''),
    kind: String(task?.kind ?? ''),
    label: String(task?.request?.label ?? ''),
    briefId: String(brief?.id ?? ''),
    criterion: String(brief?.criterion ?? ''),
    body: String(brief?.body ?? ''),
    instruction: RESUME_INSTRUCTION,
  }
}

/**
 * Replaces the brief file in one step, so a notifier never reads a half-written
 * payload. The directory is not created: a missing one is a configuration
 * error, reported as a failed delivery.
 */
async function writePayload(file, payload) {
  temporaryCount += 1
  const temporary = `${file}.${process.pid}.${temporaryCount}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(payload, null, 2), 'utf8')
  await fsp.rename(temporary, file)
}

/**
 * @param ledger - the authoritative ledger; delivery attempts are recorded here.
 * @param store - the settings store; the notifier is persisted under `watch.notifier`.
 * @param log - `(level, message)`, optional.
 * @param spawnProcess - overrides the child-process spawn, for tests.
 */
export function createBriefNotifier({ ledger, store, log, spawnProcess = spawn, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  /** The stored configuration, or why it cannot be used. */
  function status() {
    let stored
    try {
      stored = store?.snapshot?.()?.watch?.notifier
    } catch (error) {
      return { ok: false, configured: false, notifier: null, error: messageOf(error) }
    }
    if (stored === undefined || stored === null) return { ok: true, configured: false, notifier: null }
    const validated = validateNotifier(stored)
    if (!validated.ok) return { ok: true, configured: false, notifier: null, error: validated.error }
    return { ok: true, configured: true, notifier: validated.notifier }
  }

  /** Stores a validated notifier, or removes it when `input` is null or disabled. */
  async function configure(input) {
    const disabled = input === null || input === false || (input && typeof input === 'object' && input.enabled === false)
    if (!disabled) {
      const validated = validateNotifier(input)
      if (!validated.ok) throw new Error(validated.error)
      await store.update({ watch: { notifier: validated.notifier } })
      return status()
    }
    await store.update({ watch: { notifier: null } })
    return status()
  }

  async function alreadyDelivered(connectionId, briefId) {
    const doc = await ledger.snapshot(connectionId)
    return doc.deliveries.some(
      (entry) => entry.briefId === briefId && entry.channel === NOTIFIER_CHANNEL && entry.outcome === 'ok',
    )
  }

  /**
   * Starts the configured program and waits for it to exit. The brief itself is
   * never an argument: file mode appends only the configured path.
   */
  function run(notifier, payload) {
    return new Promise((resolve) => {
      const args = notifier.mode === 'file' ? [...notifier.argv.slice(1), notifier.file] : notifier.argv.slice(1)
      let child
      try {
        child = spawnProcess(notifier.argv[0], args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        resolve({ ok: false, error: messageOf(error) })
        return
      }
      let settled = false
      let timedOut = false
      let output = ''
      let stdinError = ''
      let timer
      const finish = (value) => {
        if (settled) return
        settled = true
        if (timer) clearTimer(timer)
        resolve(value)
      }
      timer = setTimer(() => {
        timedOut = true
        try {
          child.kill?.('SIGKILL')
        } catch {
          // The process is already gone; its close event reports the outcome.
        }
      }, notifier.timeoutMs)
      timer?.unref?.()

      const append = (chunk) => {
        output = (output + String(chunk)).slice(-MAX_NOTIFY_OUTPUT)
      }
      child.stdout?.on?.('data', append)
      child.stderr?.on?.('data', append)
      child.on('error', (error) => finish({ ok: false, error: messageOf(error) }))
      child.on('close', (code, signal) => {
        const tail = output.trim()
        if (timedOut) {
          finish({ ok: false, error: `the notifier did not finish within ${notifier.timeoutMs} ms${tail ? `: ${tail}` : ''}` })
          return
        }
        if (stdinError) {
          finish({ ok: false, error: `the brief could not be written to the notifier: ${stdinError}` })
          return
        }
        if (code !== 0) {
          finish({ ok: false, error: `the notifier exited with ${code === null ? `signal ${signal}` : `code ${code}`}${tail ? `: ${tail}` : ''}` })
          return
        }
        finish({ ok: true })
      })

      const stdin = child.stdin
      if (stdin) {
        stdin.on?.('error', (error) => {
          stdinError = messageOf(error)
        })
        try {
          if (notifier.mode === 'stdin') stdin.write(JSON.stringify(payload) + '\n')
          stdin.end()
        } catch (error) {
          stdinError = messageOf(error)
        }
      }
    })
  }

  /**
   * Delivers one brief. Returns `{ delivered, outcome, target, error }` or
   * `{ delivered: false, reason }` when nothing was attempted; it never throws.
   */
  async function deliver(connectionId, event = {}) {
    const briefId = String(event?.brief?.id ?? '')
    if (!briefId) return { delivered: false, reason: 'no brief' }
    const configured = status()
    if (!configured.configured) return { delivered: false, reason: configured.error ?? 'no notifier is configured' }
    const notifier = configured.notifier

    let task
    let brief
    try {
      task = await ledger.get(connectionId, event.taskId ?? event.brief?.taskId)
      if (!task) return { delivered: false, reason: 'unknown task' }
      brief = (await ledger.briefs(connectionId, task.id)).find((item) => item.id === briefId)
      if (!brief) return { delivered: false, reason: 'unknown brief' }
      if (brief.state !== 'pending') return { delivered: false, reason: `brief is ${brief.state}` }
      if (await alreadyDelivered(connectionId, briefId)) return { delivered: false, reason: 'already delivered' }
    } catch (error) {
      log?.('warn', `could not read brief ${briefId}: ${messageOf(error)}`)
      return { delivered: false, reason: messageOf(error) }
    }

    const payload = notifierPayload({ connectionId, task, brief })
    let result
    try {
      if (notifier.mode === 'file') await writePayload(notifier.file, payload)
      result = await run(notifier, payload)
    } catch (error) {
      result = { ok: false, error: messageOf(error) }
    }

    try {
      if (!result.ok) {
        // A puller may have claimed the brief while the notifier ran; recording
        // a failure must never void that lease.
        const latest = (await ledger.briefs(connectionId, task.id)).find((item) => item.id === briefId)
        if (!latest || latest.state !== 'pending') {
          return { delivered: false, reason: `brief is ${latest?.state ?? 'gone'}` }
        }
      }
      await ledger.recordDelivery(connectionId, {
        briefId,
        channel: NOTIFIER_CHANNEL,
        target: notifier.argv[0],
        outcome: result.ok ? 'ok' : 'failed',
        error: result.ok ? '' : result.error,
      })
    } catch (error) {
      log?.('warn', `could not record the notifier delivery of brief ${briefId}: ${messageOf(error)}`)
      return { delivered: false, reason: messageOf(error) }
    }

    const suffix = result.ok ? 'ok' : result.error
    log?.(result.ok ? 'info' : 'warn', `brief ${briefId} to ${notifier.argv[0]}: ${suffix}`)
    return { delivered: result.ok, outcome: result.ok ? 'ok' : 'failed', target: notifier.argv[0], error: result.ok ? '' : result.error }
  }

  /** Delivers every brief that is still pending on one connection. */
  async function flush(connectionId) {
    const configured = status()
    if (!configured.configured) {
      return { ok: true, connectionId, configured: false, error: configured.error, attempted: 0, delivered: 0, failed: 0, skipped: 0, results: [] }
    }
    const pending = (await ledger.briefs(connectionId)).filter((brief) => brief.state === 'pending')
    const results = []
    for (const brief of pending) {
      results.push({ briefId: brief.id, ...(await deliver(connectionId, { type: 'brief', connectionId, taskId: brief.taskId, brief })) })
    }
    const delivered = results.filter((item) => item.delivered).length
    const failed = results.filter((item) => !item.delivered && item.outcome === 'failed').length
    return {
      ok: true,
      connectionId,
      configured: true,
      attempted: results.length,
      delivered,
      failed,
      skipped: results.length - delivered - failed,
      results,
    }
  }

  return { status, configure, deliver, flush }
}
