import { formatCiwBlock } from './ciw-output.js'

// Only remove the bridge's own echo, never a similarly named user result.
export function withoutCommandEcho(value, args) {
  if ((args.target ?? 'client') !== 'client' || args.method !== 'run_shell_command') return value
  const cmd = args.args?.[0] ?? args.kwargs?.cmd
  const result = value?.result ?? value
  if (typeof cmd !== 'string' || !cmd || result?.metadata?.cmd !== cmd) return value
  const copy = { ...result, metadata: { ...result.metadata } }
  delete copy.metadata.cmd
  if (!Object.keys(copy.metadata).length) delete copy.metadata
  const prefix = 'Shell command failed: ' + cmd
  if (Array.isArray(copy.errors)) copy.errors = copy.errors.map(error => {
    if (error === prefix) return 'Shell command failed'
    if (typeof error !== 'string' || !error.startsWith(prefix + ' (')) return error
    return 'Shell command failed' + error.slice(prefix.length)
  })
  return result === value ? copy : { ...value, result: copy }
}

function scriptJob(job, list = false) {
  if (!job || typeof job !== 'object') return job
  const { id, state, description, runtimeId, connectionId, result, error, exitCode, output, errorOutput, events, ciw } = job
  const summary = { id, state, runtimeId, connectionId }
  if (list) return { ...summary, description, error: error || undefined }
  return {
    ...summary, result, error: error || undefined, exitCode: exitCode || undefined,
    output: output && output !== result && output !== error ? output : undefined,
    errorOutput: errorOutput && errorOutput !== error ? errorOutput : undefined,
    events: events?.length ? events : undefined, ciw,
  }
}

function compactPayload(data, name, args) {
  if (name === 'vbridge_status' && data.access) {
    const { note, gated, ...access } = data.access
    if (data.guide) return { guide: data.guide }
    const state = { ...data.state }
    if (!args.sections?.length) {
      delete state.generatedAt
      if (state.ok === true) delete state.ok
      if (Array.isArray(state.agents)) {
        const live = state.agents.filter(agent => agent.live).length
        delete state.agents
        if (live) state.liveAgents = live
      }
      if (!state.activeActions?.length) delete state.activeActions
    }
    return { ...data, state, access, pending: data.pending || undefined }
  }
  if (name === 'vbridge_api_call') {
    const { target, method, ...payload } = withoutCommandEcho(data, args)
    return payload
  }
  if (name === 'vbridge_script_run' || name === 'vbridge_script_cancel') return scriptJob(data.job)
  if (name === 'vbridge_script_list' && Array.isArray(data.jobs)) return { jobs: data.jobs.map(job => scriptJob(job, true)) }
  // Explicit status is the diagnostic view. Keep timings, paths and worker details.
  if (name === 'vbridge_script_status') {
    const { codePreview, ...details } = data
    return details
  }
  return data
}

// Use one representation at the HTTP boundary, after authorization, task
// bookkeeping and protocol handling. Keep image blocks and task handles intact.
export function agentResponse(message, response) {
  const result = response.result
  if (!['tools/call', 'tasks/result'].includes(message?.method) || !Array.isArray(result?.content) || !result.structuredContent) return response
  let name = String(message.params?.name ?? '')
  let args = message.params?.arguments ?? {}
  if (name === 'vbridge_call') {
    name = String(args.operation ?? '')
    args = args.arguments ?? {}
  }
  let payload = result.isError ? result.structuredContent : compactPayload(result.structuredContent, name, args)
  if (!payload) return response
  if (payload.ciw && typeof payload.ciw === 'object') payload = { ...payload, ciw: formatCiwBlock(payload.ciw) || undefined }
  const json = JSON.stringify(payload)
  // Never cut a lease, error, or task handle out of a successful reply.
  const text = json.length > 200000 && !result.isError && message.method === 'tools/call' && !name.startsWith('vbridge_task_')
    ? JSON.stringify({ truncated: true, chars: json.length, id: payload.id, state: payload.state, error: payload.error,
        ciw: payload.ciw, preview: json.slice(0, 14000), hint: 'Narrow the query or summarize in a script.' })
    : json
  const content = [{ type: 'text', text }, ...result.content.filter(block => block.type !== 'text')]
  return { ...response, result: { content, isError: result.isError === true } }
}
