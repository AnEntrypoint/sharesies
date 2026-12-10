import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import DHT from 'hyperdht'
import Protomux from 'protomux'
import encodings from 'compact-encoding'
import { WebSocketServer } from 'ws'
import { verifyEvent } from 'nostr-tools'
import { EphemeralRelay } from 'wireweave/ephemeral-relay'
import { getProtocol } from './protocol.js'
import { runServer } from './server.js'
import { deriveKeyPair } from './keys.js'
import { parseInvite, proveInvite, roomForHost } from './invite.js'
import { createRtcTransport } from './rtc-node.js'
import { restrictPeers } from './rtc-peers.js'
import { FRAME, decodeFrame, decodeText, encodeFrame } from './rtc-protocol.js'
import { createSharedSession } from './session.js'
import { makeRtcClient } from './rtc-server.js'
import { LIMITS } from './limits.js'
import { rng } from './forward/fixtures.mjs'
import { browser, zellousGuest } from './pairing/live-fixtures.mjs'
import { createWorld, startRelays } from './pairing/fixtures.mjs'

const posix = { skip: process.platform === 'win32', timeout: 120000 }
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(check, what, ms = 30000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await pause(25)
  }
}

async function hosted(t, options) {
  const testnet = await createTestnet(3)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-attack-'))
  const auditLog = path.join(dir, 'audit.log')
  const host = await runServer({ localTTY: false, bootstrap: testnet.bootstrap, auditLog, ...options })
  const node = new DHT({ bootstrap: testnet.bootstrap })
  t.after(async () => {
    await node.destroy()
    await host.stop()
    await testnet.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { host, node, testnet, audit: () => fs.readFileSync(auditLog, 'utf8') }
}

async function muxGuest(node, invite, handshake = { command: '', args: [], width: 80, height: 24 }) {
  const { seed, hostKey } = parseInvite(invite)
  const { handshakeSpawn, resize } = await getProtocol()
  const { keyPair } = await deriveKeyPair(seed)
  const socket = node.connect(Buffer.from(hostKey, 'hex'), { keyPair })
  socket.on('error', () => {})
  const seen = { output: '', bytes: 0, closed: false }
  socket.on('close', () => { seen.closed = true })
  await new Promise((resolve) => socket.once('open', resolve))
  const mux = new Protomux(socket)
  const messages = [{ encoding: encodings.buffer }, { encoding: encodings.buffer, onmessage: (d) => { seen.bytes += d.length; seen.output = (seen.output + d).slice(-20000) } }, { encoding: encodings.buffer }, { encoding: encodings.uint }, { encoding: resize }, { encoding: encodings.string }, { encoding: encodings.string }]
  const channel = mux.createChannel({ protocol: 'hypershell', id: null, handshake: handshakeSpawn, messages })
  channel.open(handshake)
  return { socket, mux, channel, seen, send: (slot, value) => channel.messages[slot].send(value), type: (text) => channel.messages[0].send(Buffer.from(text)) }
}

test('atk-slow-guest: a guest that stops taking output is dropped instead of buffered without end', posix, async (t) => {
  const accepted = []
  const { host, node, audit } = await hosted(t, { command: 'yes', args: ['y'.repeat(400)], limits: { ...LIMITS, maxBacklogBytes: 4 * 1024 * 1024 } })
  host.server.on('connection', (socket) => accepted.push(socket))
  const stuck = await muxGuest(node, host.invites[0].invite)
  await until(() => host.clients().length === 1 && accepted.length === 1, 'the guest')
  const reader = await muxGuest(node, host.invites[0].invite)
  await until(() => host.clients().length === 2, 'the second guest')
  accepted[0].rawStream.write = () => false
  await until(() => host.clients().length === 1, 'the stuck guest to be dropped', 20000)
  assert.match(audit(), /too far behind/)
  const before = reader.seen.bytes
  await pause(500)
  assert.ok(reader.seen.bytes > before)
  assert.equal(host.clients().length, 1)
  assert.equal(audit().split('too far behind').length, 2)
  stuck.socket.destroy()
})

test('atk-slow-peer: a browser guest whose channel only fills up is dropped', async () => {
  const written = []
  const pty = { on(name, listener) { if (name === 'data') written.push(listener) }, once() {}, write() {}, resize() {}, kill() {} }
  const shared = createSharedSession({ command: 'x', ptyFactory: () => pty })
  await shared.start()
  const dc = { bufferedAmount: 0 }
  const client = makeRtcClient('peer', { peers: new Map([['peer', { dc }]]), send: () => true })
  shared.addClient(client, {})
  written[0](Buffer.from('a'))
  assert.equal(shared.clients.size, 1)
  dc.bufferedAmount = LIMITS.maxBacklogBytes + 1
  written[0](Buffer.from('b'))
  assert.equal(shared.clients.size, 0)
  shared.destroy()
})

test('atk-mux: broken, oversized and endless protomux traffic costs only the sender its connection', posix, async (t) => {
  const { host, node } = await hosted(t, { command: 'cat', input: true })
  const input = host.invites[1].invite
  const random = rng(11)
  const attacks = [
    (g) => { for (let i = 0; i < 20; i++) g.socket.write(randomBytes(1 + random(300))) },
    (g) => { for (const lead of [0, 1, 2, 3, 9, 255]) g.socket.write(Buffer.from([0, lead, ...randomBytes(random(40))])) },
    (g) => g.socket.write(Buffer.from([0, 1, 0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x0f, 0])),
    (g) => g.socket.write(Buffer.from([1, 0, 0xfe, 0xff, 0xff, 0xff, 0x7f])),
    (g) => g.send(0, randomBytes(8 * 1024 * 1024)),
    (g) => { for (let i = 0; i < 300; i++) g.send(4, { width: random(2) ? Number.MAX_SAFE_INTEGER : 0, height: random(2) ? 0 : 2 ** 40 }) },
    (g) => { for (let i = 0; i < 3000; i++) g.mux.createChannel({ protocol: 'p' + i }).open() },
    (g) => { for (let i = 0; i < 200; i++) g.mux.createChannel({ protocol: 'hypershell', id: Buffer.from(String(i % 3)), unique: false }).open() },
    (g) => { for (let i = 0; i < 5000; i++) g.send(1 + random(6) === 4 ? 1 : 5, i % 2 ? 'x'.repeat(100) : '') },
    (g) => { g.channel.close(); for (let i = 0; i < 50; i++) g.socket.write(Buffer.from([1, 4, 1, 65])) }
  ]
  for (const [n, attack] of attacks.entries()) {
    const g = await muxGuest(node, input)
    await until(() => host.clients().length >= 1, 'attacker ' + n)
    try { attack(g) } catch {}
    await pause(400)
    g.socket.destroy()
    await until(() => host.clients().length === 0, 'attacker ' + n + ' to be gone')
  }
  const hostileHandshake = await muxGuest(node, input, { command: 'x'.repeat(100000), args: Array(20000).fill('y'), width: Number.MAX_SAFE_INTEGER, height: Number.MAX_SAFE_INTEGER })
  await until(() => host.clients().length === 1, 'a guest with a hostile handshake')
  assert.ok(host.session.width <= LIMITS.maxCols && host.session.height <= LIMITS.maxRows)
  hostileHandshake.socket.destroy()
  const honest = await muxGuest(node, input)
  await until(() => host.clients().length === 1, 'an honest guest')
  honest.type('STILL_HERE\n')
  await until(() => honest.seen.output.includes('STILL_HERE'), 'the app to answer')
  honest.socket.destroy()
})

test('atk-idle-sockets: connections that never join, or leave the channel and linger, give their slots back', posix, async (t) => {
  const { host, node } = await hosted(t, { command: 'cat', input: true, limits: { ...LIMITS, maxClients: 2, openTimeoutMs: 1500 } })
  const view = parseInvite(host.invites[0].invite)
  const { keyPair } = await deriveKeyPair(view.seed)
  const idle = []
  for (let i = 0; i < 4; i++) {
    const socket = node.connect(Buffer.from(view.hostKey, 'hex'), { keyPair })
    socket.on('error', () => {})
    const entry = { closed: false }
    socket.on('close', () => { entry.closed = true })
    await new Promise((resolve) => socket.once('open', resolve))
    idle.push(entry)
  }
  await until(() => idle.every((s) => s.closed), 'idle connections to be closed', 12000)
  const quitters = []
  for (let i = 0; i < 4; i++) {
    const g = await muxGuest(node, host.invites[0].invite)
    await until(() => host.clients().length === 1, 'a guest')
    g.channel.close()
    await until(() => host.clients().length === 0, 'the guest to leave')
    quitters.push(g)
  }
  await until(() => quitters.every((g) => g.seen.closed), 'left connections to be closed', 12000)
  const typist = await muxGuest(node, host.invites[1].invite)
  await until(() => host.clients().length === 1, 'the typist')
  await pause(2500)
  assert.equal(host.clients().length, 1)
})

test('atk-places: view invites cannot take the places kept for those who may type', posix, async (t) => {
  const { host, node } = await hosted(t, { command: 'cat', input: true })
  const [view, input] = host.invites
  const viewers = []
  for (let i = 0; i < 14; i++) viewers.push(await muxGuest(node, view.invite))
  await until(() => host.clients().length === LIMITS.maxViewClients && viewers.filter((g) => g.seen.closed).length === 2, 'twelve viewers and two turned away')
  const typists = []
  for (let i = 0; i < 5; i++) typists.push(await muxGuest(node, input.invite))
  await until(() => host.clients().length === LIMITS.maxClients && typists.filter((g) => g.seen.closed).length === 1, 'four typists and one turned away')
  for (const g of [...viewers, ...typists]) g.socket.destroy()
})

test('atk-view-sockets: view invites cannot take the connections kept for those who may type', posix, async (t) => {
  const { host, node } = await hosted(t, { command: 'cat', input: true, limits: { ...LIMITS, maxClients: 4, maxViewClients: 2, openTimeoutMs: 60000 } })
  const view = parseInvite(host.invites[0].invite)
  const { keyPair } = await deriveKeyPair(view.seed)
  for (let i = 0; i < 8; i++) {
    const socket = node.connect(Buffer.from(view.hostKey, 'hex'), { keyPair })
    socket.on('error', () => {})
    await new Promise((resolve) => {
      socket.once('open', resolve)
      socket.once('close', resolve)
    })
  }
  await pause(500)
  const typist = await muxGuest(node, host.invites[1].invite)
  await until(() => host.clients().length === 1, 'the typist', 10000)
  typist.socket.destroy()
})

async function rtcRaw(t, relays, hostKey, onFrame) {
  const { session, relayPool, auth } = await createRtcTransport({ relays, iceServers: [] })
  restrictPeers(session, (peer) => peer === hostKey)
  const seen = { output: '', roles: [], notices: [] }
  const send = (bytes) => session.send(hostKey, bytes)
  session.addEventListener('data', (e) => {
    const frame = decodeFrame(e.detail.data)
    if (!frame || e.detail.peerPubkey !== hostKey) return
    if (frame.type === FRAME.STDOUT) seen.output = (seen.output + decodeText(frame.payload)).slice(-20000)
    if (frame.type === FRAME.ROLE) seen.roles.push(decodeText(frame.payload))
    if (frame.type === FRAME.NOTICE) seen.notices.push(decodeText(frame.payload))
  })
  session.addEventListener('peer-open', (e) => { if (!e.detail.unreliable) onFrame({ send, session, me: auth.pubkey }) })
  await session.connect(await roomForHost(hostKey), { displayName: 'x' })
  t.after(async () => { await session.disconnect().catch(() => {}); relayPool.disconnect() })
  return { seen, send, session, me: auth.pubkey }
}

function junk(random, avoid = []) {
  let type = random(random(4) ? 12 : 256)
  while (avoid.includes(type)) type = random(256)
  const length = [0, 1, 3, 4, 7, 8, 9, 11, 100, 8192, 8193, 60000][random(12)]
  const body = Buffer.concat([Buffer.from([type]), randomBytes(length)])
  return random(30) ? body : Buffer.alloc(0)
}

test('atk-rtc-frames: random WebRTC frames from strangers, viewers and typists leave a real host standing', posix, async (t) => {
  const relay = new EphemeralRelay({ WebSocketServer, verifyEvent })
  t.after(() => relay.close())
  await until(() => relay.port, 'relay')
  const relays = [relay.url]
  const { host } = await hosted(t, { command: 'cat', input: true, web: true, relays, iceServers: [] })
  const [view, input] = host.invites.map((i) => parseInvite(i.webUrl.split('#')[1]))
  const random = rng(23)
  const prove = (invite) => async (g) => g.send(encodeFrame(FRAME.AUTH, await proveInvite(invite.seed, invite.hostKey, g.me)))

  const stranger = await rtcRaw(t, relays, view.hostKey, (g) => { for (let i = 0; i < 200; i++) g.send(junk(random)) })
  await until(() => stranger.seen.notices.length, 'the stranger to be refused', 40000)
  assert.deepEqual(stranger.seen.roles, [])
  assert.equal(host.clients().length, 0)

  const viewer = await rtcRaw(t, relays, view.hostKey, prove(view))
  await until(() => viewer.seen.roles[0] === 'view', 'the viewer', 40000)
  for (let i = 0; i < 1500; i++) viewer.send(junk(random, [FRAME.STDIN]))
  for (let i = 0; i < 50; i++) viewer.send(encodeFrame(FRAME.STDIN, 'FORCED_BY_VIEWER\n'))
  await pause(1500)

  const typist = await rtcRaw(t, relays, input.hostKey, prove(input))
  await until(() => typist.seen.roles[0] === 'input', 'the typist', 40000)
  const peer = [...host.session.clients].at(-1)
  assert.equal(typeof peer.backlog(), 'number')
  typist.send(encodeFrame(FRAME.STDIN, 'TYPED_OK\n'))
  await until(() => typist.seen.output.includes('TYPED_OK'), 'the app to answer')
  assert.doesNotMatch(typist.seen.output, /FORCED_BY_VIEWER/)
  for (let i = 0; i < 150; i++) typist.send(encodeFrame(FRAME.STDIN, randomBytes(9000)))
  await until(() => typist.seen.notices.length, 'the typist to be kicked for oversized input', 20000)
  const late = await rtcRaw(t, relays, view.hostKey, prove(view))
  await until(() => late.seen.roles[0] === 'view', 'a later guest', 40000)
})

test('atk-rtc-zellous: random frames against a real paired host change no role and reach no terminal', posix, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const starting = hosted(t, { command: 'cat', input: true, pair: page.code, confirmPairing: async () => true, confirmInput: async () => false, zellousTiming: { evaluateMs: 200, probeMs: 1000 }, iceServers: [] })
  const sharer = await page.sharer()
  const { host } = await starting
  sharer.grant(w.guest, 'view')
  await pause(500)
  const viewer = await zellousGuest(w, w.guest, net.urls)
  t.after(() => viewer.close())
  await until(() => viewer.seen.roles[0] === 'view', 'the viewer', 40000)
  const random = rng(31)
  for (let i = 0; i < 2000; i++) {
    const frame = junk(random)
    if (frame.length) viewer.send(frame[0], frame.subarray(1))
  }
  for (let i = 0; i < 500; i++) viewer.send(FRAME.STDIN, 'FORCED_BY_VIEWER\n')
  for (let i = 0; i < 20; i++) viewer.send(FRAME.AUTH, randomBytes(random(500)))
  await pause(2000)
  assert.equal(host.clients().length, 1)
  assert.deepEqual(host.zellous.guests().map((g) => g.scope), ['view'])
  assert.deepEqual([...new Set(viewer.seen.roles)], ['view'])
  assert.doesNotMatch(viewer.seen.output, /FORCED_BY_VIEWER/)
})
