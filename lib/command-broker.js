import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import path from 'node:path'

// Workdir selection and CIW credentials are not SSH identities. Never share
// across saved connections even when their current destinations coincide.
export function transportIdentity(c) {
  return JSON.stringify([
    c.kind, c.sshBackend, c.host, c.user, c.sshPort, c.identityFile, c.jumpHost,
    c.jumpUser, c.sshProxy, c.sshMaxSessions, c.daemonHost, c.guiHost,
    c.deployHost, c.spectreHost, c.extraEnv,
  ])
}

export class CommandBrokers {
  #entries = new Map()
  #disposed = false

  constructor({ pluginDir, dataDir, python, onExit, onStats }) {
    this.script = path.join(pluginDir, 'runtime', 'vb_broker_server.py')
    this.cwd = dataDir
    this.python = python
    this.onExit = onExit
    this.onStats = onStats
  }

  snapshot(id) {
    const entry = this.#entries.get(id)
    if (!entry) return undefined
    return { state: entry.port ? 'ready' : 'starting', startedAt: entry.startedAt, ...entry.stats }
  }

  async attach(connection, env, profile) {
    if (this.#disposed) throw new Error('SSH broker manager is closed')
    const id = connection.id
    const identity = transportIdentity(connection)
    let entry = this.#entries.get(id)
    if (!entry) {
      const childEnv = { ...env, VB_RUNTIME_PROFILE: profile }
      delete childEnv.VB_SCRIPT_DAEMON_TOKEN
      const child = spawn(this.python(), ['-E', '-s', '-u', this.script], {
        cwd: this.cwd, env: childEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      })
      entry = { child, identity, config: env.VB_SSH_CONFIG, startedAt: Date.now(), token: randomBytes(32).toString('hex') }
      this.#entries.set(id, entry)
      entry.closed = new Promise(resolve => child.once('close', resolve))
      entry.ready = new Promise((resolve, reject) => {
        const fail = () => {
          clearTimeout(timer)
          reject(new Error('SSH command broker failed to start; check the plugin Python environment'))
          if (this.#entries.get(id) !== entry) return
          this.#entries.delete(id)
          child.kill()
          if (entry.port) this.onExit?.(id)
        }
        const timer = setTimeout(fail, 15_000)
        child.once('error', fail)
        child.once('close', fail)
        child.stdin.on('error', fail)
        const lines = createInterface({ input: child.stdout })
        lines.on('line', line => {
          let data
          try { data = JSON.parse(line) } catch { return fail() }
          if (!entry.port) {
            if (!Number.isInteger(data?.port) || data.port < 1 || data.port > 65535) return fail()
            entry.port = data.port
            clearTimeout(timer)
            resolve()
          } else if (data?.stats) {
            if (data.reset && data.reset === entry.reset?.id) entry.reset.resolve()
            entry.stats = {}
            for (const key of ['endpoints', 'active', 'connections', 'attempts', 'failures', 'backoffs', 'calls', 'expired']) {
              if (Number.isSafeInteger(data.stats[key])) entry.stats[key] = data.stats[key]
            }
            if (this.#entries.get(id) === entry) this.onStats?.()
          }
        })
        child.stdin.write(JSON.stringify({ token: entry.token }) + '\n')
      })
    }
    if (entry.identity !== identity || entry.config !== env.VB_SSH_CONFIG) {
      throw new Error('SSH broker configuration changed; restart the connection')
    }
    await entry.ready
    if (this.#entries.get(id) !== entry) throw new Error('SSH broker was stopped')
    env.VB_PLUGIN_BROKER_PORT = String(entry.port)
    env.VB_PLUGIN_BROKER_TOKEN = entry.token
  }

  async reset(id) {
    const entry = this.#entries.get(id)
    if (!entry) return
    await entry.ready
    if (this.#entries.get(id) !== entry) return
    if (entry.reset) return entry.reset.promise
    const request = { id: randomBytes(12).toString('hex') }
    entry.reset = request
    request.promise = new Promise((resolve, reject) => {
      const fail = () => reject(new Error('SSH broker reset failed; restart the connection'))
      const timer = setTimeout(fail, 10000)
      request.resolve = resolve
      entry.child.once('close', fail)
      request.cleanup = () => {
        clearTimeout(timer)
        entry.child.off('close', fail)
        entry.reset = undefined
      }
      entry.child.stdin.write(JSON.stringify({ reset: request.id }) + '\n')
    }).finally(() => request.cleanup())
    return request.promise
  }

  async stop(id) {
    const entry = this.#entries.get(id)
    if (!entry) return
    this.#entries.delete(id)
    entry.child.stdin.end()
    const timer = setTimeout(() => entry.child.kill(), 2500)
    await entry.closed
    clearTimeout(timer)
  }

  async dispose() {
    this.#disposed = true
    await Promise.all([...this.#entries.keys()].map(id => this.stop(id)))
  }
}
