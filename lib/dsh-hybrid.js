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
  runs: 'Spectre: unique absolute remote log paths.',
  code: 'Inline Python or path, not both.',
  description: 'One line, max 160 chars.',
  source: '{mode: bundled|local|git, localRepoPath, repoUrl, gitRef}',
  cache: 'pip, sources, jobs, results or logs.',
}

function compact(tool) {
  const properties = Object.fromEntries(Object.entries(tool.parameters.properties).map(([name, field]) => {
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

  function resolve({ action, ...args }) {
    if (!actions.includes(action)) throw new Error(`Unknown ${name} action`)
    const tool = routes[action]
    if (action.startsWith('notify_')) args.action = action.slice('notify_'.length)
    const schema = tool.parameters
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(args, key)) throw new Error(`${action} requires ${key}`)
    }
    for (const [key, value] of Object.entries(args)) {
      if (!Object.hasOwn(schema.properties, key)) throw new Error(`${action} does not accept ${key}`)
      const field = schema.properties[key]
      const valid = field.type === 'integer' ? Number.isInteger(value) : field.type === 'string' && typeof value === 'string'
      if (!valid || (field.enum && !field.enum.includes(value))) throw new Error(`Invalid ${key} for ${action}`)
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
      let resolved
      try {
        resolved = resolve(input)
      } catch (error) {
        return { ok: false, error: error.message }
      }
      return resolved.tool.execute(resolved.args, exec)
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
  const manage = group('manage', 'Status/cancel require task. Lease briefs, act then ack with brief and lease. Briefs never authorize server cancellation.', {
    list: take('list'), status: take('status'), cancel: take('cancel'), briefs: take('briefs'), ack: take('ack'),
  })
  const notify = take('notify')
  const admin = group('admin', 'Sweep stale watches (all connections if omitted), inspect or run the configured notifier.', {
    sweep: take('sweep'), notify_show: notify, notify_run: notify,
  })
  return [...Array.from(remaining.values(), compact), manage, admin]
}
