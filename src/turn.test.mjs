import { test } from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { installRtcGlobals, makeNativePeerConnectionFactory } from './rtc-node.js'
import { dieAfter } from './deadline.mjs'

dieAfter(120000)

const COOKIE = 0x2112a442
const ALLOCATE = 0x0003
const REFUSED = 0x0113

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
    found.set(message.readUInt16BE(at), message.subarray(at + 4, at + 4 + length))
    at += 4 + Math.ceil(length / 4) * 4
  }
  return found
}

async function askingTurn(t) {
  const socket = dgram.createSocket('udp4')
  t.after(() => socket.close())
  let heard
  const username = new Promise((resolve) => { heard = resolve })
  socket.on('message', (message, from) => {
    if (message.readUInt16BE(0) !== ALLOCATE) return
    const sent = attributes(message).get(0x0006)
    if (sent) return heard(sent.toString())
    const body = Buffer.concat([
      attribute(0x0009, Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')])),
      attribute(0x0014, Buffer.from('test')),
      attribute(0x0015, Buffer.from('nonce'))
    ])
    const head = Buffer.alloc(20)
    head.writeUInt16BE(REFUSED, 0)
    head.writeUInt16BE(body.length, 2)
    head.writeUInt32BE(COOKIE, 4)
    message.copy(head, 8, 8, 20)
    socket.send(Buffer.concat([head, body]), from.port, from.address)
  })
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve))
  return { port: socket.address().port, username }
}

test('turn-credentials: the CLI host signs in to a TURN server with its name and password', { timeout: 30000 }, async (t) => {
  const turn = await askingTurn(t)
  await installRtcGlobals()
  const ndc = await import('node-datachannel')
  const { RTCPeerConnection } = await import('node-datachannel/polyfill')
  t.after(() => ndc.cleanup())
  const connect = makeNativePeerConnectionFactory({ PeerConnection: ndc.PeerConnection, PolyfillRTCPeerConnection: RTCPeerConnection })
  const pc = connect({ iceServers: [{ urls: 'turn:127.0.0.1:' + turn.port, username: 'sharer@home', credential: 'p:a/s s' }] })
  t.after(() => pc.close())
  pc.createDataChannel('probe')
  await pc.setLocalDescription()
  let timer
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no signed request reached the TURN server')), 10000) })
  t.after(() => clearTimeout(timer))
  assert.equal(await Promise.race([turn.username, late]), 'sharer@home')
})
