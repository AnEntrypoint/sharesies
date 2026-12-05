import dgram from 'node:dgram'
import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import os from 'node:os'

const SERVERS = [['stun.l.google.com', 19302], ['stun.cloudflare.com', 3478]]
const COOKIE = 0x2112a442

function mapped(message, id) {
  if (message.length < 20 || message.readUInt16BE(0) !== 0x0101 || !message.subarray(8, 20).equals(id)) return null
  for (let at = 20; at + 4 <= message.length;) {
    const type = message.readUInt16BE(at)
    const length = message.readUInt16BE(at + 2)
    if (type === 0x0020 && message[at + 5] === 1) {
      const port = message.readUInt16BE(at + 6) ^ (COOKIE >>> 16)
      const raw = (message.readUInt32BE(at + 8) ^ COOKIE) >>> 0
      return { port, address: [24, 16, 8, 0].map((shift) => (raw >>> shift) & 255).join('.') }
    }
    at += 4 + length + ((4 - (length % 4)) % 4)
  }
  return null
}

async function ask(socket, [name, port]) {
  const { address } = await lookup(name, { family: 4 })
  const id = randomBytes(12)
  const request = Buffer.alloc(20)
  request.writeUInt16BE(1, 0)
  request.writeUInt32BE(COOKIE, 4)
  id.copy(request, 8)
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const answer = await new Promise((resolve) => {
      const give = (value) => {
        clearTimeout(timer)
        socket.off('message', hear)
        resolve(value)
      }
      const hear = (message) => {
        const found = mapped(message, id)
        if (found) give(found)
      }
      const timer = setTimeout(give, 1500, null)
      socket.on('message', hear)
      socket.send(request, port, address)
    })
    if (answer) return answer
  }
  return null
}

export async function natOf() {
  const socket = dgram.createSocket('udp4')
  await new Promise((resolve) => socket.bind(0, resolve))
  try {
    const answers = []
    for (const server of SERVERS) answers.push(await ask(socket, server))
    const heard = answers.filter(Boolean)
    if (heard.length < 2) return { stunAnswered: heard.length, mapping: 'not established' }
    const own = Object.values(os.networkInterfaces()).flat().map((one) => one.address)
    const [first, second] = heard
    return {
      stunAnswered: 2,
      behindNat: !own.includes(first.address),
      portKept: first.port === socket.address().port,
      mapping: first.address === second.address && first.port === second.port ? 'the same for both servers' : 'differs between the servers (symmetric)'
    }
  } finally {
    socket.close()
  }
}
