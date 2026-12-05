import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import * as nostrTools from 'nostr-tools'
import * as xstate from 'xstate'
import { createFSM, createStoreGuest } from 'wireweave'
import { sign, tagOf } from '../zellous/events.js'
import { signalling, connections } from '../zellous/fixtures.mjs'
import { pause, until } from '../zellous/live-fixtures.mjs'
import { contentFor, storeWorld } from './fixtures.mjs'
import { runStore } from './run.js'

async function join(w, store, who) {
  const guest = createStoreGuest({
    store, server: w.server, relays: w.net.urls, exp: Math.floor(Date.now() / 1000) + 3600, nostrTools, xstate, fsm: createFSM(xstate),
    sign: async (t) => sign(who.secret, { kind: t.kind, createdAt: t.created_at, tags: t.tags, content: t.content }),
    joinMs: 15000
  })
  w.closing.push(() => guest.leave())
  return { guest, welcome: await guest.join() }
}

test('store-live: the guest of wireweave deposits at a paired store and another fetches, and a banned member is cut off within 5 s', { timeout: 55000 }, async (t) => {
  const w = await storeWorld(t)
  const pairing = await w.pairing()
  await pause(500)
  const before = connections(w.net)
  const running = runStore({ pair: pairing.code, name: 'Shelf', confirmPairing: () => true, print: () => {}, storeFile: path.join(w.dir, 'store.json'), storeDir: path.join(w.dir, 'kept'), auditLog: path.join(w.dir, 'audit.log'), floor: 0, retryMs: 200, probeMs: 500, grantWaitMs: 10000 })
  running.catch(() => {})
  const toAdmin = () => w.everything().find((e) => e.kind === 30078 && tagOf(e, 'p') === w.admin.pubkey)
  await until(toAdmin, 'the pairing answer')
  const store = toAdmin().pubkey
  await w.publish(w.admin, w.grantTemplate(store))
  const started = await running
  w.closing.push(() => started.stop())
  assert.equal(started.pubkey, store)
  await pause(1500)
  assert.deepEqual(connections(w.net), before.map((n) => n + 1), 'one connection to each relay for grants and signals')

  const content = contentFor('x'.repeat(90000) + 'the end')
  const file = await w.record(w.member, content, { stores: [store], urls: [] })
  await started.policy.probe()
  const member = await join(w, store, w.member)
  assert.deepEqual(member.welcome.deposit, ['general'])
  assert.deepEqual(await member.guest.deposit({ channel: 'general', file: file.id, sha256: content.sha256, bytes: new Uint8Array(content.bytes) }), { held: false })

  const other = await join(w, store, w.other)
  const wanted = { channel: 'general', sha256: content.sha256, size: content.size }
  assert.deepEqual(Buffer.from(await other.guest.fetch(wanted)), content.bytes)

  await w.publish(w.owner, { tags: [['d', 'zellous-ban:' + w.server + ':' + w.other.pubkey], ['s', w.server]], content: { banned: true } })
  const at = Date.now()
  await until(() => other.guest.state === 'ended', 'the banned member to be dropped', 5000)
  t.diagnostic('dropped ' + (Date.now() - at) + ' ms after the relays had the ban')
  assert.equal(other.guest.reason, 'your access ended: ask whoever runs it if that was not meant')
  await assert.rejects(() => other.guest.fetch(wanted), /your access ended/)
  await started.stop()
  const signals = signalling(w.net)
  assert.ok(signals.senders >= 3, 'signals of the store and of both members')
  assert.equal(signals.clear, 0, 'a relay holds a connection signal in clear')
})

test('store-restart: a store stopped and started again is reached at once, also past a relay that still holds what it said before', { timeout: 55000 }, async (t) => {
  const w = await storeWorld(t)
  const pairing = await w.pairing()
  const options = { print: () => {}, storeFile: path.join(w.dir, 'store.json'), auditLog: path.join(w.dir, 'audit.log'), floor: 0, probeMs: 500, grantWaitMs: 10000 }
  const running = runStore({ ...options, pair: pairing.code, name: 'Shelf', confirmPairing: () => true, storeDir: path.join(w.dir, 'kept'), retryMs: 200 })
  running.catch(() => {})
  const toAdmin = () => w.everything().find((e) => e.kind === 30078 && tagOf(e, 'p') === w.admin.pubkey)
  await until(toAdmin, 'the pairing answer')
  const store = toAdmin().pubkey
  await w.publish(w.admin, w.grantTemplate(store))
  const first = await running
  w.closing.push(() => first.stop())
  const before = await join(w, store, w.member)
  await before.guest.leave()
  const connected = await join(w, store, w.other)
  await first.stop()
  await until(() => connected.guest.state === 'ended', 'the connected guest to see the store go', 10000)
  const announced = w.everything().filter((e) => e.pubkey === store && tagOf(e, 'd')?.startsWith('wireweave-data:')).map((e) => tagOf(e, 'action'))
  assert.ok(announced.includes('join'), 'the store announced itself')
  assert.ok(!announced.includes('leave'), 'a goodbye left on a relay ends a later guest of the restarted store')

  const second = await runStore(options)
  w.closing.push(() => second.stop())
  for (const who of [w.member, w.other]) {
    const after = await join(w, store, who)
    assert.equal(after.guest.state, 'live')
    await after.guest.leave()
  }
})
