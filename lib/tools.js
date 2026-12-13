/** Agent-facing tools and the prompt section that makes them discoverable. */
import { presentApiResult } from './api-output.js'
import { formatCiwBlock } from './ciw-output.js'
import { runConfinedScript } from './confined-script.js'
import { FULL_ACCESS_MODE, installConnectionAccessGate } from './connection-access.js'
import { describePredicate } from './watch/predicates.js'
import { spectreFields, submittedSpectre } from './watch/checker.js'
import { truncate } from './util.js'

const RUNTIME_TOOL = 'virtuoso_bridge_runtime'
const API_TOOL = 'virtuoso_bridge_api'
const SCRIPT_TOOL = 'virtuoso_bridge_script'
const SETUP_TOOL = 'virtuoso_bridge_setup'
const WATCH_SUBMIT_TOOL = 'virtuoso_bridge_watch_submit'
const WATCH_LIST_TOOL = 'virtuoso_bridge_watch_list'
const WATCH_STATUS_TOOL = 'virtuoso_bridge_watch_status'
const WATCH_CANCEL_TOOL = 'virtuoso_bridge_watch_cancel'
const WATCH_BRIEFS_TOOL = 'virtuoso_bridge_watch_briefs'
const WATCH_ACK_TOOL = 'virtuoso_bridge_watch_ack'
const WATCH_SWEEP_TOOL = 'virtuoso_bridge_watch_sweep'
const WATCH_NOTIFY_TOOL = 'virtuoso_bridge_watch_notify'

const OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render(args, value) {
    return [{ type: 'text', text: renderText(args, value) }]
  },
}

const SCRIPT_OUTPUT = {
  schema: { type: 'string' },
  render(_args, value) {
    return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
  },
}

const WATCH_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render(_args, value) {
    return [{ type: 'text', text: renderWatch(value) }]
  },
}

function oneLineDescription(value) {
  const text = String(value ?? '').trim()
  if (!text) throw new Error('description is required')
  if (/[\r\n]/.test(text)) throw new Error('description must be one line')
  if (text.length > 160) throw new Error('description must be at most 160 characters')
  return text
}

function formatScriptResult(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function formatScriptJobText(job) {
  if (!job) return 'Failed\nunknown script job'
  const state = String(job.state ?? 'unknown')
  if (state === 'running') {
    const worker = job.worker ? `\nworker: ${job.worker.sessionId} (pid ${job.worker.pid})` : ''
    return `Running\njob: ${job.id}${worker}`
  }
  if (state === 'succeeded') {
    const result = formatScriptResult(job.result)
    const detail = formatScriptTimings(job)
    return `${result ? `Success\n${result}` : 'Success'}${detail}`
  }
  if (state === 'cancelled') return `Cancelled\njob: ${job.id}`
  if (state === 'timeout') return `Timed out\n${job.error || 'script exceeded its timeout'}\njob: ${job.id}`
  if (state === 'interrupted') {
    return `Interrupted\nthe host restarted while this script was running; it was not resumed\njob: ${job.id}`
  }
  const detail = job.error || job.errorOutput || job.output || `exit code ${job.exitCode ?? 'unknown'}`
  return `Failed\n${truncate(String(detail), 6000)}\njob: ${job.id}`
}

/**
 * Appends captured CIW diagnostics to a settled script job answer; a running job
 * has no CIW result yet and keeps its answer unchanged. Capture is best effort,
 * so a missing or oddly shaped ciw field simply leaves the answer unchanged.
 */
function formatScriptJob(job) {
  const text = formatScriptJobText(job)
  // Only a settled job has a CIW payload; a running or unknown state stays clean.
  if (!job || !SETTLED_SCRIPT_STATES.has(String(job.state ?? 'unknown'))) return text
  return appendCiwBlock(text, job.ciw)
}

/** States whose answer may carry a captured CIW payload. */
const SETTLED_SCRIPT_STATES = new Set(['succeeded', 'failed', 'timeout', 'cancelled'])

/** Appends a captured CIW block, keeping the answer unchanged when there is none. */
function appendCiwBlock(text, ciw) {
  const block = formatCiwBlock(ciw)
  return block ? text + '\n\n' + block : text
}

function formatScriptJobs(jobs) {
  if (!Array.isArray(jobs) || jobs.length === 0) return 'No script jobs.'
  return jobs.map((job) => `${job.description || job.id} — ${job.state}${job.error ? `: ${String(job.error).split(/\r?\n/)[0]}` : ''}`).join('\n')
}

/** One watch task in a single readable line, for a list and for a tool answer. */
function formatWatchTaskRow(task) {
  const parts = [`${task.id} [${task.kind}] ${task.state}`]
  if (task.subInstanceId) parts.push(`instance ${task.subInstanceId}`)
  const label = task.label ?? task.request?.label
  if (label) parts.push(`"${label}"`)
  const condition = task.condition
    ?? (task.kind === 'wait_for_resource' && task.request?.predicate ? describePredicate(task.request.predicate) : '')
  if (condition) parts.push(condition)
  if (task.kind === 'wait_for_resource') parts.push(`${task.consecutive}/${task.requiredConsecutive} consecutive`)
  if (task.state === 'watching') parts.push(`next sample ${formatWatchTime(task.nextSampleAt)}`)
  if (task.staleReason) parts.push(`stale: ${task.staleReason}`)
  if (task.lastError) parts.push(`last error: ${truncate(String(task.lastError), 240)}`)
  if (task.brief) parts.push(`brief ${task.brief.state} (${task.brief.criterion})`)
  return parts.join(' · ')
}

function formatWatchTime(at) {
  const due = Number(at)
  if (!Number.isFinite(due) || due <= 0) return 'never'
  const seconds = Math.round((due - Date.now()) / 1000)
  return seconds >= 0 ? `in ${seconds}s` : `${Math.abs(seconds)}s ago`
}

function formatWatchSamples(samples) {
  const recent = (Array.isArray(samples) ? samples : []).slice(-5)
  if (!recent.length) return 'samples: none yet'
  const lines = recent.map((sample) => {
    const summary = sample.status?.summary ? truncate(String(sample.status.summary), 240) : ''
    const error = sample.error ? truncate(String(sample.error), 240) : ''
    return `  ${sample.ok ? 'ok' : 'failed'}${summary ? ` ${summary}` : ''}${error ? ` — ${error}` : ''}`
  })
  return [`samples: ${Array.isArray(samples) ? samples.length : 0}`, ...lines].join('\n')
}

/** Renders one watch tool answer; every shape the watcher returns has a branch. */
function renderWatch(value) {
  if (!value || typeof value !== 'object') return 'no result'
  if (value.ok === false) {
    const message = typeof value.error === 'string' ? value.error : value.error?.message ?? value.reason ?? 'the watch request failed'
    const lines = [`FAILED: ${truncate(String(message), 1_600)}`]
    const tail = value.tail ?? value.error?.details?.tail
    if (tail) lines.push(`Checker output tail:\n${truncate(String(tail), 2_000)}`)
    if (value.error?.hint) lines.push(`Hint: ${value.error.hint}`)
    return lines.join('\n')
  }
  if (Array.isArray(value.runs)) {
    const lines = [`notifier runs: ${value.runs.length}`]
    for (const run of value.runs) {
      lines.push(`  ${run.connectionId}: delivered ${run.delivered}, failed ${run.failed}, skipped ${run.skipped}`)
      if (run.error) lines.push(`  ${run.connectionId}: ${run.error}`)
    }
    return lines.join('\n')
  }
  if (value.configured !== undefined) {
    if (!value.configured) return `no out-of-band notifier is configured${value.error ? ` (${value.error})` : ''}`
    const notifier = value.notifier
    return `notifier: ${notifier.argv.join(' ')} (mode ${notifier.mode}${notifier.file ? `, brief file ${notifier.file}` : ''}, timeout ${notifier.timeoutMs} ms)`
  }
  if (Array.isArray(value.tasks)) {
    const lines = [`${value.tasks.length} watch task(s) on ${value.connectionId}`, ...value.tasks.map((task) => `  ${formatWatchTaskRow(task)}`)]
    lines.push(`pending briefs: ${value.pendingBriefs ?? 0}`)
    return lines.join('\n')
  }
  if (Array.isArray(value.stale) || Array.isArray(value.removed)) {
    const stale = Array.isArray(value.stale) ? value.stale : []
    const removed = Array.isArray(value.removed) ? value.removed : []
    return [
      `swept: ${stale.length} stale, ${removed.length} removed`,
      ...stale.map((item) => `  stale ${item.taskId} on ${item.connectionId}: ${item.reason}`),
      ...removed.map((item) => `  removed ${item.taskId} on ${item.connectionId}`),
    ].join('\n')
  }
  if (typeof value.removed === 'string') return `removed task ${value.removed} from ${value.connectionId}`
  if (value.task && Array.isArray(value.briefs)) {
    const lines = [formatWatchTaskRow(value.task), formatWatchSamples(value.task.samples)]
    for (const brief of value.briefs) lines.push(`brief ${brief.id} (${brief.criterion}) ${brief.state}\n${brief.body}`)
    return lines.join('\n')
  }
  if (value.task) {
    const lines = [formatWatchTaskRow(value.task)]
    if (value.status?.state) lines.push(`checker: ${value.status.state} — ${truncate(String(value.status.summary ?? ''), 400)}`)
    if (value.brief) lines.push(`already satisfied (${value.brief.criterion}); this brief is waiting for you:\n${value.brief.body}`)
    return lines.join('\n')
  }
  if (Array.isArray(value.briefs)) {
    if (!value.briefs.length) return `no pending brief on ${value.connectionId}`
    return value.briefs
      .map((brief) => `brief ${brief.briefId} for ${brief.taskId} (${brief.criterion}), lease ${brief.leaseId} expires ${formatWatchTime(brief.leaseExpiresAt)}\n${brief.body}`)
      .join('\n\n')
  }
  if (value.brief) {
    return `acked brief ${value.brief.id} on ${value.connectionId}${value.alreadyAcked ? ' (it was already acked)' : ''}`
  }
  return truncate(JSON.stringify(value, null, 2), 8_000)
}

/** One compact line so a slow call is visible without opening status.json. */
function formatScriptTimings(job) {
  const setup = job?.status?.sessionSetup
  const timings = job?.timings
  const parts = []
  if (timings?.entryMs && timings?.spawnMs) parts.push(`queue ${((timings.spawnMs - timings.entryMs) / 1000).toFixed(2)}s`)
  if (setup?.connectSeconds !== undefined) {
    parts.push(`connect ${setup.connectSeconds}s${setup.tunnelReused ? ' (reused tunnel)' : ''}`)
  }
  if (timings?.entryMs && timings?.settleMs) parts.push(`total ${((timings.settleMs - timings.entryMs) / 1000).toFixed(2)}s`)
  if (job?.worker?.sessionId) parts.push(`worker ${job.worker.sessionId}`)
  return parts.length ? `\n${parts.join(' · ')}` : ''
}

function renderText(args, value) {
  if (value && value.ok === false && value.error) {
    const details = value.error.details ? `\nDetails: ${truncate(JSON.stringify(value.error.details), 6000)}` : ''
    return `FAILED: ${value.error.message}${details}${value.error.hint ? `\nHint: ${value.error.hint}` : ''}`
  }
  if (typeof value?.text === 'string') return value.text
  const pending = value?.runtime?.pendingHostKey ?? value?.pendingHostKey ?? value?.result?.pendingHostKey
  if (pending) {
    const lines = [
      `HOST KEY CONFIRMATION REQUIRED for ${pending.host}:${pending.sshPort}`,
      pending.message ?? 'Confirm the server fingerprint before connecting.',
    ]
    for (const entry of pending.unknown ?? []) {
      const host = entry.knownHostSpecs?.[0] || entry.hostSpec || entry.host || `${pending.host}:${pending.sshPort}`
      const role = entry.role === 'jump' ? ' (jump host)' : ''
      lines.push(`  ${host}${role} ${entry.type} ${entry.fingerprint}`)
    }
    for (const conflict of pending.conflicts ?? []) {
      const host = conflict.incoming?.knownHostSpecs?.[0] || conflict.incoming?.hostSpec || conflict.incoming?.host
      lines.push(
        `  CHANGED ${host ? `${host} ` : ''}${conflict.incoming?.type ?? ''} ${conflict.incoming?.fingerprint ?? ''} ` +
          `(known: ${(conflict.existing ?? []).map((item) => item.fingerprint).join(', ')})`,
      )
    }
    lines.push('Ask the user to confirm the fingerprint, then call action "trust_host" with that fingerprint.')
    return lines.join('\n')
  }
  if (value?.needsConfirmation) {
    const backends = value.backends ?? value.preflight?.backends
    return [
      'USER CONFIRMATION REQUIRED before installation.',
      value.message ?? 'OpenSSH is missing; confirm installing with the Paramiko backend.',
      backends
        ? `OpenSSH: ${backends.openssh?.available ? backends.openssh.path : 'not found'} · Paramiko: ${backends.paramiko?.installed ? `installed ${backends.paramiko.version ?? ''}` : 'will be installed'}`
        : '',
      'Ask the user. If they approve, retry action "install" with confirm=true.',
    ]
      .filter(Boolean)
      .join('\n')
  }
  if (args?.action === 'host_key' && (value?.entries || value?.probe?.entries)) {
    const probe = value.probe ?? value
    const entries = value.entries ?? probe.entries ?? []
    const known = value.known ?? probe.known ?? []
    const unknown = value.unknown ?? probe.unknown ?? []
    const resolved = probe.resolvedHost && probe.resolvedHost !== probe.host ? ` → ${probe.resolvedHost}` : ''
    const lines = [`host keys for ${probe.host ?? value.host}:${probe.sshPort ?? value.sshPort}${resolved} (${probe.source ?? value.source})`]
    for (const entry of entries) {
      const state = known.includes(entry.fingerprint) ? 'trusted' : unknown.includes(entry.fingerprint) ? 'UNTRUSTED' : 'changed'
      const host = entry.knownHostSpecs?.[0] || entry.host || entry.hostSpec
      const role = entry.role === 'jump' ? ' (jump host)' : ''
      lines.push(`  ${host ? `${host}${role} ` : ''}${entry.type} ${entry.fingerprint} [${state}]`)
    }
    if (probe.conflicts?.length || value.conflicts?.length) {
      for (const conflict of value.conflicts ?? probe.conflicts) {
        const incoming = typeof conflict.incoming === 'string' ? conflict.incoming : conflict.incoming?.fingerprint
        lines.push(`  conflict: ${incoming} (known: ${(conflict.existing ?? []).join(', ')})`)
      }
    }
    return lines.join('\n')
  }
  if (args?.action === 'test_connection') {
    const result = value?.result ?? value
    const checks = result?.checks ?? {}
    const verdict = result?.ready ? 'READY' : result?.ok ? 'SSH ONLY' : 'FAILED'
    const lines = [`connection test: ${verdict}${result?.verdict ? ` (${result.verdict})` : ''}`]
    const ssh = checks.ssh ?? {}
    lines.push(
      ssh.local
        ? '  ssh: not used (local connection)'
        : `  ssh: ${ssh.ok ? `ok${ssh.elapsedMs ? ` in ${ssh.elapsedMs} ms` : ''}` : `FAILED${ssh.error ? ` — ${truncate(String(ssh.error), 400)}` : ''}`}`,
    )
    const python = checks.remotePython
    if (python) lines.push(`  remote python: ${python.ok ? (python.selected ? `${python.selected.version || python.selected.path} (${python.selected.path})` : 'found') : (python.error || python.detail || 'not found')}`)
    const scratch = checks.scratchRoot
    if (scratch) {
      lines.push(
        `  scratch root: ${scratch.ok ? `ready (${scratch.mode || 'mode unknown'})` : (scratch.error || 'not ready')}` +
          (scratch.resolved ? ` — ${scratch.resolved}` : '') +
          (scratch.hint ? `\n    hint: ${truncate(String(scratch.hint), 500)}` : ''),
      )
    }
    const daemon = checks.daemon
    if (daemon) {
      lines.push(
        `  daemon: ${daemon.state || 'unknown'}${daemon.build ? ` (build ${daemon.build})` : ''}` +
          `${daemon.signed ? ', signed' : ''}${daemon.port || daemon.remotePort ? `, port ${daemon.remotePort || daemon.port}` : ''}` +
          (daemon.summary || daemon.message ? ` — ${truncate(String(daemon.summary || daemon.message), 400)}` : ''),
      )
    }
    if (result?.detail) lines.push(`  ${truncate(String(result.detail), 800)}`)
    return lines.join('\n')
  }
  if (args?.action === 'deploy_daemon' && value?.result) {
    const result = value.result
    const lines = [
      `deploy: ${result.ok ? 'ready' : 'failed'}${result.shared ? ' (shared install-daemon setup)' : ''}`,
      result.autoSessions ? '  mode: automatic sessions' : '  mode: fixed legacy port',
      `  scratch root: ${result.scratchRoot || '(default /tmp)'}` +
        `${result.configuredScratchRoot && result.configuredScratchRoot !== result.scratchRoot ? ` (configured ${result.configuredScratchRoot})` : ''}` +
        `${result.scratchCreated ? ' [created]' : ''}${result.scratchTightened ? ' [mode tightened]' : ''}`,
    ]
    if (result.scratchWarning) lines.push(`  warning: ${truncate(String(result.scratchWarning), 500)}`)
    if (result.setupPath) lines.push(`  setup: ${result.setupPath}`)
    if (result.loadLine) lines.push(`  load: ${result.loadLine}`)
    if (result.guidance) lines.push(`  guidance: ${truncate(String(result.guidance), 600)}`)
    return lines.join('\n')
  }
  if (args?.action === 'status' || args?.action === 'list') {
    const lines = []
    const state = value?.state ?? value
    if (state?.setup) {
      lines.push(
        `setup: ${state.setup.installed ? 'installed' : 'not installed'}${state.setup.source ? ` (${state.setup.source})` : ''}${state.setup.installing ? ', installing' : ''}` +
          (state.setup.reason ? ` — ${truncate(String(state.setup.reason), 400)}` : ''),
      )
      if (state.setup.backend) {
        const backend = state.setup.backend
        lines.push(
          `ssh backends: openssh=${backend.openssh ? 'available' : 'missing'} · paramiko=${backend.paramiko ? 'installed' : 'missing'}`,
        )
      }
      if (state.setup.cacheDir) lines.push(`cache: ${state.setup.cacheDir}`)
    }
    for (const runtime of state?.runtimes ?? []) {
      const daemon = runtime.daemon ? `; daemon: ${runtime.daemon.state}${runtime.daemon.summary ? ` (${runtime.daemon.summary})` : ''}` : ''
      const instance = runtime.instance
        ? `; instance: port ${runtime.instance.port}, pid ${runtime.instance.pid}, ${runtime.instance.work_dir}`
        : ''
      const compatibility = runtime.daemonCompatibility ? `; ${runtime.daemonCompatibility}` : ''
      const sub = runtime.subInstanceName ? ` [${runtime.subInstanceName}]` : ''
      const error = runtime.error ? `; error: ${truncate(String(runtime.error), 360)}` : ''
      const dialog = runtime.dialog?.status === 'blocked'
        ? `; dialog: ${runtime.dialog.dialogs?.[0]?.title || 'blocking CIW dialog'} (click/answer it in the CIW)`
        : runtime.dialog?.status && runtime.dialog.status !== 'clear'
          ? `; dialog inspection: ${runtime.dialog.status}${runtime.dialog.error ? ` (${truncate(String(runtime.dialog.error), 180)})` : ''}`
          : ''
      const workdir = runtime.remoteWorkDir ? `; cwd: ${runtime.remoteWorkDir}` : ''
      const busyWorkers = Array.isArray(runtime.workers) ? runtime.workers.filter((worker) => worker.busy).length : 0
      const workers = Array.isArray(runtime.workers) && runtime.workers.length
        ? `; workers: ${runtime.workers.length}${runtime.workerLimit > 0 ? `/${runtime.workerLimit}` : ''}${busyWorkers ? ` (${busyWorkers} busy)` : ''}`
        : ''
      const setup = runtime.setupHint && runtime.state !== 'running' && runtime.daemon?.state !== 'ready' && !runtime.wasReady && !dialog
        ? `; CIW: ${runtime.setupHint}`
        : ''
      const attach = runtime.attach?.attached
        ? `; reused existing daemon${runtime.attach.setupPath ? ` (${runtime.attach.setupPath})` : ''}`
        : ''
      lines.push(`runtime ${runtime.id}:${sub} ${runtime.state}${daemon}${instance}${compatibility}${workdir}${workers}${attach}${dialog}${setup}${error}`)
    }
    for (const connection of state?.connections ?? []) {
      lines.push(
        `connection ${connection.name} (${connection.id}): ${connection.kind} ${connection.user ? `${connection.user}@` : ''}${connection.host}` +
          `${connection.autoSessions ? ' auto' : `:${connection.port}`}${connection.autoSessions && connection.instancePort ? ` instance:${connection.instancePort}` : ''}` +
          `${connection.remoteWorkDir ? ` cwd:${connection.remoteWorkDir}` : ''}` +
          `${connection.sshPort && connection.sshPort !== 22 ? ` ssh:${connection.sshPort}` : ''} [${connection.runtime}${connection.daemon ? `/${connection.daemon.state}` : ''}]${connection.hasSecret ? ' [token stored]' : ''}`,
      )
    }
    for (const agent of state?.agents ?? []) {
      const activity = agent.active === false ? 'inactive' : 'active'
      lines.push(`agent ${agent.sessionId}: ${agent.calls} calls, ${activity}, ${agent.live ? 'live' : 'closed'}, last ${new Date(agent.lastUsedAt).toISOString()}`)
    }
    for (const action of state?.activeActions ?? []) {
      lines.push(`action ${action.kind}: ${action.label}`)
    }
    if (lines.length) return lines.join('\n')
  }
  return truncate(JSON.stringify(value, null, 2), 14_000)
}

function failure(error) {
  return {
    ok: false,
    error: {
      message: truncate(error instanceof Error ? error.message : String(error), 1600),
      code: error?.code ?? 'ERROR',
      details: compactDetails(error?.details),
      hint: error?.details?.hint || hintFor(error),
    },
  }
}

function compactDetails(details) {
  if (!details || typeof details !== 'object') return undefined
  return {
    stage: details.stage,
    code: details.code,
    path: details.path,
    message: details.message ? truncate(String(details.message), 1200) : undefined,
    hint: details.hint ? truncate(String(details.hint), 1200) : undefined,
    host: details.host,
    sshPort: details.sshPort,
    sshBackend: details.sshBackend,
    hostKeys: details.probe?.entries
      ? details.probe.entries.map((entry) => ({ host: entry.host, type: entry.type, fingerprint: entry.fingerprint }))
      : undefined,
    pendingHostKey: details.pendingHostKey?.unknown
      ? {
          host: details.pendingHostKey.host,
          resolvedHost: details.pendingHostKey.resolvedHost,
          sshPort: details.pendingHostKey.sshPort,
          knownHostSpecs: details.pendingHostKey.knownHostSpecs,
          unknown: details.pendingHostKey.unknown.map((entry) => ({
            host: entry.knownHostSpecs?.[0] || entry.hostSpec,
            role: entry.role,
            type: entry.type,
            fingerprint: entry.fingerprint,
          })),
          conflicts: (details.pendingHostKey.conflicts ?? []).map((conflict) => ({
            incoming: conflict.incoming?.fingerprint,
            existing: (conflict.existing ?? []).map((entry) => entry.fingerprint),
          })),
        }
      : undefined,
  }
}

function hintFor(error) {
  const message = error instanceof Error ? error.message : String(error)
  if (/host key|authenticity of host|remote host identification/i.test(message)) {
    return 'Ask the user to confirm the displayed fingerprint, then call virtuoso_bridge_runtime action "trust_host" with that fingerprint. Never trust a key without explicit confirmation.'
  }
  if (/openssh|ssh is not on path/i.test(message)) {
    return 'OpenSSH is missing. Installation can continue with the Paramiko backend after the user confirms; retry virtuoso_bridge_setup install with confirm=true.'
  }
  if (/not installed|venv|Python >=/i.test(message)) {
    return 'Call virtuoso_bridge_setup with action "install" (optionally set source.localRepoPath for a development checkout).'
  }
  if (/not running|start it first/i.test(message)) {
    return 'Call virtuoso_bridge_runtime with action "start".'
  }
  if (/daemon did not respond|waiting/i.test(message)) {
    return 'Run the printed load("...") line in the Virtuoso CIW, then poll status again.'
  }
  if (/capability handshake|protocol version mismatch|older build|older daemon|predates bridge/i.test(message)) {
    return 'The remote daemon is older than this client. Deploy the current setup (action "deploy_daemon") and load its printed line in the intended idle CIW, then start again.'
  }
  if (/could not determine the Unix user|identity check failed|WinError (?:10053|10054|10061)|no bridge daemon answered/i.test(message)) {
    return 'SSH login succeeded but no bridge daemon answered behind the tunnel. Deploy the current setup (action "deploy_daemon") and load its printed line in the intended idle CIW, then start again.'
  }
  return undefined
}

function errorOf(error) {
  return lossless(failure(error))
}

/** Tool values must be lossless JSON: drop undefined, stringify the exotic. */
function lossless(value, seen) {
  if (value === undefined) return undefined
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'function' || typeof value === 'symbol') return undefined
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) {
    return value.map((item) => {
      const next = lossless(item, seen)
      return next === undefined ? null : next
    })
  }
  if (typeof value === 'object') {
    if (seen?.has(value)) return '[circular]'
    const nextSeen = seen ?? new WeakSet()
    nextSeen.add(value)
    const output = {}
    for (const [key, item] of Object.entries(value)) {
      const next = lossless(item, nextSeen)
      if (next !== undefined) output[key] = next
    }
    nextSeen.delete(value)
    return output
  }
  return String(value)
}

function toolResult(value) {
  return lossless(value)
}

export function registerTools({ ctx, manager, log }) {
  const registrations = []
  const register = (definition) => {
    registrations.push(ctx.tools.register(definition))
  }
  const elevationFields = {
    sandbox_permissions: { type: 'string', enum: ['danger-full-access'], description: 'Workspace-write only: request unconfined execution of this inline bridge script or recurring simulation checker. Requires an explicit target and justification.' },
    justification: { type: 'string', description: 'Explain to the user why this operation needs Full access.' },
  }
  // The managed runtime is privileged. Never
  // substitute a deployment default for a missing per-session decision.
  const pythonPolicy = (exec, allowSandbox = false) => {
    const session = exec?.agent?.session
    const policy = session && ctx.get?.('sandboxPolicy')?.resolve?.({ session })
    if (policy?.mode === FULL_ACCESS_MODE) return policy
    if (allowSandbox && ['read-only', 'workspace-write'].includes(policy?.mode)) return policy
    throw new Error('Local Python scripts and simulation checkers require Full access outside the DSH sandbox.')
  }
  async function approvePython(exec, args, checker, spectre = false) {
    const target = checker ? args.connection : args.runtime || args.connection
    if (args.sandbox_permissions !== FULL_ACCESS_MODE || !args.justification?.trim() ||
        (!spectre && !args.code?.trim()) || args.path != null || !target?.trim() || (args.runtime && args.connection)) {
      throw new Error('Bridge scripts and simulation checkers require Full access. In workspace-write, pass inline code, one explicit target, sandbox_permissions="danger-full-access" and justification.')
    }
    // DSH uses displayReason (or reason) as the card title. The nested callId
    // links to the original tool arguments; don't duplicate Python in the title or audit.
    const destination = JSON.stringify(target) + (args.subInstance ? ' / ' + JSON.stringify(args.subInstance) : '')
    const purpose = args.justification.trim().split(/[\r\n\u2028\u2029]/, 1)[0]
    const summary = purpose.length > 120 ? purpose.slice(0, 119) + '…' : purpose
    const displayReason = {
      en: (spectre ? 'Allow a recurring Spectre watch (including after restart)' : checker ? 'Allow a recurring Python watch (including after restart)' : 'Allow one Python job') +
        ' on ' + destination + '? Full access outside the sandbox, including credentials and remote execution. ' + summary,
      zh: (checker ? '允许在 ' + destination + (spectre ? ' 上定期运行 Spectre 监控（重启后继续）' : ' 上定期运行 Python 监控（重启后继续）') : '允许在 ' + destination + ' 上运行一次 Python 任务') +
        '？沙箱外完全访问，包括凭据和远程执行。' + summary,
    }
    exec.signal?.throwIfAborted()
    const outcome = await ctx.get?.('approval')?.request({ agent: exec.agent, callId: exec.callId,
      toolName: checker ? WATCH_SUBMIT_TOOL : SCRIPT_TOOL, reason: displayReason.en, displayReason, signal: exec.signal })
    if (outcome !== 'allowed-once' || exec.signal?.aborted) throw new Error('Python approval ' + (outcome === 'allowed-once' ? 'cancelled' : outcome ?? 'unavailable'))
    if (pythonPolicy(exec, true).mode !== 'workspace-write') throw new Error('Session policy changed during approval.')
  }
  const awaitReady = async () => {
    if (manager.ready) await manager.ready
  }
  /**
   * The Session working directory, so a relative script path names the file the
   * agent read or wrote with its own file tools. DSH owns that directory per
   * Session (the working_directory tool can change it), so ask the service
   * instead of assuming the plugin host's process directory. Without a live
   * agent the process directory stays the historical fallback.
   */
  const scriptBaseDir = async (exec) => {
    const agent = exec?.agent
    if (!agent) return process.cwd()
    const directory = ctx.get?.('workingDirectory')
    try {
      const cwd = directory?.ensure ? await directory.ensure(agent, exec?.signal) : undefined
      if (cwd) return cwd
    } catch (error) {
      log?.('debug', `script path base: workingDirectory.ensure failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    return process.cwd()
  }
  /** Large API answers are written in full here instead of being cut off. */
  const resultsDir = () => manager.setup?.resultsDir

  register({
    name: RUNTIME_TOOL,
    description:
      'Manage virtuoso-bridge-lite (Cadence Virtuoso) runtimes that this DSH profile keeps alive across conversations. ' +
      'Use action "status" first. "start" creates or reuses the managed SSH tunnel and daemon connection for a saved server connection; ' +
      'if the state is "waiting", the user must load the printed setup in the CIW. If the state is "needs-trust", show the fingerprint to the user, ' +
      'ask whether to trust it, and only then call action "trust_host" with that fingerprint. "stop" tears down the tunnel and daemon session. ' +
      'Also creates, updates, tests and shell-probes connection profiles; credentials are stored through DSH, never returned. ' +
      'Creating a connection (or changing an existing connection\'s SSH target) is a modification outside the workspace: it grants full access on that host, ' +
      'so it asks the user for approval unless the session has Full access. Treat a rejected or unavailable approval as final.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'list', 'start', 'stop', 'restart', 'ping', 'connections', 'save_connection', 'delete_connection', 'test_connection', 'instances', 'select_instance', 'deploy_daemon', 'detect_shell', 'host_key', 'trust_host', 'orphans', 'stop_orphan'],
          description: 'The runtime or connection operation to perform.',
        },
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        runtime: { type: 'string', description: 'Runtime id (rt_...) when several runtimes exist.' },
        waitMs: { type: 'integer', description: 'Wait budget for status, start, or ping before returning a pending snapshot (default 15000; status waits for any state change).' },
        fingerprint: { type: 'string', description: 'For trust_host: the SHA256 fingerprint the user explicitly confirmed.' },
        port: { type: 'integer', description: 'For select_instance: the discovered daemon port to select.' },
        subInstance: { type: 'string', description: 'For start/restart: a configured workdir sub-instance id, name or absolute workdir.' },
        workDir: { type: 'string', description: 'For start/restart/instances/select_instance: select or filter by an absolute remote working directory. select_instance stores it with the port so the workdir filter stays consistent.' },
        replace: { type: 'boolean', description: 'For deploy_daemon: explicitly replace differing generated bootstrap files (never a shared setup).' },
        timeoutSec: { type: 'integer', description: 'For instances: discovery timeout in seconds (default 20).' },
        connectionConfig: {
          type: 'object',
          description: 'For save_connection: {name, host, user, port, autoSessions, instancePort, remoteWorkDir, daemonSetup, remoteScratchRoot, sshPort, jumpHost, jumpUser, kind, sshBackend, sshProxy, sshMaxSessions, daemonHost, deployHost, guiHost, spectreHost, envShell, cadenceEnvScript, identityFile, localPort, clientId, extraEnv, notes, enabled}. In fixed mode leave port blank to derive it from the SSH user; automatic sessions leave port unset.',
          additionalProperties: true,
        },
        secret: {
          type: 'object',
          description: 'For save_connection: write-only credentials, e.g. {"daemonToken": "..."} or {"daemonToken": null} to clear.',
          additionalProperties: true,
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: OUTPUT,
    timeoutMs: 300_000,
    isConcurrencySafe(args) {
      return ['status', 'list', 'connections', 'orphans'].includes(args?.action)
    },
    async execute(args, exec) {
      await awaitReady()
      const agentId = exec.agent?.id
      try {
        switch (args.action) {
          case 'status':
          case 'list': {
            const settled = args.waitMs ? await manager.waitForStartSettled(args.waitMs) : !manager.hasPendingStart()
            await manager.refreshDialogEvidence().catch(() => {})
            return toolResult({ ok: true, state: manager.getAgentState(), pending: !settled })
          }
          case 'connections':
            return toolResult({
              ok: true,
              connections: manager.store.snapshot().connections.map((connection) => manager.compactConnection(manager.publicConnection(connection))),
            })
          case 'start':
            return toolResult({
              ok: true,
              runtime: manager.compactRuntime(
                await manager.startRuntime(args.connection, { waitMs: args.waitMs ?? 15_000, agentId, agent: exec.agent, subInstance: args.subInstance ?? args.workDir }),
              ),
            })
          case 'stop':
            return toolResult({
              ok: true,
              runtime: manager.compactRuntime(await manager.stopRuntime(args.runtime ?? args.connection, { agentId })),
            })
          case 'restart':
            return toolResult({
              ok: true,
              runtime: manager.compactRuntime(
                await manager.startRuntime(args.connection, { waitMs: args.waitMs ?? 15_000, agentId, agent: exec.agent, subInstance: args.subInstance ?? args.workDir, restart: true }),
              ),
            })
          case 'host_key': {
            const probe = await manager.inspectHostKey(args.connection ?? args.runtime)
            return toolResult({
              ok: probe.ok !== false,
              probe: {
                host: probe.host,
                resolvedHost: probe.resolvedHost,
                sshPort: probe.sshPort,
                knownHostSpecs: probe.knownHostSpecs,
                source: probe.source,
                entries: probe.entries ?? probe.probe?.entries ?? [],
                known: probe.known ?? probe.probe?.known ?? [],
                unknown: probe.unknown ?? probe.probe?.unknown ?? [],
                conflicts: probe.conflicts ?? probe.probe?.conflicts ?? [],
                error: probe.probe?.error,
              },
            })
          }
          case 'trust_host': {
            if (!args.fingerprint) throw new Error('fingerprint is required and must be explicitly confirmed by the user')
            const trust = await manager.trustHost(args.connection ?? args.runtime, args.fingerprint, {
              subInstance: args.subInstance,
              runtimeId: args.runtime,
            })
            return toolResult({
              ok: true,
              trust: {
                trusted: trust.trusted,
                already: trust.already,
                conflict: trust.conflict,
                message: trust.message,
                entry: trust.entry,
                connection: manager.compactConnection(trust.connection),
              },
            })
          }
          case 'detect_shell': {
            const detection = await manager.detectShell(args.connection ?? args.runtime, { agentId })
            return toolResult({
              ok: true,
              detection: {
                ok: detection.ok,
                recommended: detection.recommended,
                found: detection.found,
                reason: detection.reason,
                connection: manager.compactConnection(detection.connection),
                results: Object.fromEntries(
                  Object.entries(detection.results ?? {}).map(([shell, result]) => [
                    shell,
                    { ok: result.ok, found: result.found, returncode: result.returncode, error: result.error },
                  ]),
                ),
              },
            })
          }
          case 'ping': {
            const runtime = manager.runtimeRef(args.runtime ?? args.connection)
            if (!runtime) throw new Error('no managed runtime is available; start one first')
            const status = await runtime.sidecar.request('status', {}, 30_000)
            runtime.status = status
            runtime.lastHealthAt = Date.now()
            manager.emit()
            return toolResult({
              ok: true,
              runtime: manager.compactRuntime(manager.snapshotRuntime(runtime)),
              daemon: manager.daemonInfo(status.daemon),
            })
          }
          case 'save_connection': {
            if (!args.connectionConfig) throw new Error('connectionConfig is required')
            const saved = await manager.saveConnection(args.connectionConfig, args.secret)
            return toolResult({
              ok: true,
              updated: Boolean(saved.updated),
              created: Boolean(saved.created),
              connection: manager.compactConnection(saved),
            })
          }
          case 'delete_connection':
            return toolResult({ ok: true, deleted: await manager.deleteConnection(args.connection) })
          case 'test_connection':
            return toolResult({ ok: true, result: await manager.testConnection(args.connection, { agentId }) })
          case 'instances':
            return toolResult({ ok: true, result: await manager.listInstances(args.connection, { timeoutSec: args.timeoutSec }) })
          case 'select_instance': {
            if (!args.port) throw new Error('port is required for select_instance')
            const chosen = await manager.selectInstance(args.connection, args.port, { restart: true, workDir: args.workDir })
            return toolResult({
              ok: true,
              connection: chosen.connection,
              restarted: chosen.restarted,
              restartError: chosen.restartError,
              message: `instance selector set to port ${args.port}; an active runtime restarts against it, otherwise start it next`,
            })
          }
          case 'deploy_daemon':
            return toolResult({ ok: true, result: await manager.deployDaemon(args.connection, { replace: args.replace === true }) })
          case 'orphans':
            return toolResult({ ok: true, orphans: await manager.scanOrphans() })
          case 'stop_orphan':
            return toolResult({ ok: true, result: await manager.stopOrphan(args.connection) })
          default:
            throw new Error(`unknown action ${args.action}`)
        }
      } catch (error) {
        log?.('warn', `${RUNTIME_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        return errorOf(error)
      }
    },
  })

  register({
    name: API_TOOL,
    description:
      'Call any public function of the isolated virtuoso-bridge-lite Python API through the managed runtime. ' +
      'Action "describe" answers at three zoom levels: no target returns a compact target index, target=<path> lists that target\'s method signatures and properties, ' +
      'method=<name> returns one method with its full documentation (and, without a target, which targets define it). ' +
      'Then action "call" with target/method/args/kwargs to invoke one. ' +
      'Every call takes an optional one-line description, used as the tool-call label; a method "execute_skill" call carries SKILL code and renders it like a script. ' +
      'Targets include client, client.schematic, client.layout, client.library, client.symbol, client.maestro, client.sos, client.dialogs, client.requests and spectre; ' +
      'use "class:VirtuosoClient" for class documentation. Functions returning dataclasses are converted to JSON. ' +
      'An answer that cannot fit the inline budget is written in full to the results cache and returned as a bounded preview plus that file path. ' +
      'CIW warnings, errors and printed diagnostics from the call are appended as a compact "CIW" block when any were captured.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['describe', 'call'], description: 'describe the API or execute one method.' },
        description: { type: 'string', description: 'Optional one-line description of this call for the tool-call card and history title. When omitted the card shows action, method and target; an execute_skill call shows its SKILL source as code.' },
        target: { type: 'string', description: 'Dotted object path, e.g. client.schematic or spectre. class:<Name> describes a class.' },
        method: { type: 'string', description: 'Method name: the function to invoke (action "call"), or the single method to document (action "describe", optionally with target).' },
        args: { type: 'array', description: 'Positional arguments. Use {"$type":"path","value":"..."} for Path and {"$type":"bytes","data":"<base64>"} for bytes.', items: {} },
        kwargs: { type: 'object', description: 'Keyword arguments.', additionalProperties: true },
        runtime: { type: 'string', description: 'Runtime id; omit when exactly one runtime is active.' },
        connection: { type: 'string', description: 'Connection id or name when no runtime id is given.' },
        timeoutSec: { type: 'integer', description: 'Bridge-side operation timeout in seconds (default 600).' },
        depth: { type: 'integer', description: 'Describe recursion depth (default 2).' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: OUTPUT,
    timeoutMs: 6 * 60 * 60 * 1000,
    isConcurrencySafe(args) {
      return args?.action === 'describe'
    },
    async execute(args, exec) {
      await awaitReady()
      try {
        if (args.action === 'describe') {
          return toolResult({
            ok: true,
            ...(await presentApiResult({
              action: 'describe',
              args,
              value: await manager.describeApi({
                runtime: args.runtime ?? args.connection,
                target: args.target,
                depth: args.depth,
                agentId: exec.agent?.id,
              }),
              resultsDir: resultsDir(),
            })),
          })
        }
        if (args.action === 'call') {
          if (!args.method) throw new Error('method is required for action "call"')
          const value = await manager.callApi({
            runtime: args.runtime ?? args.connection,
            target: args.target ?? 'client',
            method: args.method,
            args: args.args ?? [],
            kwargs: args.kwargs ?? {},
            timeoutSec: args.timeoutSec ?? 600,
            agentId: exec.agent?.id,
          })
          // The CIW payload is large and repeats itself; render it as a compact
          // block after the JSON answer instead of inside it.
          const presentedValue = value && typeof value === 'object' && 'ciw' in value
            ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'ciw'))
            : value
          const presented = await presentApiResult({ action: 'call', args, value: presentedValue, resultsDir: resultsDir() })
          return toolResult({
            ok: true,
            ...presented,
            text: appendCiwBlock(presented.text, value?.ciw),
          })
        }
        throw new Error(`unknown action ${args.action}`)
      } catch (error) {
        log?.('warn', `${API_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        return errorOf(error)
      }
    },
  })

  register({
    name: SCRIPT_TOOL,
    description:
      'Submit and control Python scripts that run inside the plugin-managed virtuoso-bridge venv, for batched work that does not fit individual tool calls. ' +
      'Protected sessions: local Python returns a DSH job for job_output/job_kill when available. Workspace-write may explicitly request Full access for an inline bridge job. Full access: ' +
      'The script runs in its own process with the virtuoso-bridge package importable and a job directory; use connect() to reuse the running tunnel/daemon, ' +
      'emit(value) for progress and assign result for a structured result. Jobs survive across tool calls and conversations in this DSH process. ' +
      'Fold related work into one script body rather than issuing many small calls: each call costs at least a round trip, and a script can print everything it measured. ' +
      'Every call requires a short one-line description; it is the human-facing label. ' +
      'Actions: run (code or path), status, list, cancel. Long jobs return a job id immediately. ' +
      'A run takes exactly one source, inline `code` or a workspace `path`; choose per call, and do not assume one scratch script, since every job is independent. A file offers more reuse because the harness file tools can read, edit and rerun it, which suits scripts you will revisit or grow. A relative path resolves against the Session working directory. A settled script job reports captured CIW warnings and errors as a compact "CIW" block. ' +
      'Scripts also expose list_pdk(), search_pdk(query, lib=None, limit=20) and describe_pdk(lib) for server-local PDK discovery; roots come from VB_PDK_ROOTS and VB_CDS_LIB.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['run', 'status', 'list', 'cancel'], description: 'Script operation.' },
        description: { type: 'string', description: 'Short one-line description of what this script does, for humans. Shown on the tool call and in history.' },
        code: { type: 'string', description: 'Inline Python source for action "run"; optional, mutually exclusive with path. Fine for a one-off; a file is easier to revise between runs.' },
        path: { type: 'string', description: 'Optional path to a Python file for action "run"; mutually exclusive with code. A relative path resolves against the Session working directory, so it names the file the harness file tools read or wrote. Prefer it when the script should stay reviewable and editable between runs; inline code is fine for a one-off.' },
        ...elevationFields,
        job: { type: 'string', description: 'Job id for status/cancel.' },
        runtime: { type: 'string', description: 'Runtime id; omit to use the only active runtime, or run without a connection.' },
        connection: { type: 'string', description: 'Connection id or name.' },
        connect: { type: 'boolean', description: 'When a runtime is selected, pre-connect and expose client (default true).' },
        waitMs: { type: 'integer', description: 'How long run waits before returning the job id (default 5000). A warm worker usually settles in milliseconds; a slow network is what this budget is for.' },
        timeoutSec: { type: 'integer', description: 'Hard job timeout in seconds (default 3600).' },
      },
      required: ['action', 'description'],
      additionalProperties: false,
    },
    output: SCRIPT_OUTPUT,
    timeoutMs: 300_000,
    isConcurrencySafe(args) {
      return ['status', 'list'].includes(args?.action)
    },
    async execute(args, exec) {
      await awaitReady()
      try {
        const description = oneLineDescription(args.description)
        switch (args.action) {
          case 'run': {
            const policy = pythonPolicy(exec, true)
            args = { ...args }
            if (policy.mode === 'workspace-write' && (args.sandbox_permissions || args.justification)) {
              await approvePython(exec, args, false)
            } else if (policy.mode !== FULL_ACCESS_MODE) {
              if (args.sandbox_permissions || args.justification) throw new Error('Elevation requires workspace-write.')
              const provider = ctx.get('sandbox')
              const python = manager.setup?.venvPython
              const jobs = ctx.get('jobs')
              if (!jobs?.start || !exec.agent.id) {
                const result = await runConfinedScript(provider, policy, python, args, exec.signal)
                return result + '\nRan synchronously: DSH jobs or session owner unavailable.'
              }
              exec.signal?.throwIfAborted()
              const id = jobs.start({
                kind: 'vbpython', label: description, owner: exec.agent.id,
                ...(exec.callId && { toolCall: { callId: exec.callId, rootCallId: exec.rootCallId ?? exec.callId } }),
                run() {
                  const controller = new AbortController()
                  const done = runConfinedScript(provider, policy, python, args, controller.signal).then(
                    result => ({ status: 'completed', result }),
                    error => ({ status: controller.signal.aborted ? 'killed' : 'failed', result: String(error), detail: String(error).split('\n')[0] }),
                  )
                  return { done, cancel: () => controller.abort() }
                },
              })
              return 'Running\nDSH job: ' + id + '\nUse job_output or job_kill with this job_id.'
            }
            const cwd = args.path ? await scriptBaseDir(exec) : undefined
            return formatScriptJob(await manager.runScript({
              description,
              singleUse: policy.mode !== FULL_ACCESS_MODE,
              runtime: args.runtime,
              connection: args.connection,
              code: args.code,
              filePath: args.path,
              cwd,
              connect: args.connect,
              waitMs: args.waitMs ?? 5_000,
              timeoutSec: args.timeoutSec ?? 3600,
              agentId: exec.agent?.id,
            }))
          }
          case 'status':
            return formatScriptJob(manager.getScript(args.job))
          case 'list':
            return formatScriptJobs(manager.listScripts())
          case 'cancel':
            return formatScriptJob(await manager.cancelScript(args.job))
          default:
            throw new Error(`unknown action ${args.action}`)
        }
      } catch (error) {
        log?.('warn', `${SCRIPT_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        return `Failed\n${error instanceof Error ? error.message : String(error)}`
      }
    },
  })

  // -- watch tools ---------------------------------------------------------
  //
  // The watcher samples on its own timer and hands the agent a brief when a
  // criterion is met, so no tool here waits for anything and no tool needs a
  // polling loop. Every tool is scoped to one bridge connection.

  const requireWatcher = () => {
    if (!manager.watcher) {
      throw new Error(
        manager.store?.snapshot?.().taskWatcher === false
          ? 'the task watcher is disabled in the Virtuoso Bridge settings'
          : 'the task watcher is unavailable; see the plugin log',
      )
    }
    return manager.watcher
  }
  /** The session a wake must reach, captured while the agent is still live. */
  const watchOrigin = (exec) => ({
    kind: 'dsh',
    agentId: String(exec?.agent?.id ?? ''),
    sessionId: String(exec?.agent?.session?.id ?? exec?.agent?.session ?? exec?.agent?.id ?? ''),
  })
  const runWatch = async (name, operation) => {
    await awaitReady()
    try {
      return toolResult(await operation())
    } catch (error) {
      log?.('warn', `${name} failed: ${error instanceof Error ? error.message : String(error)}`)
      return errorOf(error)
    }
  }

  register({
    name: WATCH_SUBMIT_TOOL,
    description:
      'Submit a long-horizon watch to the plugin instead of polling in a loop or writing your own watcher script. ' +
      'kind "wait_for_resource" polls one server resource metric and wakes this session when the predicate holds for N consecutive samples. ' +
      'kind "wait_for_simulation" takes a Python checker or extractor="spectre" with remote runs, runs it once to prove it reports a status, then runs it on an interval and wakes this session when the simulation is finished or failed. ' +
      'The answer says whether the task is being watched (with its poll interval) or was already satisfied; a rejected checker stores nothing and returns its output tail. ' +
      'After a successful submit, end the turn and wait for the brief: the plugin keeps watching across turns.',
    parameters: {
      type: 'object',
      properties: {
        ...elevationFields,
        kind: { type: 'string', enum: ['wait_for_resource', 'wait_for_simulation'], description: 'What to watch.' },
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        subInstance: { type: 'string', description: 'Optional configured workdir sub-instance id, name or absolute workdir.' },
        label: { type: 'string', description: 'Short one-line name for the watched work; it appears in the queue and in the brief.' },
        pollIntervalMs: { type: 'integer', description: 'Sample interval in milliseconds (10000..3600000, default 60000).' },
        predicate: {
          type: 'object',
          description:
            'For wait_for_resource: {metric, path, op, value}. metric is one of load1, load5, memFreeBytes, diskFreeBytes, diskFreeRatio, quotaState; op is one of >=, >, <=, <, ==. ' +
            'diskFreeBytes and diskFreeRatio need an absolute path; quotaState is text and only supports ==.',
          additionalProperties: true,
        },
        requiredConsecutive: { type: 'integer', description: 'For wait_for_resource: consecutive samples that must satisfy the predicate (1..10, default 2).' },
        ...spectreFields(),
        code: { type: 'string', description: 'For wait_for_simulation: inline Python checker; mutually exclusive with path.' },
        path: { type: 'string', description: 'For wait_for_simulation: path to a Python checker file; a relative path resolves against the Session working directory.' },
        criteria: { type: 'array', items: { type: 'string', enum: ['finished', 'failed'] }, description: 'For wait_for_simulation: finishing criteria to wake on; defaults to both.' },
        timeoutSec: { type: 'integer', description: 'For wait_for_simulation: per-sample checker timeout in seconds (default 120).' },
        connect: { type: 'boolean', description: 'For wait_for_simulation: the checker needs the bridge client (connect()/client), which requires a running runtime. Default false: the checker only reads logs.' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 300_000,
    isConcurrencySafe() {
      return false
    },
    execute(args, exec) {
      return runWatch(WATCH_SUBMIT_TOOL, async () => {
        args = { ...args }
        const spectre = submittedSpectre(args.kind, args)
        if (args.kind !== 'wait_for_resource' || args.code != null || args.path != null || args.sandbox_permissions || args.justification) {
          const policy = pythonPolicy(exec, true)
          if (policy.mode === 'workspace-write' && args.kind === 'wait_for_simulation') await approvePython(exec, args, true, !!spectre)
          else if (policy.mode !== FULL_ACCESS_MODE) throw new Error('Simulation checkers require Full access.')
        }
        const cwd = args.path ? await scriptBaseDir(exec) : undefined
        return requireWatcher().submit({
          connection: args.connection,
          kind: args.kind,
          subInstance: args.subInstance,
          pollIntervalMs: args.pollIntervalMs,
          origin: watchOrigin(exec),
          request: {
            label: args.label,
            predicate: args.predicate,
            requiredConsecutive: args.requiredConsecutive,
            ...(spectre ? { extractor: 'spectre', ...spectre } : {}),
            code: args.code,
            filePath: args.path,
            cwd,
            criteria: args.criteria,
            timeoutSec: args.timeoutSec,
            connect: args.connect,
          },
        })
      })
    },
  })

  register({
    name: WATCH_LIST_TOOL,
    description:
      'List the watch tasks of one bridge connection: kind, state, next sample, consecutive progress, last error and brief state. ' +
      'Use it to see what is already being watched before submitting another task.',
    parameters: {
      type: 'object',
      properties: {
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        state: { type: 'string', enum: ['watching', 'satisfied', 'delivered', 'undelivered', 'error', 'stale', 'cancelled'], description: 'Optional state filter.' },
        limit: { type: 'integer', description: 'Maximum number of tasks to return (default 50).' },
      },
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 60_000,
    isConcurrencySafe() {
      return true
    },
    execute(args) {
      return runWatch(WATCH_LIST_TOOL, () => requireWatcher().list({ connection: args.connection, state: args.state, limit: args.limit }))
    },
  })

  register({
    name: WATCH_STATUS_TOOL,
    description:
      'Read one watch task with its recent samples and its briefs. The samples explain why a watch has not fired yet (for example a metric that was not reported, or a checker that still reports "running").',
    parameters: {
      type: 'object',
      properties: {
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        task: { type: 'string', description: 'Task id (task_...).' },
      },
      required: ['task'],
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 60_000,
    isConcurrencySafe() {
      return true
    },
    execute(args) {
      return runWatch(WATCH_STATUS_TOOL, () => requireWatcher().status({ connection: args.connection, task: args.task }))
    },
  })

  register({
    name: WATCH_CANCEL_TOOL,
    description:
      'Cancel one watch task. The watch stops sampling and will never produce a brief; its pending briefs are marked undelivered.',
    parameters: {
      type: 'object',
      properties: {
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        task: { type: 'string', description: 'Task id (task_...).' },
      },
      required: ['task'],
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 60_000,
    isConcurrencySafe() {
      return false
    },
    execute(args) {
      return runWatch(WATCH_CANCEL_TOOL, () => requireWatcher().cancel({ connection: args.connection, task: args.task }))
    },
  })

  register({
    name: WATCH_BRIEFS_TOOL,
    description:
      'Claim the briefs waiting on one connection. This is the pull fallback for a session that was not woken: claiming leases a brief so a second claimer cannot take it, and the lease expires if the brief is never acked. ' +
      'Read the brief body, act on it, then ack it.',
    parameters: {
      type: 'object',
      properties: {
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        task: { type: 'string', description: 'Optional task id to claim only that task\'s brief.' },
        leaseMs: { type: 'integer', description: 'Lease duration in milliseconds (default 300000).' },
      },
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 60_000,
    isConcurrencySafe() {
      return false
    },
    execute(args, exec) {
      return runWatch(WATCH_BRIEFS_TOOL, () => {
        const origin = watchOrigin(exec)
        return requireWatcher().claim({
          connection: args.connection,
          task: args.task,
          owner: origin.sessionId || origin.agentId || 'dsh',
          leaseMs: args.leaseMs,
        })
      })
    },
  })

  register({
    name: WATCH_ACK_TOOL,
    description:
      'Acknowledge a claimed brief. Acking is the only way a task becomes "delivered"; it is idempotent and needs the lease id the claim returned. ' +
      'A brief never authorizes cancelling anything on the server: do what the brief asks, then ack it.',
    parameters: {
      type: 'object',
      properties: {
        connection: { type: 'string', description: 'Connection id or name; omit to use the default connection.' },
        brief: { type: 'string', description: 'Brief id (brief_...) from the claim.' },
        lease: { type: 'string', description: 'Lease id (lease_...) the claim returned.' },
      },
      required: ['brief', 'lease'],
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 60_000,
    isConcurrencySafe() {
      return false
    },
    execute(args) {
      return runWatch(WATCH_ACK_TOOL, () => requireWatcher().ack({ connection: args.connection, briefId: args.brief, leaseId: args.lease }))
    },
  })

  register({
    name: WATCH_SWEEP_TOOL,
    description:
      'Run the stale check now: tasks whose connection is gone or disabled, whose checker file disappeared or that are far overdue stop sampling and are listed with their reason, and old terminal tasks past retention are removed. ' +
      'A pending brief is never removed.',
    parameters: {
      type: 'object',
      properties: {
        connection: { type: 'string', description: 'Connection id or name; omit to sweep every connection that has a ledger.' },
      },
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 120_000,
    isConcurrencySafe() {
      return false
    },
    execute(args) {
      return runWatch(WATCH_SWEEP_TOOL, () => requireWatcher().sweep(args.connection ? { connection: args.connection } : {}))
    },
  })

  register({
    name: WATCH_NOTIFY_TOOL,
    description:
      'Inspect and run the out-of-band notifier for watch briefs. action "show" reports whether an administrator configured a notifier program; action "run" delivers the briefs that are still pending through it. ' +
      'The notifier itself is configured with the admin-scoped MCP tool vbridge_task_notify and never from here: it starts a program on this machine.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['show', 'run'], description: 'Notifier operation.' },
        connection: { type: 'string', description: 'Connection id or name for action "run"; omit to use the default connection.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: WATCH_OUTPUT,
    timeoutMs: 120_000,
    isConcurrencySafe(args) {
      return args?.action === 'show'
    },
    execute(args) {
      return runWatch(WATCH_NOTIFY_TOOL, () => {
        const watcher = requireWatcher()
        if (args.action === 'show') return watcher.notifierStatus()
        if (args.action === 'run') return watcher.flushNotifier(args.connection ? { connection: args.connection } : {})
        throw new Error(`unknown action ${args.action}`)
      })
    },
  })

  register({
    name: SETUP_TOOL,
    description:
      'Install, update and diagnose the isolated virtuoso-bridge-lite environment used by this plugin. ' +
      'The plugin bundles a snapshot, but can also install from a local development checkout (source.localRepoPath) or clone a git repository at a ref. ' +
      'The Paramiko SSH extra is installed by default. If OpenSSH (ssh) is not on PATH, install stops and asks for confirmation before continuing with Paramiko only. ' +
      'Use action "status" before installing, "preflight" to inspect backends and source, "install" to create or repair the venv, "diagnose" for a readiness report, and "configure" or "set_source" to persist choices. ' +
      'Status and preflight return a compact state projection; use "diagnose" or the dashboard when plugin-level details are required. ' +
      'Installation may take minutes and returns a pending result after waitMs; poll "status".',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'preflight', 'install', 'update', 'diagnose', 'configure', 'set_source', 'caches', 'clear_cache'], description: 'Setup operation.' },
        recreate: { type: 'boolean', description: 'Delete and recreate the venv before installing.' },
        confirm: { type: 'boolean', description: 'For install/update: the user approved installing without OpenSSH (Paramiko backend only).' },
        waitMs: { type: 'integer', description: 'How long install waits before returning (default 20000).' },
        source: {
          type: 'object',
          description: 'Source selection: {mode: bundled|local|git, localRepoPath, repoUrl, gitRef}.',
          additionalProperties: true,
        },
        settings: {
          type: 'object',
          description: 'Runtime defaults: {pythonPath, autoInstall, autoStart, defaultConnection, logToCiw, maxScripts, scriptWorker, scriptWorkerIdleMs, scriptWorkerMax, scriptWorkerEvictIdleMs, cacheDir, installSshExtra, ciwReport, defaultRemoteScratchRoot}. scriptWorker (default true) keeps one long-lived per-session script process; scriptWorkerIdleMs (default 600000, 0 disables) shuts it down when idle; scriptWorkerMax (default 4, 0 = unlimited) caps live workers per runtime so warm workers do not overfill the connection budget; scriptWorkerEvictIdleMs (default 60000) is how long a worker must be idle before its slot may be reclaimed — below it the run falls back to a process per script instead of evicting a warm worker. ciwReport (default true) attaches captured CIW warnings and errors to tool results.',
          additionalProperties: true,
        },
        cache: { type: 'string', description: 'Cache id for clear_cache: pip, sources, jobs, results or logs.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: OUTPUT,
    timeoutMs: 1_800_000,
    isConcurrencySafe(args) {
      return ['status', 'caches', 'diagnose'].includes(args?.action)
    },
    async execute(args, exec) {
      await awaitReady()
      try {
        switch (args.action) {
          case 'status': {
            const setup = await manager.refreshSetup(true)
            return toolResult({ ok: true, setup: manager.compactSetup(setup) })
          }
          case 'preflight': {
            const preflight = await manager.setup.preflight()
            return toolResult({ ok: true, preflight: compactPreflight(preflight) })
          }
          case 'install':
          case 'update': {
            const waitMs = args.waitMs ?? 20_000
            const promise = manager.install({ recreate: args.recreate === true, agentId: exec.agent?.id, confirm: args.confirm === true })
            const result = await Promise.race([
              promise.then((value) => ({ done: true, value })),
              new Promise((resolve) => setTimeout(() => resolve({ done: false }), waitMs)),
            ])
            if (!result.done) {
              return toolResult({
                ok: true,
                pending: true,
                setup: manager.compactSetup(manager.setupStatus),
                message: 'installation is still running; poll action "status"',
              })
            }
            return toolResult({
              ok: result.value?.ok === true,
              install: {
                ok: result.value?.ok === true,
                version: result.value?.version,
                warnings: result.value?.warnings,
                needsConfirmation: result.value?.needsConfirmation === true,
                message: result.value?.message,
              },
              setup: manager.compactSetup(manager.setupStatus),
              needsConfirmation: result.value?.needsConfirmation === true,
              message: result.value?.message,
            })
          }
          case 'diagnose': {
            const diagnosis = await manager.diagnose({ agentId: exec.agent?.id })
            return toolResult({
              ok: diagnosis.ok,
              diagnosis: {
                ok: diagnosis.ok,
                checks: (diagnosis.checks ?? []).map((check) => ({ name: check.name, ok: check.ok, detail: check.detail })),
              },
            })
          }
          case 'configure': {
            if (!args.settings) throw new Error('settings is required')
            return toolResult({ ok: true, result: await manager.updateSettings(args.settings) })
          }
          case 'set_source': {
            if (!args.source) throw new Error('source is required')
            return toolResult({ ok: true, setup: await manager.updateSource(args.source) })
          }
          case 'caches':
            return toolResult({ ok: true, caches: await manager.refreshCaches(true) })
          case 'clear_cache':
            if (!args.cache) throw new Error('cache is required')
            return toolResult({ ok: true, result: await manager.clearCache(args.cache) })
          default:
            throw new Error(`unknown action ${args.action}`)
        }
      } catch (error) {
        log?.('warn', `${SETUP_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        return errorOf(error)
      }
    },
  })

  const gateDisposer = installConnectionAccessGate({ ctx, manager, toolName: RUNTIME_TOOL })
  if (typeof gateDisposer === 'function') registrations.push(gateDisposer)

  const promptSection = ctx.get('systemPrompt')
  let promptDisposer
  if (promptSection) {
    promptDisposer = promptSection.section({
      name: 'virtuoso-bridge',
      order: 41,
      text: [
        '## Cadence Virtuoso (virtuoso-bridge-lite)',
        '',
        `The ${RUNTIME_TOOL}, ${API_TOOL}, ${SCRIPT_TOOL} and ${SETUP_TOOL} tools control a managed virtuoso-bridge-lite environment; the virtuoso_bridge_watch_* tools watch one for you.`,
        'Use them instead of running Python, SKILL, ssh or the virtuoso-bridge CLI through the shell.',
        `Installed virtuoso-bridge documentation and skills: ${manager.setup.instructionsDir}`,
        'Before using bridge commands, read the matching installed SKILL.md and references (relative to that directory); do not guess `virtuoso-bridge` CLI flags:',
        '  skills/virtuoso/SKILL.md, skills/spectre/SKILL.md, skills/netlist/SKILL.md, skills/optimizer/SKILL.md, skills/search/SKILL.md',
        '  skills/virtuoso/references/connection.md for connection, deployment, automatic sessions and instance selection.',
        'For long Maestro runs and dialogs, use the existing MaestroJobManager, client.dialogs and x11.dismiss_window APIs; the recipes are in references/agent-workflows.md. The plugin runs no simulation and keeps no job store for them.',
        'The installed skill catalog entry "virtuoso-bridge" indexes the same files.',
        '',
        `1. ${RUNTIME_TOOL} action "status" returns compact setup, connection, runtime, daemon, selected-instance and active-operation state. Add waitMs only while a start is in progress to wait for a state change. Start with action "start".`,
        '   A runtime may report "waiting": its SSH tunnel is up but the Virtuoso CIW has not loaded the bridge setup. Tell the user to run the printed load("...") line in the CIW, then poll status.',
        '   A runtime may report "needs-trust" on a first connection. The plugin opens a confirmation question in the conversation when a live agent is available; otherwise use the dashboard. Show the fingerprint and only call trust_host after the user confirms it. An extra untrusted key type does not block a host that already has a trusted type; a changed key of a trusted type is never replaced automatically and requires removing the stale known_hosts entry.',
        '   The daemon field distinguishes a running daemon from an unreachable, auth-failed or version-mismatched daemon even when the SSH runtime is up. The instance field names the selected automatic-session port, Virtuoso PID and working directory.',
        '   For automatic sessions use action "instances" to list discoverable daemons. A configured remoteWorkDir selects the matching instance automatically before the tunnel opens; if no workdir is set and several instances remain, the start error lists them and the dashboard opens an instance chooser. Ask the user which one to use, then call action "select_instance" with that port (and workDir when the dashboard reported one); do not guess. Configured workdir sub-instances are started with subInstance (id, name or absolute workdir) and use their workdir as the discovery filter.',
        '   Use action "deploy_daemon" to prepare the account bootstrap without connecting; load the returned load line in the intended idle CIW. Shared setups managed by install-daemon are never replaced by a client.',
        `2. ${API_TOOL} action "describe" returns a compact target index; add target=<path> for method signatures and method=<name> for one method's full documentation; action "call" invokes one on client, client.schematic, client.layout, client.library, client.symbol, client.maestro, client.sos, client.dialogs, client.requests or spectre. Pass a one-line description with a call so its tool card is readable.`,
        `3. ${SCRIPT_TOOL} runs batched Python in the plugin venv. Protected local scripts use a fresh sandbox and DSH jobs (job_output/job_kill). Workspace-write can request one unconfined inline bridge run or recurring simulation watch with an explicit target, sandbox_permissions="danger-full-access" and justification. Rejection is final. Use connect() inside the script to reuse the runtime; assign result for structured output.`,
        '   Prefer one larger script over several small ones: fold the probes, edits and checks you need into a single body and print what you measured. Each extra call costs a round trip even when the worker is warm.',
        '   A run takes one source, inline code or a workspace file path; choose per call, and jobs are independent rather than tied to a single scratch script. A file gives more reuse: the ordinary file tools can read, edit and rerun it, so it suits work you expect to revisit, while inline code is fine for a one-off probe. A relative path resolves against the Session working directory.',
        '   PDK helpers: `list_pdk()`, `search_pdk(query, lib=None, limit=20)` and `describe_pdk(lib)` are available in every script; they scan server-local roots from `VB_PDK_ROOTS` and `VB_CDS_LIB` (remote-only PDKs are absent). Reference: references/pdk-python-api.md.',
        `4. ${SETUP_TOOL} installs or repairs the venv from the pinned bundled virtuoso-bridge-lite/ submodule, a local development checkout, or a git repository. It installs the Paramiko extra by default; if OpenSSH is missing it asks for confirmation before continuing with Paramiko only.`,
        `5. ${WATCH_SUBMIT_TOOL} submits a long-horizon watch on one connection instead of a polling loop or a watcher script of your own. kind "wait_for_resource" samples one server metric until the predicate holds for N consecutive samples; kind "wait_for_simulation" test-runs the Python checker you pass (inline code or a file path) and then runs it on an interval until it reports finished or failed. A rejected checker stores nothing and returns its output tail.`,
        '   After a successful submit, end the turn. The plugin samples on its own timer, survives host restarts and wakes this session with a brief; do not poll for it.',
        `   ${WATCH_LIST_TOOL} shows what a connection is already watching, ${WATCH_STATUS_TOOL} reads one task with its recent samples, ${WATCH_CANCEL_TOOL} stops one, and ${WATCH_SWEEP_TOOL} runs the stale check now.`,
        `   A brief is delivered by waking the session; if a turn was missed, ${WATCH_BRIEFS_TOOL} claims the pending briefs and ${WATCH_ACK_TOOL} acks one with the lease id the claim returned. Read the brief, do what it asks, then ack it: a brief carries no credentials and never authorizes cancelling anything on the server.`,
        `   ${WATCH_NOTIFY_TOOL} shows the out-of-band notifier an administrator configured for briefs no session could take and runs it for the briefs still pending; the notifier itself is configured with the admin-scoped MCP tool vbridge_task_notify.`,
        '',
        'Connections use a fixed daemon port derived from the SSH user by default, or opt into automatic sessions with OS-assigned ports, an optional work-directory filter, a shared daemon setup path and an explicit instance-port selector. csh/sh is auto-detected from the configured Cadence environment script. Configuration, including the cache directory, is in the left sidebar\'s "Virtuoso Bridge" page.',
        'Creating a new connection (or changing an existing connection\'s SSH target) is a modification outside the workspace: it grants full access (shell, Python and SKILL) on that host. `virtuoso_bridge_runtime` asks the user for approval unless the session has Full access. A rejected or unavailable approval is final: do not edit the plugin settings file or otherwise work around it.',
        '`save_connection` persists the target fields you pass, so when editing a row repeat its current host, user, sshPort, jump and role hosts; omitting them clears the saved target and also asks for approval.',
        'The background tunnel and daemon are process-wide and survive across conversations; the right-sidebar runtime panel (toggled from the composer when the current session has an active bridge) shows the same state. Never assume a background daemon is healthy: poll the runtime status before relying on it.',
      ].join('\n'),
    })
    registrations.push(promptDisposer)
  }

  return {
    dispose() {
      for (const dispose of registrations.reverse()) {
        try {
          dispose()
        } catch {
          // ignore
        }
      }
    },
  }
}

export { RUNTIME_TOOL, API_TOOL, SCRIPT_TOOL, SETUP_TOOL, renderText }

function compactPreflight(preflight) {
  if (!preflight) return undefined
  return {
    ok: Boolean(preflight.python?.ok && preflight.source?.exists),
    python: { ok: Boolean(preflight.python?.ok), version: preflight.python?.version },
    source: preflight.source?.mode,
    installed: Boolean(preflight.installed),
    venvReady: Boolean(preflight.venv?.exists),
    backends: preflight.backends
      ? {
          openssh: { available: Boolean(preflight.backends.openssh?.available), version: preflight.backends.openssh?.version },
          paramiko: { installed: Boolean(preflight.backends.paramiko?.installed), version: preflight.backends.paramiko?.version },
          preferred: preflight.backends.preferred,
          needsConfirmation: Boolean(preflight.backends.needsConfirmation),
        }
      : undefined,
    needsConfirmation: Boolean(preflight.needsConfirmation),
    message: preflight.message,
  }
}
