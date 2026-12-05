import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

if (process.argv.includes('--pair')) {
  const WebSocket = createRequire(process.argv[1])('ws')
  const out = path.join(process.env.SOAK_DIR, 'tap.jsonl')
  const note = (entry) => fs.appendFileSync(out, JSON.stringify({ at: Date.now(), ...entry }) + '\n')
  const live = new Set()
  const asked = new WeakMap()
  const described = (socket) => ({ url: socket.url, subscriptions: [...(asked.get(socket) ?? [])] })
  const { emit, send } = WebSocket.prototype

  WebSocket.prototype.emit = function (name, ...args) {
    if (name === 'open') {
      live.add(this)
      note({ what: 'open', url: this.url })
    }
    if (name === 'close' && live.delete(this)) note({ what: 'close', url: this.url, code: args[0] })
    if (name === 'message') {
      const head = String(args[0]).slice(0, 200)
      if (/^\["(NOTICE|CLOSED|AUTH)"|^\["OK","[0-9a-f]+",false/.test(head)) note({ what: 'said', url: this.url, text: head })
    }
    return emit.call(this, name, ...args)
  }

  WebSocket.prototype.send = function (data, ...rest) {
    const [, verb, id] = /^\["(REQ|CLOSE)","([^"]+)"/.exec(String(data).slice(0, 200)) ?? []
    if (verb) {
      const mine = asked.get(this) ?? new Set()
      asked.set(this, mine)
      if (verb === 'REQ') mine.add(id)
      else mine.delete(id)
    }
    return send.call(this, data, ...rest)
  }

  process.on('SIGUSR2', () => {
    const [chosen] = [...live].sort((a, b) => a.url.localeCompare(b.url))
    if (!chosen) return note({ what: 'drop', url: null })
    note({ what: 'drop', ...described(chosen) })
    chosen._socket.destroy()
  })
  const status = () => note({ what: 'status', sockets: [...live].map(described), residentMB: Math.round(process.memoryUsage().rss / 1048576), cpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000) })
  setInterval(status, 60000).unref()
  fs.writeFileSync(path.join(process.env.SOAK_DIR, 'host.pid'), String(process.pid))
}
