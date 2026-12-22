// Native tools retain their names, handlers and schemas. Remove verbose parameter
// prose, not constraints or approval fields. Keep watch submission separate from
// ledger operations: only submission can execute a checker.
const hints = {
  fingerprint: 'User-confirmed SHA256 only.',
  connectionConfig: 'Repeat host/user/sshPort, jump and role hosts on edits; omissions clear targets.',
  secret: 'Write-only credentials.',
  replace: 'Replace differing generated bootstrap files.',
  target: 'Dotted API path, e.g. client.schematic.',
  sandbox_permissions: 'Workspace-write: explicit target and justification for Full access.',
  recreate: 'Delete and recreate the venv.',
  confirm: 'User approved installing without OpenSSH.',
  predicate: '{metric, path, op, value}: load1/load5/memFreeBytes/diskFreeBytes/diskFreeRatio/quotaState. Disk needs absolute path; quota uses ==.',
  code: 'Inline Python or path, not both.',
  description: 'One line, max 160 chars.',
  source: '{mode: bundled|local|git, localRepoPath, repoUrl, gitRef}',
  cache: 'pip, sources, jobs, results or logs.',
}

function compact(tool) {
  const properties = Object.fromEntries(Object.entries(tool.parameters.properties).map(([name, field]) => {
    // Preserve the shared checker-mode constraints in hybrid exposure too.
    if (['extractor', 'runs', 'workload'].includes(name)) return [name, field]
    const { description, ...schema } = field
    if (hints[name]) schema.description = hints[name]
    return [name, schema]
  }))
  return { ...tool, parameters: { ...tool.parameters, properties } }
}

const prefix = 'virtuoso_bridge_watch_'

// These actions share one timeout and output renderer per group. The host sees
// the union of their flat fields, so check the selected action before dispatch.
function group(name, description, routes) {
  const actions = Object.keys(routes)
  const first = routes[actions[0]]
  const properties = {}
  for (const tool of Object.values(routes)) {
    if (tool.timeoutMs !== first.timeoutMs || tool.output !== first.output) throw new Error(`Incompatible watch action: ${tool.name}`)
    Object.assign(properties, tool.parameters.properties)
  }
  properties.action = { type: 'string', enum: actions }
  // A zero placeholder on status/cancel must survive host schema validation.
  // Enforce the original bounds only after selecting list or briefs below.
  for (const key of ['limit', 'leaseMs']) {
    if (properties[key]) properties[key] = { type: 'integer' }
  }

  function resolve(input) {
    const action = input?.action
    if (!actions.includes(action) || !Object.hasOwn(input, 'action')) throw new Error(`Expected ${name} action: ${actions.join(', ')}`)
    const tool = routes[action]
    const schema = tool.parameters
    // Some clients populate the entire flat schema. Project only advertised
    // sibling fields away; never coerce a malformed target into a default.
    const args = {}
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(properties, key)) throw new Error(`Unknown ${name} field: ${key}`)
      if (key === 'action' || !Object.hasOwn(schema.properties, key)) continue
      if (action === 'notify_show' && key === 'connection') continue
      args[key] = input[key]
    }
    if (action.startsWith('notify_')) args.action = action.slice('notify_'.length)
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(args, key)) throw new Error(`${action} requires ${key}`)
    }
    for (const [key, value] of Object.entries(args)) {
      const field = schema.properties[key]
      if (field.type === 'integer') {
        if (!Number.isSafeInteger(value) || value < field.minimum || value > field.maximum) {
          throw new Error(`${action} requires ${key} to be an integer in ${field.minimum}..${field.maximum}`)
        }
      } else if (typeof value !== 'string' || !value.trim() || (field.enum && !field.enum.includes(value))) {
        throw new Error(`Invalid ${key} for ${action}: expected ${field.enum?.join(', ') ?? 'a nonempty string'}`)
      }
    }
    return { tool, args }
  }

  return compact({
    name: prefix + name,
    description,
    parameters: { type: 'object', properties, required: ['action'], additionalProperties: false },
    output: first.output,
    timeoutMs: first.timeoutMs,
    isConcurrencySafe(input) {
      try {
        const { tool, args } = resolve(input)
        return tool.isConcurrencySafe(args)
      } catch {
        return false
      }
    },
    async execute(input, exec) {
      // Reject validation failures through DSH's execution error channel,
      // rather than returning a successful result containing "FAILED" text.
      const { tool, args } = resolve(input)
      return tool.execute(args, exec)
    },
  })
}

export function hybridTools(definitions) {
  const remaining = new Map(definitions.map(tool => [tool.name, tool]))
  function take(action) {
    const name = prefix + action
    const tool = remaining.get(name)
    remaining.delete(name)
    return tool
  }
  const manage = group('manage', 'list: state/limit (1..50); status/cancel: task; briefs: optional task/leaseMs (1000..3600000); ack after handling: brief/lease. Other action fields ignored. Cancel permanently stops monitoring only. Briefs never authorize server cancellation.', {
    list: take('list'), status: take('status'), cancel: take('cancel'), briefs: take('briefs'), ack: take('ack'),
  })
  const notify = take('notify')
  const admin = group('admin', 'sweep prunes expired watches (all connections if omitted); notify_show inspects configuration; notify_run runs the notifier.', {
    sweep: take('sweep'), notify_show: notify, notify_run: notify,
  })
  return [...Array.from(remaining.values(), compact), manage, admin]
}
