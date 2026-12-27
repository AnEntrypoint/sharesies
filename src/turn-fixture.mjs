import dgram from 'node:dgram'
import os from 'node:os'
import { createHash, createHmac } from 'node:crypto'

const COOKIE = 0x2112a442
const REALM = 'test'
const NONCE = 'nonce'
const METHOD = { allocate: 0x003, refresh: 0x004, send: 0x006, data: 0x007, permit: 0x008, bind: 0x009 }
const ATTR = { username: 0x0006, integrity: 0x0008, error: 0x0009, channel: 0x000c, lifetime: 0x000d, peer: 0x0012, data: 0x0013, realm: 0x0014, nonce: 0x0015, relayed: 0x0016, mapped: 0x0020 }

export const localAddress = () => Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address ?? '127.0.0.1'

function attribute(type, value) {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(value.length, 2)
  return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)])
}

function attributes(message) {
  const found = new Map()
  for (let at = 20; at + 4 <= message.length;) {
    const length = message.readUInt16BE(at + 2)
    found.set(message.readUInt16BE(at), { value: message.subarray(at + 4, at + 4 + length), at })
    at += 4 + Math.ceil(length / 4) * 4
  }
  return found
}

function xorAddress({ address, port }) {
  const value = Buffer.alloc(8)
  value.writeUInt16BE(1, 0)
  value.writeUInt16BE(port ^ (COOKIE >>> 16), 2)
  value.writeUInt32BE((address.split('.').reduce((n, part) => n * 256 + Number(part), 0) ^ COOKIE) >>> 0, 4)
  return value
}

function readAddress(value) {
  const number = (value.readUInt32BE(4) ^ COOKIE) >>> 0
  return { port: value.readUInt16BE(2) ^ (COOKIE >>> 16), address: [24, 16, 8, 0].map((shift) => (number >>> shift) & 255).join('.') }
}

function build(type, id, body, key) {
  const head = Buffer.alloc(20)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(body.length + (key ? 24 : 0), 2)
  head.writeUInt32BE(COOKIE, 4)
  id.copy(head, 8)
  const message = Buffer.concat([head, body])
  return key ? Buffer.concat([message, attribute(ATTR.integrity, createHmac('sha1', key).update(message).digest())]) : message
}

function signedBy(message, found, key) {
  const integrity = found.get(ATTR.integrity)
  if (!integrity) return false
  const covered = Buffer.from(message.subarray(0, integrity.at))
  covered.writeUInt16BE(integrity.at - 20 + 24, 2)
  return createHmac('sha1', key).update(covered).digest().equals(integrity.value)
}

const HIDDEN = '192.0.2.1'

export async function startTurn({ username, password, hidesPeers = false }) {
  const key = createHash('md5').update([username, REALM, password].join(':')).digest()
  const address = localAddress()
  const server = dgram.createSocket('udp4')
  const allocations = new Map()
  const behind = new Map()
  const shown = (peer) => {
    if (!hidesPeers) return peer
    behind.set(peer.port, peer.address)
    return { address: HIDDEN, port: peer.port }
  }
  const seen = { usernames: [], granted: 0, refused: 0, relayedBytes: 0, readable: false }
  const bind = (socket) => new Promise((resolve) => socket.bind(0, address, resolve))

  const handle = async (message, from) => {
    const client = from.address + ':' + from.port
    const allocation = allocations.get(client)
    const toClient = (bytes) => server.send(bytes, from.port, from.address)
    const relay = (bytes, peer) => {
      seen.relayedBytes += bytes.length
      seen.readable ||= bytes.includes('through the relay')
      allocation.socket.send(bytes, peer.port, peer.address === HIDDEN ? behind.get(peer.port) : peer.address)
    }
    if (message[0] >= 0x40 && message[0] <= 0x7f) {
      const peer = allocation?.channels.get(message.readUInt16BE(0))
      if (peer) relay(message.subarray(4, 4 + message.readUInt16BE(2)), peer)
      return
    }
    const type = message.readUInt16BE(0)
    const method = type & 0x3eef
    const id = message.subarray(8, 20)
    const found = attributes(message)
    if (type === METHOD.send + 0x10) {
      if (allocation) relay(found.get(ATTR.data).value, readAddress(found.get(ATTR.peer).value))
      return
    }
    if (type & 0x0110) return
    const user = found.get(ATTR.username)?.value.toString()
    if (user !== undefined) seen.usernames.push(user)
    if (user !== username || !signedBy(message, found, key)) {
      if (user !== undefined) seen.refused += 1
      return toClient(build(method | 0x0110, id, Buffer.concat([
        attribute(ATTR.error, Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')])),
        attribute(ATTR.realm, Buffer.from(REALM)),
        attribute(ATTR.nonce, Buffer.from(NONCE))
      ])))
    }
    const answer = []
    const lifetime = Buffer.alloc(4)
    lifetime.writeUInt32BE(600)
    if (method === METHOD.allocate) {
      let own = allocation
      if (!own) {
        const socket = dgram.createSocket('udp4')
        own = { socket, channels: new Map() }
        allocations.set(client, own)
        await bind(socket)
        socket.on('message', (bytes, from) => {
          const peer = shown(from)
          seen.relayedBytes += bytes.length
          const channel = [...own.channels].find(([, p]) => p.address === peer.address && p.port === peer.port)?.[0]
          if (channel === undefined) return toClient(build(METHOD.data + 0x10, Buffer.alloc(12, 7), Buffer.concat([attribute(ATTR.peer, xorAddress(peer)), attribute(ATTR.data, bytes)])))
          const head = Buffer.alloc(4)
          head.writeUInt16BE(channel, 0)
          head.writeUInt16BE(bytes.length, 2)
          toClient(Buffer.concat([head, bytes]))
        })
        seen.granted += 1
      }
      answer.push(attribute(ATTR.relayed, xorAddress({ address, port: own.socket.address().port })), attribute(ATTR.mapped, xorAddress(from)), attribute(ATTR.lifetime, lifetime))
    }
    if (method === METHOD.refresh) answer.push(attribute(ATTR.lifetime, lifetime))
    if (method === METHOD.bind) allocation?.channels.set(found.get(ATTR.channel).value.readUInt16BE(0), readAddress(found.get(ATTR.peer).value))
    toClient(build(method | 0x0100, id, Buffer.concat(answer), key))
  }

  server.on('message', (message, from) => { handle(message, from).catch(() => {}) })
  await bind(server)
  return {
    url: 'turn:' + address + ':' + server.address().port,
    seen,
    close() {
      server.close()
      for (const { socket } of allocations.values()) socket.close()
    }
  }
}
