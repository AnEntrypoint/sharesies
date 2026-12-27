import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CARRY_LIMITS, carryCipher, carryControl, throwaway } from './carry.js'
import { createCarryGuest } from '../web/src/carry-guest.js'
import { carryShare, until } from './carry-fixtures.mjs'
import { proveInvite } from './invite.js'

const bytes = (text) => new TextEncoder().encode(text)

async function ends() {
  const [host, guest] = await Promise.all([throwaway(), throwaway()])
  const both = { room: 'room', hostKey: 'a'.repeat(64), guestKey: 'b'.repeat(64) }
  return {
    host: await carryCipher({ ...both, mine: host, theirs: guest.key, side: 'host' }),
    guest: await carryCipher({ ...both, mine: guest, theirs: host.key, side: 'guest' }),
    between: await carryCipher({ ...both, mine: await throwaway(), theirs: guest.key, side: 'host' })
  }
}

test('carry-seal: a frame that was changed, repeated, left out, turned round or made by the carrier does not open', async () => {
  const text = async (cipher, box) => { const plain = await cipher.open(box); return plain && new TextDecoder().decode(plain) }
  const first = await ends()
  const one = await first.host.seal(bytes('one'))
  assert.ok(!Buffer.from(one).includes('one'))
  const changed = one.slice()
  changed[0] ^= 1
  assert.equal(await text(first.guest, changed), null)
  assert.equal(await text(first.guest, one), 'one')
  assert.equal(await text(first.guest, one), null)
  await first.host.seal(bytes('two'))
  assert.equal(await text(first.guest, await first.host.seal(bytes('three'))), null)
  const second = await ends()
  assert.equal(await text(second.guest, await second.between.seal(bytes('mine'))), null)
  assert.equal(await text(second.host, await second.host.seal(bytes('back'))), null)
})

test('priv-carry: a guest with no direct path watches and types through another guest, which reads none of it', async (t) => {
  const share = await carryShare(t)
  const carrier = await share.join({ invite: 'view' })
  await until(() => carrier.role === 'view', 'the carrier is admitted')
  const guest = await share.join({ blocked: true })
  await until(() => guest.role === 'input', 'the blocked guest is admitted')
  assert.equal(guest.through, carrier.key)
  share.app.print('secret-on-screen')
  await until(() => guest.screen.includes('secret-on-screen'), 'the blocked guest sees the screen')
  guest.link.type('typed-through')
  await until(() => share.app.typed.includes('typed-through'), 'what the blocked guest types arrives')
  const member = share.members().find((m) => m.remote === guest.key.slice(0, 12))
  assert.equal(member.transport, 'webrtc, passed on by ' + carrier.key.slice(0, 12))
  const forwarded = Buffer.concat(carrier.seen.filter((frame) => frame[0] === 11))
  assert.ok(forwarded.length > 0)
  assert.ok(!forwarded.includes('typed-through'))
  const seed = share.access.invites().find((i) => i.name === 'input').seed
  assert.ok(!Buffer.concat(carrier.seen).includes(await proveInvite(seed, share.rtc.hostKey, guest.key)))

  share.shared.kick(member.client, 'removed')
  await until(() => guest.notice === 'removed' || guest.notice?.includes('removed'), 'the removed guest is told')
  const screen = guest.screen
  share.app.print('after-removal')
  await until(() => carrier.screen.includes('after-removal'), 'the carrier goes on seeing the screen')
  assert.equal(guest.screen, screen)
})

test('carry-pace: output above the rate a carried guest gets is held and sent in order; a backlog past the queue limit drops the guest', async (t) => {
  const share = await carryShare(t)
  const carrier = await share.join({ invite: 'view', carryLimits: { ...CARRY_LIMITS, bytesPerSecond: 100000, burstBytes: 32000, queueBytes: 400000 } })
  await until(() => carrier.role === 'view', 'the carrier is admitted')
  const guest = await share.join({ blocked: true })
  await until(() => guest.through === carrier.key, 'the blocked guest is passed on')
  await until(() => carrier.session.peers.get(guest.key)?.dc?.readyState === 'open', 'the carrier reaches the blocked guest')
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const piece = 'p'.repeat(28000)
  const before = guest.screen.length
  for (let i = 0; i < 24; i += 1) {
    share.app.print(piece)
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  await until(() => guest.screen.length - before >= piece.length * 24 || guest.lost > 0, 'the paced output arrives in full', 30000).catch((err) => {
    throw new Error(err.message + ' ' + JSON.stringify({ bytes: guest.screen.length - before, lost: guest.lost, role: guest.role, through: guest.through === carrier.key, guestFrames: guest.seen.length, carrierFrames: carrier.seen.length, carryFrames: carrier.seen.filter((frame) => frame[0] === 11).length }))
  })
  assert.equal(guest.lost, 0, 'lost after ' + (guest.screen.length - before) + ' bytes')
  assert.equal(guest.screen.length - before, piece.length * 24)
  assert.equal(guest.through, carrier.key)
  for (let i = 0; i < 8; i += 1) share.app.print('q'.repeat(60000))
  await until(() => guest.lost > 0, 'a backlog past the queue limit drops the guest', 10000)
})

test('carry-lost: when the guest that passes the connection leaves, the carried guest is told and is no longer in', async (t) => {
  const share = await carryShare(t)
  const carrier = await share.join({ invite: 'view' })
  await until(() => carrier.role === 'view', 'the carrier is admitted')
  const guest = await share.join({ blocked: true })
  await until(() => guest.role === 'input', 'the blocked guest is admitted')
  await carrier.leave()
  await until(() => guest.lost === 1, 'the carried guest learns it lost the connection', 40000)
  await until(() => share.members().length === 0, 'the share forgets both', 40000)
})

test('carry-exit: when the shared program ends and the share closes at once, the carried guest still learns how it ended', async (t) => {
  const share = await carryShare(t)
  const carrier = await share.join({ invite: 'view' })
  await until(() => carrier.role === 'view', 'the carrier is admitted')
  const guest = await share.join({ blocked: true })
  await until(() => guest.role === 'input', 'the blocked guest is admitted')
  for (let line = 0; line < 300; line += 1) share.app.print('x'.repeat(1000) + '\r\n')
  share.app.print('last-words')
  share.app.exit(7)
  await share.rtc.close()
  await until(() => guest.exit === 7, 'the carried guest learns the exit code', 5000).catch((err) => {
    throw new Error(err.message + ' ' + JSON.stringify({ exit: guest.exit, lost: guest.lost, notice: guest.notice, bytes: guest.screen.length, through: guest.through === carrier.key, carrierFrames: carrier.seen.filter((frame) => frame[0] === 11).length }))
  })
  assert.ok(guest.screen.includes('last-words'))
})

test('carry-linger: the guest that passes another on keeps the connection of the one it passes on for a moment after the share goes, so frames still on their way arrive', async () => {
  const hostKey = 'a'.repeat(64)
  const guestKey = 'b'.repeat(64)
  const session = Object.assign(new EventTarget(), {
    auth: { pubkey: 'c'.repeat(64) },
    peers: new Map([[hostKey, { dc: { bufferedAmount: 0 } }]]),
    sealers: new Set(),
    closed: [],
    sent: [],
    send(to, frame) { this.sent.push([to, frame]); return true },
    _maybeConnect() {},
    _cancelReconnect() {},
    _publishSignal() {},
    _applySignal() {},
    _closePeer(key) { this.closed.push(key) }
  })
  createCarryGuest({ session, hostKey, admitted: new Set() })
  const tell = (type, detail) => session.dispatchEvent(new CustomEvent(type, { detail: { unreliable: false, ...detail } }))
  tell('data', { peerPubkey: hostKey, data: carryControl({ op: 'reach', guest: guestKey }) })
  session.peers.delete(hostKey)
  tell('peer-closed', { peerPubkey: hostKey })
  assert.deepEqual(session.closed, [])
  await new Promise((resolve) => setTimeout(resolve, 1500))
  assert.deepEqual(session.closed, [guestKey])
})

test('carry-alone: with nobody else there, or nobody willing, the guest is told this pair cannot connect', async (t) => {
  const share = await carryShare(t)
  const unwilling = await share.join({ invite: 'view', enabled: false })
  await until(() => unwilling.role === 'view', 'the unwilling guest is admitted')
  const guest = await share.join({ blocked: true })
  await until(() => guest.none, 'the blocked guest is told')
  assert.equal(guest.none, 'alone')
  assert.equal(guest.role, null)
})

test('carry-turn-wait: a guest nobody can pass on is not given up before the time a relay fallback needs', async (t) => {
  const share = await carryShare(t, { limits: { rtcConnectTimeoutMs: 500, rtcTurnWaitMs: 5000 } })
  const guest = await share.join({ blocked: true })
  await new Promise((resolve) => setTimeout(resolve, 3000))
  assert.equal(guest.none, null)
  await until(() => guest.none, 'the blocked guest is told in the end')
  assert.equal(guest.none, 'alone')
})

test('carry-off: a share started without carrying passes nobody on', async (t) => {
  const share = await carryShare(t, { carry: false })
  const carrier = await share.join({ invite: 'view' })
  await until(() => carrier.role === 'view', 'the carrier is admitted')
  const guest = await share.join({ blocked: true })
  await new Promise((resolve) => setTimeout(resolve, 10000))
  assert.equal(guest.role, null)
  assert.equal(guest.through, null)
})

test('carry-invited: a guest whose name proves no invite is not passed on, so nobody learns an address for it', async (t) => {
  const share = await carryShare(t)
  const carrier = await share.join({ invite: 'view' })
  await until(() => carrier.role === 'view', 'the carrier is admitted')
  const stranger = await share.join({ blocked: true, invited: false })
  await new Promise((resolve) => setTimeout(resolve, 5000))
  assert.equal(stranger.through, null)
  assert.equal(carrier.passing.carrying, 0)
})
