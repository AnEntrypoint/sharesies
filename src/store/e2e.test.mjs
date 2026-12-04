import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import * as nostrTools from 'nostr-tools'
import * as xstate from 'xstate'
import { createFSM, createStoreGuest } from 'wireweave'
import { sign, tagOf } from '../zellous/events.js'
import { until } from '../zellous/live-fixtures.mjs'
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
  const running = runStore({ pair: pairing.code, name: 'Shelf', confirmPairing: () => true, print: () => {}, storeFile: path.join(w.dir, 'store.json'), storeDir: path.join(w.dir, 'kept'), auditLog: path.join(w.dir, 'audit.log'), floor: 0, retryMs: 200, probeMs: 500, grantWaitMs: 10000 })
  running.catch(() => {})
  const toAdmin = () => w.everything().find((e) => e.kind === 30078 && tagOf(e, 'p') === w.admin.pubkey)
  await until(toAdmin, 'the pairing answer')
  const store = toAdmin().pubkey
  await w.publish(w.admin, w.grantTemplate(store))
  const started = await running
  w.closing.push(() => started.stop())
  assert.equal(started.pubkey, store)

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
  assert.equal(other.guest.reason, 'your access ended')
  await assert.rejects(() => other.guest.fetch(wanted), /your access ended/)
  await started.stop()
})
