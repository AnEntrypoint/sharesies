import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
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

function scripted(answer = () => true) {
  const sent = []
  const sockets = []
  class Socket extends EventEmitter {
    constructor() {
      super()
      this.readyState = 1
      sockets.push(this)
      setImmediate(() => this.emit('open'))
    }
    send(raw) {
      const message = JSON.parse(raw)
      sent.push(message)
      if (message[0] === 'REQ' && answer(message)) setImmediate(() => this.say(['EOSE', message[1]]))
    }
    say(message) { this.emit('message', Buffer.from(JSON.stringify(message))) }
    close() { this.readyState = 3 }
  }
  const of = (type) => sent.filter((m) => m[0] === type && m[1].startsWith('g'))
  return { Socket, sent, sockets, pages: () => of('REQ').map((m) => m[1]), closes: () => of('CLOSE').map((m) => m[1]) }
}

const threeFilters = [{ kinds: [1] }, { kinds: [2] }, { kinds: [3] }]

test('cap-pager-reuse: reads page over one subscription and send no close between pages', async (t) => {
  const relay = scripted()
  const set = createRelaySet(['ws://relay'], { WebSocketImpl: relay.Socket })
  t.after(() => set.close())
  await settle(20)
  assert.equal(await set.probe(threeFilters), 1)
  assert.equal(await set.probe(threeFilters), 1)
  assert.equal(await set.lookup(threeFilters), 1)
  assert.equal(relay.pages().length, 9)
  assert.equal(new Set(relay.pages()).size, 1)
  assert.deepEqual(relay.closes(), [])
  await Promise.all([set.probe(threeFilters), set.lookup(threeFilters)])
  assert.equal(new Set(relay.pages()).size, 2, 'reads running together page apart')
})

test('cap-pager-retire: a late answer to a page that timed out does not finish the next read', async (t) => {
  let answering = false
  const relay = scripted((message) => answering || !message[1].startsWith('g'))
  const set = createRelaySet(['ws://relay'], { WebSocketImpl: relay.Socket })
  t.after(() => set.close())
  await settle(20)
  assert.equal(await set.probe(threeFilters, 100), 0)
  const [late] = relay.pages()
  assert.deepEqual(relay.closes(), [late])
  const next = set.probe(threeFilters.slice(0, 1), 300)
  await settle(50)
  relay.sockets[0].say(['EOSE', late])
  assert.equal(await next, 0)
  answering = true
  assert.equal(await set.probe(threeFilters, 300), 1)
})

const watchRequests = (relay) => relay.sent.filter((m) => m[0] === 'REQ' && m[1].startsWith('p'))

async function watched(t, { answer, renewMs, clock = { at: 0 } } = {}) {
  const relay = scripted(answer)
  const set = createRelaySet(['ws://relay'], { WebSocketImpl: relay.Socket, renewMs, now: () => clock.at })
  t.after(() => set.close())
  await settle(20)
  return { relay, set, clock, asked: () => watchRequests(relay).map((m) => m[1]), closed: () => relay.sent.filter((m) => m[0] === 'CLOSE' && m[1].startsWith('p')).map((m) => m[1]) }
}

test('idle-push: the subscription stays open across reads and a removal pushed between them arrives at once', { timeout: 30000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const w = createWorld()
  for (const relay of net.relays) relay.events.push(w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'input', { at: -50 }))
  const sent = []
  for (const relay of net.relays) relay.wss.on('connection', (socket) => socket.on('message', (raw) => sent.push(JSON.parse(raw.toString()))))
  const set = createRelaySet(net.urls)
  const sharer = createRelaySet(net.urls)
  t.after(() => { set.close(); sharer.close() })
  await settle()
  const wanted = filters({ events: [w.roles()], delegation: w.delegation, now: Date.now(), verify: verifyEvent })
  for (let n = 0; n < 3; n += 1) assert.equal(await set.probe(wanted, 5000), 3)
  assert.equal(sent.filter((m) => m[0] === 'REQ' && m[1].startsWith('p')).length, 3, 'one subscription a relay for three reads')
  assert.equal(sent.filter((m) => m[0] === 'CLOSE').length, 0)
  const removal = w.grant(w.owner, { user: w.guest.pubkey }, 'view', { revoked: true })
  sharer.publish(removal)
  await until(() => set.events().some((e) => e.id === removal.id), 'the removal to arrive without another read', 3000)
})

test('idle-paged: a removal no relay pushes is still read at the next read', { timeout: 30000 }, async (t) => {
  const net = await startRelays(1)
  t.after(() => net.close())
  const w = createWorld()
  net.relays[0].events.push(w.roles())
  const set = createRelaySet(net.urls)
  t.after(() => set.close())
  await settle()
  const wanted = filters({ events: [w.roles()], delegation: w.delegation, now: Date.now(), verify: verifyEvent })
  assert.equal(await set.probe(wanted, 5000), 1)
  const removal = w.adminRevoke(w.owner, w.guest.pubkey)
  net.relays[0].events.push(removal)
  await settle()
  assert.ok(!set.events().some((e) => e.id === removal.id), 'nothing pushed it')
  assert.equal(await set.probe(wanted, 5000), 1)
  assert.ok(set.events().some((e) => e.id === removal.id))
})

test('idle-closed: a subscription the relay closed is opened again at the next read', async (t) => {
  const { relay, set, asked, closed } = await watched(t)
  await set.probe(threeFilters)
  relay.sockets[0].say(['CLOSED', asked()[0], 'error: shutting down'])
  await set.probe(threeFilters)
  assert.equal(asked().length, 2)
  assert.deepEqual(closed(), [asked()[0]])
})

test('idle-reconnect: a new socket is sent the open subscription', async (t) => {
  const { relay, set, asked } = await watched(t)
  await set.probe(threeFilters)
  relay.sockets[0].emit('open')
  assert.deepEqual(asked(), [asked()[0], asked()[0]])
})

test('idle-renew: the subscription is asked for again after five minutes, in case a relay forgot it', async (t) => {
  const { set, clock, asked } = await watched(t)
  await set.probe(threeFilters)
  clock.at = 299000
  await set.probe(threeFilters)
  assert.equal(asked().length, 1)
  clock.at = 300000
  await set.probe(threeFilters)
  assert.equal(asked().length, 2)
})

test('idle-filters: changed filters replace the open subscription', async (t) => {
  const { relay, set, asked, closed } = await watched(t)
  await set.probe(threeFilters)
  await set.probe(threeFilters.slice(0, 2))
  assert.deepEqual(watchRequests(relay).map((m) => m.length - 2), [3, 2])
  assert.deepEqual(closed(), [asked()[0]])
})

test('idle-unanswered: a subscription that was never answered is asked for again', async (t) => {
  let answering = false
  const { set, asked } = await watched(t, { answer: (message) => answering || !message[1].startsWith('p') })
  assert.equal(await set.probe(threeFilters, 100), 0)
  answering = true
  assert.equal(await set.probe(threeFilters, 300), 1)
  assert.equal(asked().length, 2)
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
