import { EventEmitter } from 'node:events'
import { WebSocket } from 'ws'

const ADDRESSED = new Set(['EVENT', 'EOSE', 'CLOSED'])
const CONNECTING = 0
const OPEN = 1
const CLOSED = 3

const parsed = (text) => {
  try {
    const message = JSON.parse(text)
    return Array.isArray(message) ? message : []
  } catch {
    return []
  }
}

export function createSharedSockets(WebSocketImpl = WebSocket) {
  const lines = new Map()
  let renamed = 0

  const tell = (member, name, ...args) => {
    if (name !== 'error' || member.listenerCount('error')) member.emit(name, ...args)
  }

  function opened(line, member) {
    if (member.readyState !== CONNECTING || !line.members.has(member)) return
    member.readyState = OPEN
    tell(member, 'open')
    member.onopen?.()
  }

  function closed(member) {
    member.readyState = CLOSED
    tell(member, 'close')
    member.onclose?.()
  }

  const tooLong = (member, text) => member.maxPayload > 0 && Buffer.byteLength(text) > member.maxPayload

  function deliver(member, text) {
    if (member.readyState !== OPEN) return
    tell(member, 'message', text)
    member.onmessage?.({ data: text })
  }

  function open(url) {
    const line = { url, socket: new WebSocketImpl(url), members: new Set(), owners: new Map() }
    lines.set(url, line)
    line.socket.on('open', () => {
      for (const member of line.members) opened(line, member)
    })
    line.socket.on('message', (raw) => {
      const text = raw.toString()
      const message = parsed(text)
      if (!ADDRESSED.has(message[0])) {
        for (const member of line.members) if (!tooLong(member, text)) deliver(member, text)
        return
      }
      const owner = line.owners.get(message[1])
      if (!owner) return
      if (tooLong(owner.member, text)) return owner.member.close()
      deliver(owner.member, owner.id === message[1] ? text : JSON.stringify([message[0], owner.id, ...message.slice(2)]))
    })
    line.socket.on('error', () => {
      for (const member of line.members) {
        tell(member, 'error', new Error('relay connection failed'))
        member.onerror?.()
      }
    })
    line.socket.on('close', () => {
      if (lines.get(url) === line) lines.delete(url)
      const members = [...line.members]
      line.members.clear()
      for (const member of members) closed(member)
    })
    return line
  }

  return class SharedSocket extends EventEmitter {
    constructor(url, { maxPayload = 0 } = {}) {
      super()
      this.maxPayload = maxPayload
      this.readyState = CONNECTING
      this.wireIds = new Map()
      this.line = lines.get(url) ?? open(url)
      this.line.members.add(this)
      if (this.line.socket.readyState === OPEN) setImmediate(opened, this.line, this)
    }

    send(text) {
      if (this.readyState !== OPEN || this.line.socket.readyState !== OPEN) return
      const [type, id, ...rest] = parsed(text)
      if (type !== 'REQ' && type !== 'CLOSE') return this.line.socket.send(text)
      let wire = this.wireIds.get(id)
      if (type === 'CLOSE') {
        if (wire === undefined) return
        this.wireIds.delete(id)
        this.line.owners.delete(wire)
      } else if (wire === undefined) {
        wire = this.line.owners.has(id) ? id + '~' + ++renamed : id
        this.wireIds.set(id, wire)
        this.line.owners.set(wire, { member: this, id })
      }
      this.line.socket.send(wire === id ? text : JSON.stringify([type, wire, ...rest]))
    }

    close() {
      if (this.readyState === CLOSED) return
      for (const id of [...this.wireIds.keys()]) this.send(JSON.stringify(['CLOSE', id]))
      this.line.members.delete(this)
      this.readyState = CLOSED
      if (!this.line.members.size) {
        if (lines.get(this.line.url) === this.line) lines.delete(this.line.url)
        this.line.socket.close()
      }
      setImmediate(closed, this)
    }
  }
}
