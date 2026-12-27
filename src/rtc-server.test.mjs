import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { DataSession } from 'wireweave'
import { wireRtcTransport, makeRtcClient } from './rtc-server.js'
import { FRAME, encodeFrame, decodeFrame, decodeText } from './rtc-protocol.js'
import { createAccess, defaultGrants } from './access.js'
import { proofMessage, proveInvite } from './invite.js'
import { LIMITS } from './limits.js'
import { restrictPeers } from './rtc-peers.js'

const HOST = 'f'.repeat(64)

class MockDataSession extends EventTarget {
  constructor() {
    super()
    this.sent = []
    this.peers = new Map()
    this.dropped = []
  }
  send(peerPubkey, payload) {
    this.sent.push({ peerPubkey, frame: decodeFrame(payload) })
    return true
  }
  _closePeer(peerPubkey) {
    this.dropped.push(peerPubkey)
  }
  emit(type, peerPubkey, data) {
    this.dispatchEvent(new CustomEvent(type, { detail: { peerPubkey, data } }))
  }
}

function setup(limits) {
  const shared = {
    added: [],
    removed: [],
    typed: [],
    resizes: [],
    addClient(client, details) { this.added.push({ client, details }); return true },
    removeClient(c) { this.removed.push(c) },
    input(client, buf) { this.typed.push(Buffer.from(buf).toString()) },
    requestResize(client, w, h) { this.resizes.push({ client, w, h }) }
  }
  const session = new MockDataSession()
  const access = createAccess({ master: 'm'.repeat(40), grants: defaultGrants({ input: true }) })
  const wired = wireRtcTransport(shared, session, { access, hostKey: HOST, limits })
  const prove = (peer, name) => {
    const seed = access.invites().find((i) => i.name === name).seed
    const proof = createHmac('sha256', seed).update(proofMessage(HOST, peer)).digest('hex')
    session.emit('peer-open', peer)
    session.emit('data', peer, encodeFrame(FRAME.AUTH, proof))
  }
  return { shared, session, access, wired, prove }
}

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms))

test('rtc-auth: a peer that only knows the room sees nothing and types nothing', () => {
  const { shared, session } = setup()
  session.emit('peer-open', 'stranger')
  session.emit('data', 'stranger', encodeFrame(FRAME.STDIN, 'rm -rf /\n'))
  session.emit('data', 'stranger', encodeFrame(FRAME.RESIZE, { width: 20, height: 5 }))
  assert.deepEqual([shared.added.length, shared.typed.length, shared.resizes.length], [0, 0, 0])
})

test('rtc-auth: a wrong or replayed proof drops and bans the peer', async () => {
  const { shared, session, access, wired } = setup()
  const seed = access.invites()[1].seed
  const stolen = await proveInvite(seed, HOST, 'victim')
  session.emit('peer-open', 'thief')
  session.emit('data', 'thief', encodeFrame(FRAME.AUTH, stolen))
  session.emit('data', 'thief', encodeFrame(FRAME.STDIN, 'x'))
  assert.equal(shared.added.length, 0)
  assert.equal(wired.banned.has('thief'), true)
  assert.equal(session.sent[0].frame.type, FRAME.NOTICE)
  await settle()
  assert.deepEqual(session.dropped, ['thief'])
})

test('rtc-auth: a silent peer is dropped when the time to prove runs out', async () => {
  const { session } = setup({ ...LIMITS, rtcAuthTimeoutMs: 20 })
  session.emit('peer-open', 'idle')
  await settle()
  assert.deepEqual(session.dropped, ['idle'])
})

test('rtc-slots: a peer that never finishes connecting gives its slot up and cannot take it straight back', async () => {
  const { session, wired, shared, access } = setup({ ...LIMITS, maxRtcPeers: 2, rtcConnectTimeoutMs: 40, rtcTurnWaitMs: 0, rtcCooldownMs: 60000 })
  session._maybeConnect = (peer) => session.peers.set(peer, {})
  session._closePeer = (peer) => {
    session.peers.delete(peer)
    session.emit('peer-closed', peer)
  }
  restrictPeers(session, wired.allows, wired.connecting)
  session._maybeConnect('squatter-1')
  session._maybeConnect('squatter-2')
  session._maybeConnect('guest')
  assert.deepEqual([...session.peers.keys()], ['squatter-1', 'squatter-2'])
  await settle(150)
  assert.equal(session.peers.size, 0)
  session._maybeConnect('squatter-1')
  session._maybeConnect('guest')
  assert.deepEqual([...session.peers.keys()], ['guest'])
  session.emit('peer-open', 'guest')
  session.emit('data', 'guest', encodeFrame(FRAME.AUTH, await proveInvite(access.invites()[0].seed, HOST, 'guest')))
  await settle(150)
  assert.equal(shared.added.length, 1)
  assert.deepEqual([...session.peers.keys()], ['guest'])
})

test('rtc-turn-wait: a peer whose connection is retried keeps its first deadline and is given up only after the time a relay fallback needs', async () => {
  const { session, wired } = setup({ ...LIMITS, rtcConnectTimeoutMs: 100, rtcTurnWaitMs: 500, rtcCooldownMs: 60000 })
  session._maybeConnect = (peer) => session.peers.set(peer, {})
  session._closePeer = (peer) => {
    session.peers.delete(peer)
    session.emit('peer-closed', peer)
  }
  restrictPeers(session, wired.allows, wired.connecting)
  session._maybeConnect('slow')
  await settle(300)
  assert.deepEqual([...session.peers.keys()], ['slow'])
  session._closePeer('slow')
  session._maybeConnect('slow')
  assert.deepEqual([...session.peers.keys()], ['slow'])
  await settle(350)
  assert.equal(session.peers.size, 0)
  session._maybeConnect('slow')
  assert.equal(session.peers.size, 0)
})

test('a browser proof is accepted and carries the role of its invite', async () => {
  const { shared, session, access } = setup()
  for (const invite of access.invites()) {
    session.emit('peer-open', invite.name)
    session.emit('data', invite.name, encodeFrame(FRAME.AUTH, await proveInvite(invite.seed, HOST, invite.name)))
  }
  assert.deepEqual(shared.added.map((a) => a.details.role), ['view', 'input'])
})

test('rtc-auth: a revoked invite is refused', () => {
  const { shared, access, prove } = setup()
  access.revoke('view')
  prove('late', 'view')
  assert.equal(shared.added.length, 0)
})

test('frames from an admitted peer go through the session checks, never straight to the PTY', () => {
  const { shared, session, prove } = setup()
  prove('guest', 'input')
  session.emit('data', 'guest', encodeFrame(FRAME.STDIN, 'ls\n'))
  session.emit('data', 'guest', encodeFrame(FRAME.RESIZE, { width: 100, height: 30 }))
  assert.deepEqual(shared.typed, ['ls\n'])
  assert.deepEqual([shared.resizes[0].w, shared.resizes[0].h], [100, 30])
})

test('peer-close removes the client, and a reconnect must prove again', () => {
  const { shared, session, prove } = setup()
  prove('guest', 'input')
  session.emit('peer-close', 'guest')
  assert.equal(shared.removed.length, 1)
  session.emit('peer-open', 'guest')
  session.emit('data', 'guest', encodeFrame(FRAME.STDIN, 'x'))
  assert.equal(shared.added.length, 1)
  assert.equal(shared.typed.length, 0)
})

test('kick: a disconnected browser peer is dropped and cannot rejoin', async () => {
  const { shared, session, wired, prove } = setup()
  prove('guest', 'input')
  shared.added[0].client.disconnect('kicked')
  prove('guest', 'input')
  session.emit('data', 'guest', encodeFrame(FRAME.STDIN, 'x'))
  assert.equal(shared.added.length, 1)
  assert.equal(shared.typed.length, 0)
  assert.equal(wired.clients.size, 0)
  await settle()
  assert.ok(session.dropped.includes('guest'))
})

test('role and notice reach the browser as their own frames', () => {
  const session = new MockDataSession()
  const client = makeRtcClient('peer-a', session)
  client.channel.messages[5].send('view')
  client.channel.messages[6].send('revoked')
  assert.deepEqual(session.sent.map((s) => [s.frame.type, decodeText(s.frame.payload)]), [[FRAME.ROLE, 'view'], [FRAME.NOTICE, 'revoked']])
})

test('the installed wireweave still has the two methods used to refuse and drop peers', () => {
  assert.equal(typeof DataSession.prototype._maybeConnect, 'function')
  assert.equal(typeof DataSession.prototype._closePeer, 'function')
})

test('pin-presence-order: a data session of the installed wireweave keeps its peer when a goodbye of an earlier run arrives after the new hello', () => {
  const closed = []
  const session = Object.assign(Object.create(DataSession.prototype), {
    auth: { pubkey: 'me' }, participants: new Map(), peers: new Map(), presenceSeen: new Map(), _emit() {},
    links: { mesh: null, learn() {}, forget() {}, pathOf: () => ({ path: 'none' }) },
    _maybeConnect: (peer) => session.peers.set(peer, {}),
    _closePeer: (peer) => { closed.push(peer); session.peers.delete(peer) }
  })
  const now = Math.floor(Date.now() / 1000)
  const says = (action, since, at) => session._onPresence({ pubkey: HOST, created_at: at, content: JSON.stringify({ action, since, ts: Date.now() }) })
  says('join', now - 100, now - 90)
  says('join', now, now)
  says('leave', now - 100, now - 5)
  assert.deepEqual(closed, [])
  says('leave', now, now + 1)
  assert.equal(closed.length, 1)
})
