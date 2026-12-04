import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRelaySet } from './relays.js'
import { verifyEvent } from 'nostr-tools'
import { decide, filters } from 'wireweave/capabilities'
import { createWorld, person, startRelays } from './fixtures.mjs'
import { describeSubject } from './prompts.js'
import { until } from './live-fixtures.mjs'

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms))

async function crowded(t, junk, options) {
  const net = await startRelays(1)
  t.after(() => net.close())
  const w = createWorld()
  const old = w.adminRevoke(w.owner, w.guest.pubkey, { at: -5000 })
  const noise = Array.from({ length: junk }, (_, i) => w.event(w.owner, 'zellous-noise:' + i, {}, { at: -1000 + Math.floor(i / 3) }))
  net.relays[0].events.push(old, w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view'), ...noise)
  if (options?.cap) {
    const query = net.relays[0]._query.bind(net.relays[0])
    net.relays[0]._query = (filters) => filters.flatMap((f) => query([{ ...f, until: options.deaf ? undefined : f.until, limit: Math.min(f.limit ?? options.cap, options.cap) }]))
  }
  const set = createRelaySet(net.urls, options)
  t.after(() => set.close())
  await settle()
  const answered = await set.probe(filters({ events: [w.roles()], delegation: w.delegation, now: Date.now(), verify: verifyEvent }), 5000)
  return { w, set, answered, old }
}

test('cap-live-lookup: looking up a name for a prompt leaves the grants subscription listening', { timeout: 30000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const w = createWorld()
  for (const relay of net.relays) relay.events.push(w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'input', { at: -50 }))
  const set = createRelaySet(net.urls)
  const sharer = createRelaySet(net.urls)
  t.after(() => { set.close(); sharer.close() })
  await settle()
  await set.probe(filters({ events: [w.roles()], delegation: w.delegation, now: Date.now(), verify: verifyEvent }), 5000)
  await describeSubject(set, w.delegation, w.guest.pubkey)
  const removal = w.grant(w.owner, { user: w.guest.pubkey }, 'view', { revoked: true })
  sharer.publish(removal)
  await until(() => set.events().some((e) => e.id === removal.id), 'the removal to arrive without another read', 3000)
})

test('cap-paging: a revocation behind more than 500 newer events is still read', { timeout: 60000 }, async (t) => {
  const { w, set, answered, old } = await crowded(t, 1200)
  assert.equal(answered, 1)
  assert.ok(set.events().some((e) => e.id === old.id))
  assert.equal(decide({ events: set.events(), delegation: w.delegation, subject: w.guest.pubkey, now: Date.now(), verify: verifyEvent }).reason, 'access was revoked')
})

test('cap-short-pages: a relay that silently returns 20 events a request is still read to the end', { timeout: 60000 }, async (t) => {
  const { set, answered, old } = await crowded(t, 130, { cap: 20 })
  assert.equal(answered, 1)
  assert.ok(set.events().some((e) => e.id === old.id))
})

test('cap-ignored-until: a relay that ignores until never gives a good read', { timeout: 60000 }, async (t) => {
  assert.equal((await crowded(t, 130, { cap: 20, deaf: true })).answered, 0)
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
  const filter = filters({ events: [], delegation: w.delegation, guests: [{ subject: w.guest.pubkey, key: 'c'.repeat(64) }], now: Date.now(), verify: verifyEvent }).at(-1)
  assert.deepEqual(filter['#d'], ['zellous-guest:' + w.session + ':' + 'c'.repeat(64)])
})

test('cap-thread-read: the host reads what hangs a thread under its channel and obeys what that channel denies', { timeout: 60000 }, async (t) => {
  const net = await startRelays(1)
  t.after(() => net.close())
  const w = createWorld()
  const author = person()
  const channel = 'th-' + author.pubkey.slice(0, 16) + '-abc123'
  const delegation = { ...w.delegation, channel }
  net.relays[0].events.push(
    w.roles(),
    w.grant(w.owner, { user: w.guest.pubkey }, 'view'),
    w.event(author, 'zellous-thread:' + w.server + ':' + channel, { id: channel, parentChannelId: 'quiet', name: 't' }),
    w.event(w.owner, 'zellous-override:' + w.server + ':quiet:everyone', { allow: [], deny: ['cap-view:terminal'] })
  )
  const set = createRelaySet(net.urls)
  t.after(() => set.close())
  await settle()
  const at = () => ({ events: set.events(), delegation, now: Date.now(), verify: verifyEvent })
  await set.probe(filters(at()), 5000)
  assert.equal(await set.probe(filters(at()), 5000), 1)
  const verdict = decide({ ...at(), subject: w.guest.pubkey })
  assert.equal(verdict.reason, 'missing-permission')
})
