import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRelaySet, matches } from './relays.js'
import { subscriptionFilters, resolveAccess } from './resolve.js'
import { createWorld, startRelays } from './fixtures.mjs'

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms))

async function crowded(t, junk, options) {
  const net = await startRelays(1)
  t.after(() => net.close())
  const w = createWorld()
  const old = w.adminRevoke(w.owner, w.guest.pubkey, { at: -5000 })
  const noise = Array.from({ length: junk }, (_, i) => w.event(w.owner, 'zellous-noise:' + i, {}, { at: -1000 + Math.floor(i / 3) }))
  net.relays[0].events.push(old, w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view'), ...noise)
  const set = createRelaySet(net.urls, options)
  t.after(() => set.close())
  await settle()
  const answered = await set.probe(subscriptionFilters([w.roles()], w.delegation), 5000)
  return { w, set, answered, old }
}

test('cap-paging: a revocation behind more than 500 newer events is still read', { timeout: 60000 }, async (t) => {
  const { w, set, answered, old } = await crowded(t, 1200)
  assert.equal(answered, 1)
  assert.ok(set.events().some((e) => e.id === old.id))
  assert.equal(resolveAccess({ events: set.events(), delegation: w.delegation, subject: w.guest.pubkey }).reason, 'access was revoked')
})

test('cap-paging-bound: a read that cannot be finished is not a good read', { timeout: 60000 }, async (t) => {
  assert.equal((await crowded(t, 1200, { maxPages: 1 })).answered, 0)
})

test('cap-overflow: when events no longer fit, nothing is evicted and no read is good', { timeout: 60000 }, async (t) => {
  assert.equal((await crowded(t, 150, { maxEvents: 100 })).answered, 0)
})

test('cap-replaceable: only the newest event of one address is held', async (t) => {
  const w = createWorld()
  const set = createRelaySet([])
  set.add(w.grant(w.owner, { user: w.guest.pubkey }, 'view', { at: -10 }))
  set.add(w.grant(w.owner, { user: w.guest.pubkey }, 'view', { revoked: true }))
  set.add(w.grant(w.owner, { user: w.guest.pubkey }, 'view', { at: -20 }))
  assert.equal(set.events().length, 1)
  assert.match(set.events()[0].content, /"revoked":true/)
})

test('cap-guest-filter: a guest is only asked for their own session key event', () => {
  const w = createWorld()
  const filter = subscriptionFilters([], w.delegation, [{ subject: w.guest.pubkey, key: 'c'.repeat(64) }]).at(-1)
  const own = w.event(w.guest, 'zellous-guest:' + w.session + ':' + 'c'.repeat(64), {})
  assert.equal(matches(filter, own), true)
  assert.equal(matches(filter, w.event(w.guest, 'zellous-flood:1', {})), false)
})
