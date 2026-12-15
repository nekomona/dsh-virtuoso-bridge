/**
 * Host half of the Virtuoso Bridge plugin.
 *
 * Owns the process-wide setup manager, saved connections, sidecars and script
 * jobs; registers the agent tools, the prompt section and the dashboard HTTP
 * transport.  The browser half lives in client.js.
 */
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BridgeManager } from './lib/manager.js'
import { registerHttp } from './lib/http.js'
import { registerTools } from './lib/tools.js'
import { registerMcp } from './lib/mcp/server.js'
import { SettingsStore } from './lib/store.js'
import { SetupManager } from './lib/setup.js'
import { ensureDir } from './lib/util.js'

const require = createRequire(import.meta.url)
const pkg = require('./package.json')
const pluginDir = path.dirname(fileURLToPath(import.meta.url))

export const inject = ['tools']

export function apply(ctx, config = {}) {
  const dataDir = resolveDataDir(config)
  const log = createLogger(ctx)
  log('info', `host plugin loading (data: ${dataDir})`)

  ctx.effect(() => {
    let manager
    let tools
    let http
    let mcp
    let skillDisposer
    let disposed = false
    const store = new SettingsStore({ dataDir, baseConfig: config })
    const setup = new SetupManager({
      pluginDir,
      dataDir,
      store,
      log: (level, message) => log(level, message),
    })
    manager = new BridgeManager({
      ctx,
      pluginDir,
      dataDir,
      store,
      setup,
      credentials: ctx.get('credentials'),
      userQuestions: ctx.get('userQuestions'),
      log,
      version: pkg.version,
    })
    // Invalidate temporary continuation authority on the same stop edges as DSH.
    ctx.inject(['goals'], goalCtx => {
      goalCtx.on('session/event', (session, event) => {
        if (event.type === 'turn/end' && ['aborted', 'max-tokens'].includes(event.data?.reason?.kind)) {
          manager.watcher?.goalGate.forget(session.id)
        }
      })
      goalCtx.on('agent/disposed', ({ agent }) => manager.watcher?.goalGate.forget(agent.id))
      goalCtx.on('agent/error', ({ agent }) => manager.watcher?.goalGate.forget(agent.id))
      goalCtx.on('goal/changed', ({ agent }) => {
        // Recheck after the goal service finishes publishing the mutation.
        queueMicrotask(() => manager.watcher?.goalGate.changed(agent.id))
      })
      // Cordis returns fresh service proxies. Track lifetime, not proxy identity.
      goalCtx.effect(() => () => manager.watcher?.goalGate.held.clear(), 'virtuoso-bridge: goal holds')
    })
    // The webserver is composed after feature plugins on a cold boot. Inject it
    // so the dashboard route is registered when the service becomes active
    // (and re-registered if it is replaced), instead of reading a one-shot
    // ctx.get() during this plugin's initial activation.
    ctx.inject(['webServer'], (webCtx) => {
      http = registerHttp({ ctx: webCtx, manager, log })
      manager.dashboard = http
      webCtx.effect(
        () => () => {
          manager.dashboard = undefined
          try {
            http?.dispose()
          } catch {
            // ignore
          }
          http = undefined
        },
        'virtuoso-bridge: dashboard endpoint',
      )
    })

    const ready = (async () => {
      await ensureDir(dataDir)
      const { dshExposure } = await store.load()
      if (disposed) return
      // Pin the catalog until the next plugin activation, including after settings edits.
      tools = registerTools({ ctx, manager, log, exposure: dshExposure })
      manager.credentials = ctx.get('credentials')
      await manager.init()
      if (disposed) return
      // Replacing the GUI service must not interrupt external MCP sessions.
      mcp = registerMcp({ manager, log, version: pkg.version })
      manager.mcp = mcp
      await mcp.ready
      if (disposed) return
      manager.emit()
      try {
        skillDisposer = await registerBridgeSkill(ctx, manager, log, dshExposure)
      } catch (error) {
        log('warn', `could not register the bridge skill: ${error instanceof Error ? error.message : String(error)}`)
      }
      log('info', 'host plugin ready')
    })().catch((error) => {
      log('error', `initialization failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    manager.ready = ready

    return async () => {
      if (disposed) return
      disposed = true
      log('info', 'host plugin unloading')
      mcp?.dispose()
      try {
        tools?.dispose()
      } catch {
        // ignore
      }
      try {
        skillDisposer?.()
      } catch {
        // ignore
      }
      try {
        http?.dispose()
      } catch {
        // ignore
      }
      await ready.catch(() => {})
      await manager?.dispose().catch(() => {})
      log('info', 'host plugin unloaded')
    }
  }, 'virtuoso-bridge: host plugin')
}

async function registerBridgeSkill(ctx, manager, log, dshExposure) {
  const skills = ctx.get('skills')
  if (!skills?.register) {
    log('warn', 'skills service is unavailable; bridge documentation remains on disk')
    return undefined
  }
  const definition = await manager.setup.skillDefinition(dshExposure)
  if (!definition) {
    log('warn', 'bridge skill definition is unavailable; use the installed documentation')
    return undefined
  }
  const dispose = skills.register(definition)
  log('info', `registered skill "${definition.name}" from ${manager.setup.instructionsDir}`)
  return dispose
}

function resolveDataDir(config) {
  const configured = config?.dataDir ?? process.env.VB_PLUGIN_DATA_DIR
  if (configured) return path.resolve(String(configured).replace(/^~(?=$|[\\/])/, os.homedir()))
  const profile = process.env.DSH_PROFILE ?? 'default'
  return path.join(os.homedir(), '.dsh', 'virtuoso-bridge', String(profile))
}

function createLogger(ctx) {
  return (level, message) => {
    const line = `[virtuoso-bridge] ${message}`
    try {
      const logger = ctx.logger
      if (level === 'error' && logger?.error) logger.error(line)
      else if (level === 'warn' && logger?.warn) logger.warn(line)
      else if (level === 'debug') {
        if (process.env.DSH_DEBUG_VIRTUOSO_BRIDGE) console.log(line)
      } else if (logger?.info) logger.info(line)
      else if (level === 'error') console.error(line)
      else if (level === 'warn') console.warn(line)
      else console.log(line)
    } catch {
      // Logging must never break the plugin.
    }
  }
}
