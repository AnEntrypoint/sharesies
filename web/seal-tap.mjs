import fs from 'node:fs'
import { createRequire } from 'node:module'

if (process.argv.includes('--pair')) {
  const WebSocket = createRequire(process.argv[1])('ws')
  const note = (entry) => fs.appendFileSync(process.env.SEAL_TAP, JSON.stringify(entry) + '\n')
  const { emit, send } = WebSocket.prototype
  const seen = new Set()
  const look = (way, event) => {
    if (!event?.id || seen.has(way + event.id)) return
    seen.add(way + event.id)
    const d = event.tags.find((tag) => tag[0] === 'd')?.[1] ?? ''
    let content = {}
    try { content = JSON.parse(event.content) } catch {}
    if (d.startsWith('wireweave-data-rtc:')) note({ way, what: 'signal', form: content.enc === 'nip44' || content.enc === 'nip44-stay' ? 'sealed' : 'clear', address: /candidate:/.test(event.content) })
    else if (content.mac) note({ way, what: 'answer', keys: Object.keys(content).sort() })
    else if (d.startsWith('zellous-pair-opens:')) note({ way, what: 'opens' })
  }
  WebSocket.prototype.emit = function (name, ...args) {
    if (name === 'message') {
      try {
        const [verb, , event] = JSON.parse(String(args[0]))
        if (verb === 'EVENT') look('in', event)
      } catch {}
    }
    return emit.call(this, name, ...args)
  }
  WebSocket.prototype.send = function (data, ...rest) {
    try {
      const [verb, event] = JSON.parse(String(data))
      if (verb === 'EVENT') look('out', event)
    } catch {}
    return send.call(this, data, ...rest)
  }
}
