import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { WebSocket } from 'ws'
import { createAccess, defaultGrants } from './access.js'
import { guestName, parseInvite, presenceMessage, proofInName, proveInvite, roomForHost } from './invite.js'
import { LIMITS } from './limits.js'
import { createRtcTransport } from './rtc-node.js'
import { connectToHostOnly } from './rtc-peers.js'
import { wireRtcTransport } from './rtc-server.js'
import { runServer } from './server.js'
import { createHostLink } from '../web/src/host-link.js'
import { startRelays } from './zellous/fixtures.mjs'
import { until } from './zellous/live-fixtures.mjs'

const HOST = 'f'.repeat(64)
const key = (n) => n.toString(16).padStart(64, '0')

function lanes(limits) {
  const session = new EventTarget()
  session.peers = new Map()
  session.send = () => true
  const access = createAccess({ master: 'm'.repeat(32), grants: defaultGrants({ input: true }) })
  const shared = { addClient: () => true, removeClient() {} }
  const wired = wireRtcTransport(shared, session, { access, hostKey: HOST, limits })
  const take = (peerKey) => {
    if (!wired.allows(peerKey)) return false
    session.peers.set(peerKey, {})
    return true
  }
  const [view, input] = access.invites()
  const proven = async (peerKey, seed = view.seed) => {
    wired.announced(peerKey, await guestName(seed, HOST, peerKey))
    return take(peerKey)
  }
  return { session, access, wired, take, proven, view, input }
}

test('pres-proof: only a proof of a live invite, for this host and this key, gets a place once every open one is taken', async (t) => {
  const { access, wired, take, proven, view, input } = lanes({ ...LIMITS, maxRtcPeers: 1 })
  t.after(() => wired.stop())
  assert.equal(take(key(1)), true)
  const claim = async (peerKey, name) => {
    wired.announced(peerKey, await name)
    return take(peerKey)
  }
  assert.equal(await claim(key(2), 'guest'), false)
  assert.equal(await claim(key(3), guestName(view.seed, HOST, key(2))), false, 'a proof made for another key')
  assert.equal(await claim(key(4), guestName(view.seed, 'e'.repeat(64), key(4))), false, 'a proof made for another host')
  assert.equal(await claim(key(5), guestName(key(99), HOST, key(5))), false, 'a proof of no invite')
  assert.equal(await claim(key(6), proveInvite(view.seed, HOST, key(6)).then((proof) => 'guest v1.' + proof)), false, 'the proof of the data channel')
  assert.equal(await proven(key(7)), true)
  access.revoke(input.name)
  assert.equal(await proven(key(8), input.seed), false, 'a revoked invite')
  wired.announced(key(9), await guestName(view.seed, HOST, key(9)))
  access.revoke(view.name)
  assert.equal(take(key(9)), false, 'an invite revoked after the announcement')
  assert.equal(proofInName('guest v1.' + 'g'.repeat(64)), null)
  assert.notEqual(presenceMessage(HOST, key(1)), 'sharesies-auth-v1:' + HOST + ':' + key(1))
})

test('pres-held: a few proven guests at most wait at once, and a guest without a proof keeps every open place', async (t) => {
  const { session, wired, take, proven, view } = lanes({ ...LIMITS, maxRtcPeers: 3, maxProvenWaiting: 2 })
  t.after(() => wired.stop())
  assert.deepEqual([take(key(1)), take(key(2)), take(key(3)), take(key(4))], [true, true, true, false])
  assert.deepEqual([await proven(key(5)), await proven(key(6)), await proven(key(7))], [true, true, false])
  wired.admit(key(5), view)
  assert.equal(await proven(key(7)), true, 'one was let in, so another may wait')
  session.peers.clear()
  assert.deepEqual([take(key(8)), take(key(9)), take(key(10)), take(key(11))], [true, true, true, false])
})

async function flooded(t) {
  const testnet = await createTestnet(3)
  const net = await startRelays(1)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-presence-'))
  t.mock.method(console, 'log', () => {})
  const host = await runServer({ command: 'cat', web: true, localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], relays: net.urls, auditLog: path.join(dir, 'audit.log') })
  t.after(async () => {
    await host.stop()
    net.close()
    await testnet.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const invite = parseInvite(host.invites[0].webUrl.split('#')[1])
  let presence = null
  await until(() => (presence = net.relays[0].events.find((event) => event.pubkey === invite.hostKey && event.tags.some((tag) => tag[0] === 'room'))), 'the presence of the host')
  const socket = new WebSocket(net.urls[0])
  await new Promise((resolve) => socket.once('open', resolve))
  t.after(() => socket.terminate())
  const tag = (name) => presence.tags.find((one) => one[0] === name)[1]
  const strangers = Array.from({ length: LIMITS.maxRtcPeers + 8 }, () => generateSecretKey())
  for (const secret of strangers) {
    const content = JSON.stringify({ action: 'join', name: 'guest', room: tag('room'), ts: Date.now(), since: Date.now() })
    socket.send(JSON.stringify(['EVENT', finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', tag('d')], ['action', 'join'], ['room', tag('room')], ['ns', tag('ns')]], content }, secret)]))
  }
  const keys = new Set(strangers.map(getPublicKey))
  await until(() => net.relays[0].events.filter((event) => event.pubkey === invite.hostKey && event.tags.some((one) => one[0] === 'p' && keys.has(one[1]))).length > 0, 'the host to try the strangers', 20000)
  const join = async (named) => {
    const { session, relayPool, auth } = await createRtcTransport({ relays: net.urls, iceServers: [] })
    t.after(async () => {
      await session.disconnect().catch(() => {})
      relayPool.disconnect()
    })
    connectToHostOnly(session, invite.hostKey)
    const roles = []
    createHostLink({ session, invite, guestKey: auth.pubkey, onOutput() {}, onRole: (role) => roles.push(role), onResize() {}, onExit() {}, onNotice() {} })
    await session.connect(await roomForHost(invite.hostKey), { displayName: await named(invite, auth.pubkey) })
    return { roles, guestKey: auth.pubkey, session }
  }
  return { join, invite, held: () => JSON.stringify(net.relays[0].events) }
}

test('priv-relay-claim: while strangers hold every open place of a real share, a guest with a proof is let in and one without waits, and the relay is given nothing that lets a guest in', { timeout: 45000 }, async (t) => {
  const { join, invite, held } = await flooded(t)
  const unproven = await join(() => 'guest')
  const proven = await join((one, guestKey) => guestName(one.seed, one.hostKey, guestKey))
  await until(() => proven.roles.length, 'the proven guest', 10000)
  assert.deepEqual(unproven.roles, [])
  assert.equal(proven.session.getParticipants().length, 2, 'a guest reads the announcements of the host and nobody else')
  assert.ok(held().includes(await guestName(invite.seed, invite.hostKey, proven.guestKey)), 'the relay holds the claim')
  for (const secret of [invite.seed, await proveInvite(invite.seed, invite.hostKey, proven.guestKey)]) assert.ok(!held().includes(secret), 'a relay holds the invite or what the data channel asks for')
})
