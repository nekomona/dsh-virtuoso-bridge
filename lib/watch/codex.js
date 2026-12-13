/** Opt-in MCP notification only. A CLI exit never acknowledges the watch. */
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

export const CODEX_CHANNEL = 'codex.queue'
const THREAD = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WINDOWS = process.platform === 'win32'

function nativePath(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\x00-\x1f]/.test(file)) return false
  // No relative drive paths, network shares, shell shims or flags.
  if (WINDOWS) return /^[a-z]:[\\/]/i.test(file) && !file.slice(2).includes(':') && path.basename(file).toLowerCase() === 'codex.exe'
  return path.basename(file) === 'codex'
}

/** Whitelist settings on both admin updates and settings-file reload. */
export function normalizeCodexConfig(value) {
  if (value?.enabled !== true || !nativePath(value.executable) ||
      (value.threadId !== undefined && (typeof value.threadId !== 'string' || !THREAD.test(value.threadId))) ||
      (value.resume !== undefined && typeof value.resume !== 'boolean')) return undefined
  // Never silently broaden an existing key's legacy single-thread permission.
  return { enabled: true, executable: value.executable, ...(value.threadId ? { threadId: value.threadId } : {}), resume: value.resume === true }
}

async function verifyNative(file) {
  // The administrator selects the trusted installation; reject script wrappers
  // even when named codex. Recheck immediately before every queued message.
  if (!(await fs.stat(file)).isFile()) throw new Error('Codex requires a regular executable file')
  await fs.access(file, constants.X_OK)
  const handle = await fs.open(file, 'r')
  try {
    const bytes = Buffer.alloc(4)
    await handle.read(bytes, 0, 4, 0)
    const signature = bytes.toString('hex')
    const native = WINDOWS ? signature.startsWith('4d5a') : process.platform === 'darwin'
      ? ['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'cafebabf'].includes(signature)
      : signature === '7f454c46'
    if (!native) throw new Error('Select a native Codex executable, not a script or shell wrapper')
  } finally {
    await handle.close()
  }
}

// Locate npm's platform dependency without running or interpreting a shim.
async function* npmCandidates(dir, name) {
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[process.arch]
  const os = { win32: 'pc-windows-msvc', darwin: 'apple-darwin', linux: 'unknown-linux-musl' }[process.platform]
  if (!cpu || !os) return
  const wrappers = WINDOWS ? ['codex.cmd', 'codex.ps1', 'codex'] : ['codex']
  const found = await Promise.all(wrappers.map(async file => (await fs.stat(path.join(dir, file)).catch(() => null))?.isFile()))
  if (!found.some(Boolean)) return

  const modules = path.basename(dir) === '.bin' ? path.dirname(dir)
    : WINDOWS ? path.join(dir, 'node_modules') : path.resolve(dir, '../lib/node_modules')
  const root = path.join(modules, '@openai', 'codex')
  const pkg = `codex-${process.platform}-${process.arch}`
  for (const base of [path.join(root, 'node_modules', '@openai', pkg), path.join(modules, '@openai', pkg), root]) {
    for (const folder of ['bin', 'codex']) {
      yield path.join(base, 'vendor', `${cpu}-${os}`, folder, name)
    }
  }
}

async function* codexCandidates(searchPath) {
  const name = WINDOWS ? 'codex.exe' : 'codex'
  const dirs = searchPath.split(path.delimiter).filter(dir => nativePath(path.join(dir, name)))
  for (const dir of dirs) yield path.join(dir, name)
  for (const dir of dirs) yield* npmCandidates(dir, name)
}

async function detectCodex(searchPath) {
  for await (const file of codexCandidates(searchPath)) {
    if (!nativePath(file)) continue
    try {
      await verifyNative(file)
      return file
    } catch { /* Skip inaccessible files and wrappers. */ }
  }
  throw new Error('No native Codex found on the bridge host PATH. Enter its absolute path.')
}

export async function validateCodexConfig(value, searchPath = process.env.PATH ?? '') {
  if (value?.enabled === false) return undefined
  if (value?.enabled === true && (value.executable === undefined || value.executable === '')) {
    value = { ...value, executable: await detectCodex(searchPath) }
  }
  const config = normalizeCodexConfig(value)
  if (!config) throw new Error('Invalid Codex wake settings. Use an absolute native Codex path and boolean resume permission.')
  await verifyNative(config.executable)
  return config
}

function binding(store, origin, wake) {
  const mcp = store.snapshot().mcp
  const token = origin?.kind === 'mcp' && origin.keyId && mcp?.tokens?.find(item => item.id === origin.keyId)
  const config = normalizeCodexConfig(token?.codex)
  if (!config || mcp.enabled !== true || !token.salt || !token.hash ||
      !['standard', 'admin'].includes(token.scope ?? mcp.scope) || !['core', 'extended'].includes(token.profile ?? mcp.profile) ||
      (config.threadId && wake.threadId !== config.threadId) || (wake.resume && !config.resume)) {
    throw new Error('Codex wake is not authorized for this key, thread or resume mode')
  }
  return config
}

/** Never take executable, message, key ID or extra CLI options from the caller. */
export function authorizeCodexWake(store, origin, wake) {
  if (wake === undefined) return undefined
  if (!wake || wake.adapter !== 'codex' || typeof wake.threadId !== 'string' || !THREAD.test(wake.threadId) ||
      (wake.resume !== undefined && typeof wake.resume !== 'boolean') ||
      Object.keys(wake).some(key => !['adapter', 'threadId', 'resume'].includes(key))) {
    throw new Error('Expected a Codex wake with exact thread UUID and optional boolean resume')
  }
  binding(store, origin, wake)
  return { adapter: 'codex', threadId: wake.threadId, resume: wake.resume === true }
}

function queue(spawnProcess, executable, wake, taskId) {
  const message = 'Virtuoso Bridge watch ' + taskId + ' completed. Retrieve the brief with the MCP watcher tools, resume the associated work and acknowledge the brief.'
  const args = ['queue', '--thread', wake.threadId, '--message', message]
  if (wake.resume) args.push('--resume')
  return new Promise((resolve, reject) => {
    const child = spawnProcess(executable, args, {
      shell: false, windowsHide: true, stdio: 'ignore', cwd: path.dirname(executable), timeout: 60_000, killSignal: 'SIGKILL',
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0 && !signal) resolve()
      else reject(Object.assign(new Error('Codex queue failed'), { exitCode: code }))
    })
  })
}

/** At most one external attempt per brief, including concurrent events and restarts.
 * An interrupted/failed enqueue leaves the original brief available for MCP pull.
 */
export function createCodexWaker({ store, ledger, log, spawnProcess = spawn } = {}) {
  async function deliver(connectionId, event) {
    const briefId = event?.brief?.id
    if (!briefId || !event.taskId) return { queued: false }
    const task = await ledger.get(connectionId, event.taskId)
    if (task?.origin?.kind !== 'mcp' || !task.request?.wake || !task.briefIds.includes(briefId) ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(task.id)) return { queued: false }
    if (!await ledger.reserveCodex(connectionId, briefId)) return { queued: false }

    const entry = { briefId, channel: CODEX_CHANNEL, target: '', outcome: 'failed' }
    try {
      const wake = authorizeCodexWake(store, task.origin, task.request.wake)
      const { executable } = binding(store, task.origin, wake)
      await verifyNative(executable)
      const brief = (await ledger.briefs(connectionId, task.id)).find(item => item.id === briefId)
      if (brief?.state !== 'pending') return { queued: false }
      // A key can be revoked or reconfigured while checking the file.
      if (binding(store, task.origin, wake).executable !== executable) throw new Error('Codex target changed')
      entry.target = wake.threadId
      await queue(spawnProcess, executable, wake, task.id)
      entry.outcome = 'queued'
    } catch (error) {
      // Never persist CLI diagnostics, environment, file paths or checker output.
      let reason = 'unavailable or unauthorized'
      if (Number.isInteger(error?.exitCode)) reason = 'exited with code ' + error.exitCode
      else if (['EPERM', 'EACCES'].includes(error?.code)) reason = 'access denied'
      else if (error?.code === 'ENOENT') reason = 'executable not found'
      else if (entry.target) reason = 'launch failed or process interrupted'
      entry.error = 'Codex queue ' + reason + '; retrieve the brief via MCP'
      log?.('warn', entry.error)
    }
    await ledger.recordDelivery(connectionId, entry)
    return { queued: entry.outcome === 'queued', outcome: entry.outcome }
  }
  return { deliver }
}
