/** MCP resources: status, state, connections, runtimes, skills and docs. */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

const MAX_RESOURCE = 2 * 1024 * 1024

export function listResources({ setup }) {
  const resources = [
    { uri: 'virtuoso://status', name: 'Virtuoso Bridge status', description: 'Compact managed-runtime state', mimeType: 'application/json' },
    { uri: 'virtuoso://state', name: 'Virtuoso Bridge state', description: 'Full dashboard state with secrets removed', mimeType: 'application/json' },
    { uri: 'virtuoso://connections', name: 'Saved connections', description: 'Connection profiles with secrets removed', mimeType: 'application/json' },
    { uri: 'virtuoso://tasks', name: 'Watch tasks', description: 'Watch tasks of every connection with their brief state', mimeType: 'application/json' },
    { uri: 'docs://agent-workflows', name: 'Agent workflow recipes', description: 'Maestro, dialog and CIW recipes', mimeType: 'text/markdown' },
  ]
  return resources.concat(skillResources(setup))
}

export function listResourceTemplates() {
  return [
    { uriTemplate: 'virtuoso://runtime/{runtime}', name: 'Runtime snapshot', description: 'One managed runtime by id', mimeType: 'application/json' },
    { uriTemplate: 'virtuoso://tasks/{taskId}', name: 'Watch task', description: 'One watch task with its recent samples and briefs', mimeType: 'application/json' },
    { uriTemplate: 'skill://{skill}/{path}', name: 'Skill file', description: 'Installed SKILL.md or reference file', mimeType: 'text/markdown' },
  ]
}

export async function readResource(uri, { manager, setup }) {
  const text = String(uri || '')
  if (text === 'virtuoso://status') return jsonResource(text, manager.getAgentState())
  if (text === 'virtuoso://state') return jsonResource(text, manager.getState({ includeTaskOrigin: false }))
  if (text === 'virtuoso://connections') return jsonResource(text, { connections: manager.getState().connections || [] })
  if (text === 'virtuoso://tasks') {
    const watcher = requireWatcher(manager)
    return jsonResource(text, { tasks: watcher.stateTasks(), pendingBriefs: await watcher.pendingBriefCount() })
  }
  if (text.startsWith('virtuoso://tasks/')) {
    const watcher = requireWatcher(manager)
    const id = decodeURIComponent(text.slice('virtuoso://tasks/'.length))
    const row = watcher.stateTasks().find((item) => item.id === id)
    if (!row) throw new Error('unknown task: ' + id)
    return jsonResource(text, await watcher.status({ connection: row.connectionId, task: id }))
  }
  if (text.startsWith('virtuoso://runtime/')) {
    const id = decodeURIComponent(text.slice('virtuoso://runtime/'.length))
    const runtime = (manager.getState().runtimes || []).find((item) => String(item.id) === id)
    if (!runtime) throw new Error('unknown runtime: ' + id)
    return jsonResource(text, runtime)
  }
  if (text === 'docs://agent-workflows') {
    const file = path.join(setup.instructionsDir, 'references', 'agent-workflows.md')
    return textResource(text, await readConfined(setup.instructionsDir, file))
  }
  if (text.startsWith('skill://')) {
    const rest = decodeURIComponent(text.slice('skill://'.length))
    if (!rest || rest.includes('..') || rest.startsWith('/')) throw new Error('bad skill uri')
    const file = path.join(setup.instructionsDir, 'skills', rest)
    return textResource(text, await readConfined(path.join(setup.instructionsDir, 'skills'), file))
  }
  throw new Error('unknown resource: ' + text)
}

function jsonResource(uri, value) {
  return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }] }
}

function requireWatcher(manager) {
  const watcher = manager && manager.watcher
  if (!watcher) throw new Error('the task watcher is unavailable; see the plugin log')
  return watcher
}

function textResource(uri, value) {
  return { contents: [{ uri, mimeType: 'text/markdown', text: value }] }
}

async function readConfined(base, file) {
  const root = path.resolve(base)
  const target = path.resolve(file)
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error('resource path escapes the installed instructions')
  const stat = await fsp.stat(target).catch(() => undefined)
  if (!stat || !stat.isFile()) throw new Error('resource not found')
  if (stat.size > MAX_RESOURCE) throw new Error('resource is too large')
  return fsp.readFile(target, 'utf8')
}

function skillResources(setup) {
  try {
    const root = path.join(setup.instructionsDir, 'skills')
    if (!fs.existsSync(root)) return []
    const out = []
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const file = path.join(root, entry.name, 'SKILL.md')
      if (!fs.existsSync(file)) continue
      out.push({
        uri: 'skill://' + entry.name + '/SKILL.md',
        name: entry.name + ' skill',
        description: 'Installed agent skill: ' + entry.name,
        mimeType: 'text/markdown',
      })
    }
    return out
  } catch {
    return []
  }
}

