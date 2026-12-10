import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import * as nostrTools from 'nostr-tools'
import * as xstate from 'xstate'
import { createFSM, createStoreGuest, createTerminalGuest, presenceClaim } from 'wireweave'
import { LIMITS } from '../limits.js'
import { wireRtcTransport } from '../rtc-server.js'
import { runServer } from '../server.js'
import { runStore } from '../store/run.js'
import { storeWorld } from '../store/fixtures.mjs'
import { sign, tagOf } from './events.js'
import { createWorld, crowd, fakeRelays, fakeSurface, person, startRelays } from './fixtures.mjs'
import { createZellousHost } from './host.js'
import { browser, pause, until, zellousGuest } from './live-fixtures.mjs'

const key = (n) => n.toString(16).padStart(64, '0')

async function full(t, { limits = {}, grants = (w) => [w.grant(w.owner, { user: w.guest.pubkey }, 'view')] } = {}) {
  const w = createWorld()
  const relays = fakeRelays([w.roles(), ...grants(w)])
  const host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface: fakeSurface(), evaluateMs: 3600000, probeMs: 3600000 })
  await host.start()
  const session = new EventTarget()
  session.peers = new Map()
  session.send = () => true
  const opened = []
  const gate = { claimed: (peerKey, claim) => (opened.push(peerKey), host.claimed(peerKey, claim)), gone() {} }
  const wired = wireRtcTransport({ addClient: () => true, removeClient() {} }, session, { gate, limits: { ...LIMITS, maxRtcPeers: 1, ...limits } })
  t.after(() => {
    wired.stop()
    host.end('test over')
  })
  const take = (peerKey) => {
    if (!wired.allows(peerKey)) return false
    session.peers.set(peerKey, {})
    return true
  }
  const claimOf = (who, { signalling = person(), ...pass } = {}) => ({ peer: signalling.pubkey, claim: presenceClaim({ nostrTools, secretKey: signalling.secret, host: w.hostKey.pubkey, pass: w.guestSession(who, { key: signalling, ...pass }).event }) })
  const arrive = ({ peer, claim }) => {
    wired.announced(peer, { name: 'guest', claim })
    return take(peer)
  }
  return { w, relays, host, session, wired, opened, take, claimOf, arrive }
}

test('pres-claim: only the claim of somebody who may view gets a place once every open one is taken, and ending their access ends it', async (t) => {
  const { w, relays, take, claimOf, arrive, wired, host } = await full(t)
  assert.equal(take(key(1)), true)
  assert.equal(arrive({ peer: key(2), claim: undefined }), false)
  assert.equal(arrive({ peer: key(3), claim: claimOf(w.guest).claim }), false, 'a claim moved to another key')
  assert.equal(arrive(claimOf(w.guest, { of: 'b'.repeat(64) })), false, 'a pass for another share')
  assert.equal(arrive(claimOf(w.guest, { exp: w.seconds(-1) })), false, 'an expired pass')
  assert.equal(arrive(claimOf(w.guest, { revoked: true })), false, 'a revoked pass')
  const early = claimOf(w.other)
  assert.equal(arrive(early), false, 'a user with no grant')
  relays.add(w.grant(w.owner, { user: w.other.pubkey }, 'view'))
  assert.equal(take(early.peer), true, 'granted since')
  assert.equal(arrive(claimOf(w.guest)), true)
  const removed = claimOf(w.guest)
  wired.announced(removed.peer, { claim: removed.claim })
  relays.add(w.adminRevoke(w.admin, w.guest.pubkey, { at: 5 }))
  assert.equal(take(removed.peer), false, 'access ended after the claim')
  relays.add(w.adminRevoke(w.admin, w.guest.pubkey, { at: 10, revoked: false }))
  host.answer(key(4), w.answer(w.guestSession(w.guest), host.challenge(key(4)), key(4)))
  assert.equal(host.kick(key(4)), true)
  assert.equal(take(removed.peer), false, 'removed at the host')
})

test('pres-claim-held: one signer holds two places at most, all claims eight, none is read while places are open, and openings are budgeted', async (t) => {
  const third = person()
  const everyone = (w) => [w.owner, w.guest, w.other].map((who) => w.grant(w.owner, { user: who.pubkey }, 'view'))
  const some = await full(t, { limits: { maxProvenWaiting: 3 }, grants: everyone })
  const { w, take, arrive, claimOf, opened } = some
  assert.equal(arrive(claimOf(third)), true, 'an open place')
  assert.deepEqual(opened, [], 'nothing is read while a place is open')
  assert.deepEqual([1, 2, 3].map(() => arrive(claimOf(w.guest))), [true, true, false])
  assert.deepEqual([1, 2].map(() => arrive(claimOf(w.other))), [true, false])
  assert.equal(take(key(9)), false)

  const tight = await full(t, { limits: { claimBurst: 3, claimsPerSecond: 0.001 } })
  tight.take(key(1))
  for (let n = 10; n < 15; n += 1) tight.arrive({ peer: key(n), claim: { v: 1, box: 'nothing' } })
  assert.equal(tight.opened.length, 3)
  assert.equal(tight.arrive(tight.claimOf(tight.w.guest)), false, 'the budget is spent')
})

const sharing = async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-claims-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  t.mock.method(console, 'log', () => {})
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const starting = runServer({ command: 'cat', pair: page.code, confirmPairing: async () => true, localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], auditLog: path.join(dir, 'audit.log') })
  const sharer = await page.sharer()
  const host = await starting
  t.after(() => host.stop())
  return { net, w, sharer, host }
}

const signer = (who) => async (template) => sign(who.secret, { kind: template.kind, createdAt: template.created_at, tags: template.tags, content: template.content })

test('priv-relay-pass: while strangers hold every open place of a paired share, the guest of wireweave with access is let in, and no presence says who they are', { timeout: 55000 }, async (t) => {
  const { net, w, sharer } = await sharing(t)
  sharer.grant(w.guest, 'view')
  await pause(500)
  await crowd(t, net, w.host, LIMITS.maxRtcPeers + 8)
  const silent = await zellousGuest(w, w.guest, net.urls)
  t.after(() => silent.close())
  const guest = createTerminalGuest({ delegation: { host: w.host, session: w.session, server: w.server, cap: 'terminal', relays: net.urls, exp: w.seconds(3600) }, nostrTools, xstate, fsm: createFSM(xstate), sign: signer(w.guest), joinMs: 15000 })
  t.after(() => guest.leave())
  await guest.join()
  await until(() => guest.state === 'live', 'the guest with a claim', 10000)
  assert.deepEqual(silent.seen.roles, [], 'a guest without a claim waits')
  const claims = net.relays[0].events.filter((event) => event.content.includes('"claim"'))
  assert.ok(claims.length, 'the relay holds the claim')
  for (const event of claims) assert.ok(!event.content.includes(w.guest.pubkey))
})

test('pres-claim-store: while strangers hold every open place of a store, a member is let in', { timeout: 55000 }, async (t) => {
  const w = await storeWorld(t)
  const pairing = await w.pairing()
  await pause(500)
  const running = runStore({ pair: pairing.code, name: 'Shelf', confirmPairing: () => true, print: () => {}, storeFile: path.join(w.dir, 'store.json'), storeDir: path.join(w.dir, 'kept'), auditLog: path.join(w.dir, 'audit.log'), floor: 0, retryMs: 200, probeMs: 500, grantWaitMs: 10000 })
  running.catch(() => {})
  const toAdmin = () => w.everything().find((event) => event.kind === 30078 && tagOf(event, 'p') === w.admin.pubkey)
  await until(toAdmin, 'the pairing answer')
  const store = toAdmin().pubkey
  await w.publish(w.admin, w.grantTemplate(store))
  const started = await running
  w.closing.push(() => started.stop())
  await crowd(t, w.net, store, LIMITS.maxRtcPeers + 8)
  const guest = createStoreGuest({ store, server: w.server, relays: w.net.urls, exp: Math.floor(Date.now() / 1000) + 3600, nostrTools, xstate, fsm: createFSM(xstate), sign: signer(w.member), joinMs: 12000 })
  w.closing.push(() => guest.leave())
  assert.deepEqual((await guest.join()).deposit, ['general'])
})
