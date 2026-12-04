import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createZellousHost } from '../zellous/host.js'
import { verifyEvent } from 'nostr-tools'
import { decide } from 'wireweave/capabilities'
import { createWorld, fakeRelays, fakeSurface } from '../zellous/fixtures.mjs'

const PEER = 'b'.repeat(64)
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const world = () => createWorld({ cap: 'forward', port: 3000 })

async function setup(grant) {
  const w = world()
  let clock = Date.now()
  const relays = fakeRelays([w.roles(), grant(w)])
  const surface = fakeSurface()
  const host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface, confirm: async () => true, now: () => clock, evaluateMs: 3600000, probeMs: 3600000 })
  await host.start()
  host.answer(PEER, w.answer(w.guestSession(), host.challenge(PEER), PEER))
  await settle()
  return { w, host, surface, relays, advance: (ms) => { clock += ms } }
}

test('fwd-grant: only a live grant for this port and person admits anyone', () => {
  const w = world()
  const ask = (...grants) => decide({ events: [w.roles(), ...grants], delegation: w.delegation, subject: w.guest.pubkey, now: Date.now(), verify: verifyEvent }).scope
  assert.equal(ask(), null)
  assert.equal(ask(w.grant(w.owner, { user: w.other.pubkey }, 'read')), null)
  assert.equal(ask(w.grant(w.owner, { user: w.guest.pubkey }, 'read', { port: 3001 })), null)
  assert.equal(ask(w.grant(w.owner, { user: w.guest.pubkey }, 'read')), 'read')
  assert.equal(ask(w.grant(w.owner, { server: true }, 'full')), null)
  assert.equal(ask(w.grant(w.owner, { role: 'admin' }, 'full')), null)
})

test('fwd-expiry: access ends when the grant expires', async () => {
  const t = await setup((w) => w.grant(w.owner, { user: w.guest.pubkey }, 'read', { exp: w.seconds(30) }))
  assert.equal(t.surface.members.size, 1)
  t.advance(31000)
  t.host.evaluate()
  assert.equal(t.surface.members.size, 0)
  t.host.end('test over')
})

test('fwd-deadline: a grant ends at its deadline without waiting for the next evaluation', async () => {
  const w = world()
  const relays = fakeRelays([w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'read', { exp: w.seconds(2) })])
  const surface = fakeSurface()
  const host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface, evaluateMs: 3600000, probeMs: 3600000 })
  await host.start()
  host.answer(PEER, w.answer(w.guestSession(), host.challenge(PEER), PEER))
  assert.equal(surface.members.size, 1)
  await new Promise((resolve) => setTimeout(resolve, 3200))
  assert.equal(surface.members.size, 0)
  host.end('test over')
})

test('fwd-takedown: any server admin can end a forwarding share', async () => {
  const t = await setup((w) => w.grant(w.owner, { user: w.guest.pubkey }, 'read'))
  t.relays.add(t.w.adminRevoke(t.w.admin, t.w.guest.pubkey))
  await settle()
  assert.equal(t.surface.members.size, 0)
  t.relays.add(t.w.adminRevoke(t.w.admin, '*'))
  await settle()
  assert.equal(t.host.ended(), 'an admin ended the share')
  t.host.end('test over')
})

test('fwd-revoke: the sharer revoking drops the guest as soon as it is seen', async () => {
  const t = await setup((w) => w.grant(w.owner, { user: w.guest.pubkey }, 'full'))
  assert.equal(t.surface.members.get(PEER).scope, 'full')
  t.relays.add(t.w.grant(t.w.owner, { user: t.w.guest.pubkey }, 'full', { revoked: true, at: 5 }))
  await settle()
  assert.equal(t.surface.members.size, 0)
  t.host.end('test over')
})
