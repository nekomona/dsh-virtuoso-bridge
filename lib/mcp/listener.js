import { createServer } from 'node:http'

export const DEFAULT_MCP_PORT = 32161
export const validPort = port => Number.isInteger(port) && port >= 1024 && port <= 65535

// One IPv4 loopback socket per enabled profile. Never fall back to a random
// port: a client with a saved Authorization header must know its destination.
export class McpListener {
  constructor(owner) {
    this.owner = owner
    this.pending = Promise.resolve()
  }

  sync() {
    this.pending = this.pending.then(async () => {
      const { enabled, port } = this.owner.settings()
      if (this.owner.closed) return
      if (enabled && this.server?.listening && this.port === port) return
      this.stop()
      this.error = undefined
      if (!enabled) return
      const authority = `127.0.0.1:${port}`
      const server = createServer((req, res) => {
        if (req.headers.host !== authority || (req.headers.origin !== undefined && req.headers.origin !== `http://${authority}`)) {
          res.writeHead(403).end()
          return
        }
        this.owner.handle(req, res).catch(() => {
          if (!res.headersSent) res.writeHead(500)
          res.end()
        })
      })
      this.server = server
      this.port = port
      await new Promise(resolve => {
        server.once('close', resolve)
        server.on('error', error => {
          if (this.server === server) {
            this.error = `MCP unavailable on ${authority}: ${error.code || 'listen failed'}. Check the port before connecting.`
            this.owner.log?.('warn', this.error)
            this.stop()
          }
          resolve()
        })
        server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
          if (this.server !== server || this.owner.closed) server.close()
          else this.owner.log?.('info', 'MCP listening on ' + authority)
          resolve()
        })
        server.unref()
      })
    })
    return this.pending
  }

  stop() {
    const server = this.server
    this.server = undefined
    server?.close()
    server?.closeAllConnections()
  }
}
