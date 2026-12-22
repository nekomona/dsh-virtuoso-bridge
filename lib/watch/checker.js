/** The `wait_for_simulation` checker contract: the last stdout line is a status object. */
import { briefText, enrichSample, normalizeCriteria, normalizePollInterval } from './scheduler.js'
import { normalizeSpectre, spectreCode } from './spectre.js'

/** Both channels expose the same remote Spectre extractor. MCP also accepts snake_case paths. */
export function spectreFields(mcp = false) {
  const path = (description) => ({ type: 'string', description, minLength: 1, maxLength: 1024, pattern: '^/' })
  const startFile = path('Remote UNIX epoch start receipt (seconds or milliseconds).')
  const exitFile = path('Remote integer exit receipt. If configured, waits for a zero exit before reporting success.')
  return {
    extractor: { type: 'string', enum: ['spectre'], description: 'wait_for_simulation: requires runs and a running bridge; replaces code/path, implies connect=true.' },
    workload: { type: 'string', maxLength: 120, description: 'wait_for_simulation with extractor="spectre" and runs only: stable historical ETA key. For code/path use label.' },
    runs: {
      type: 'array', minItems: 1, maxItems: 16,
      description: 'Only with extractor="spectre", not code/path. Unique absolute remote log paths.',
      items: {
        type: 'object', additionalProperties: false, required: ['log'],
        properties: {
          name: { type: 'string', maxLength: 80 }, log: path('Remote Spectre log.'),
          startFile, exitFile, ...(mcp ? { start_file: startFile, exit_file: exitFile } : {}),
        },
      },
    },
  }
}

/** Validate the public request before requesting approval or dispatching any checker. */
export function submittedSpectre(kind, input) {
  if (input.extractor === undefined && input.runs === undefined && input.workload === undefined) return undefined
  if (input.code !== undefined || input.path !== undefined || input.filePath !== undefined) {
    throw new Error('The Spectre extractor replaces code/path. For a custom checker, remove workload, runs and extractor; use label for the display name.')
  }
  const simulation = kind === 'wait_for_simulation'
  if (input.workload !== undefined && (!simulation || input.extractor !== 'spectre' || input.runs === undefined)) {
    const missing = simulation && input.extractor === undefined && input.runs === undefined
    throw new Error((missing ? 'a checker needs inline code or a path to a Python file; ' : '') +
      'workload is only valid for wait_for_simulation with extractor="spectre" and runs; use label instead for other watches')
  }
  if (input.extractor !== 'spectre') throw new Error('runs require extractor="spectre" on a wait_for_simulation watch')
  if (!simulation) throw new Error('Spectre extractor requires wait_for_simulation')
  if (input.predicate !== undefined || input.requiredConsecutive !== undefined) {
    throw new Error('Spectre extractor cannot be combined with resource fields')
  }
  if (input.connect !== undefined && input.connect !== true) throw new Error('Spectre extractor requires connect=true')
  return normalizeSpectre({ runs: input.runs, workload: input.workload })
}

export const CHECKER_STATES = ['running', 'finished', 'failed', 'unknown']
export const MAX_CHECKER_TAIL = 2_000

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

function tailOf(value) {
  return String(value ?? '').trim().slice(-MAX_CHECKER_TAIL)
}

/**
 * Reads one checker run. Everything the contract does not allow is a rejection
 * that carries the output tail, so a submit can tell the agent what to fix
 * instead of storing a watch that would never report anything.
 */
export function parseCheckerOutput(stdout) {
  const text = String(stdout ?? '')
  const last = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1)
  if (!last) return { ok: false, error: 'the checker printed no output', tail: tailOf(text) }
  let parsed
  try {
    parsed = JSON.parse(last)
  } catch {
    return { ok: false, error: 'the last stdout line is not JSON', tail: tailOf(text) }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'the last stdout line is not a JSON object', tail: tailOf(text) }
  }
  const state = String(parsed.state ?? '')
  if (!CHECKER_STATES.includes(state)) {
    return { ok: false, error: `the checker state must be one of ${CHECKER_STATES.join(', ')}`, tail: tailOf(text) }
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : ''
  if (!summary) return { ok: false, error: 'the checker status needs a summary string', tail: tailOf(text) }
  const status = { state, summary: summary.slice(0, MAX_CHECKER_TAIL) }
  if (typeof parsed.progress === 'number' || typeof parsed.progress === 'string') status.progress = parsed.progress
  if (typeof parsed.details === 'string') status.details = parsed.details.slice(0, 4_000)
  else if (parsed.details !== undefined && parsed.details !== null) status.details = parsed.details
  return { ok: true, status }
}

/** Turns one settled sample job into a checker status or a contract failure. */
export function checkerStatusFrom(job) {
  const state = String(job?.state ?? '')
  if (state === 'succeeded') return parseCheckerOutput(job.output ?? '')
  const reason = state === 'timeout'
    ? 'the checker timed out'
    : state === 'cancelled'
      ? 'the checker was cancelled'
      : `the checker ${state || 'did not run'}`
  return {
    ok: false,
    error: job?.error ? `${reason}: ${job.error}` : reason,
    tail: tailOf(job?.errorOutput || job?.output),
  }
}

/**
 * Runs a checker once for a sample or for the test run at submit. The runner is
 * injected, so the contract never depends on how a job is executed.
 */
export async function sampleSimulation({ run, task }) {
  try {
    const job = await run({
      // Persist data, never generated Python. Revalidate remote paths after a host restart.
      code: task?.request?.spectre ? spectreCode(task.request.spectre) : task?.request?.code,
      filePath: task?.request?.filePath,
      timeoutSec: task?.request?.timeoutSec,
    })
    return checkerStatusFrom(job)
  } catch (error) {
    return { ok: false, error: messageOf(error), tail: '' }
  }
}

/**
 * Test-runs the checker before accepting a watch. A rejected checker stores
 * nothing; a checker that already reports a terminal state creates the task and
 * its brief at once.
 */
export async function submitSimulationTask({ ledger, connectionId, request, run, origin, subInstanceId, id, pollIntervalMs }) {
  const first = await sampleSimulation({ run, task: { request } })
  if (!first.ok) return { ok: false, error: first.error, tail: first.tail }
  const interval = normalizePollInterval(pollIntervalMs ?? request?.pollIntervalMs)
  const now = typeof ledger.now === 'function' ? ledger.now() : Date.now()
  const initial = { connectionId, request, subInstanceId, samples: [], createdAt: now, kind: 'wait_for_simulation' }
  if (request.spectre) await enrichSample(ledger, initial, first.status, now)
  const task = await ledger.submit(connectionId, {
    ...(request.spectre ? { samples: [{ at: now, ok: true, status: first.status, error: '' }] } : {}),
    id,
    kind: 'wait_for_simulation',
    subInstanceId,
    origin,
    request,
    pollIntervalMs: interval,
    nextSampleAt: now + interval,
  })
  if (!normalizeCriteria(request?.criteria).includes(first.status.state)) {
    return { ok: true, task, status: first.status }
  }
  const brief = await ledger.createBrief(connectionId, {
    taskId: task.id,
    criterion: first.status.state,
    body: briefText(task, first.status.state, first.status),
  })
  return { ok: true, task: await ledger.get(connectionId, task.id), status: first.status, brief }
}
