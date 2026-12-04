import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import { challengeAnswerFor, guestPassFor, roomForHost } from 'wireweave/capabilities'
import { sign, tagOf } from '../zellous/events.js'
import { pause, until } from '../zellous/live-fixtures.mjs'
import { createRtcTransport } from '../rtc-node.js'
import { restrictPeers } from '../rtc-peers.js'
import { FRAME, decodeFrame, decodeText, encodeFrame } from '../rtc-protocol.js'
import { encodeMessage, readMessage } from '../forward/messages.js'
import { contentFor, storeWorld } from './fixtures.mjs'
import { runStore } from './run.js'

const signed = (secret, t) => sign(secret, { kind: t.kind, createdAt: t.created_at, tags: t.tags, content: t.content })

async function connect(w, store, who) {
  const { session, relayPool, auth } = await createRtcTransport({ relays: w.net.urls, iceServers: [] })
  restrictPeers(session, (peer) => peer === store)
  const key = generateSecretKey()
  const delegation = { session: store, host: store, server: w.server, exp: Math.floor(Date.now() / 1000) + 3600 }
  const seen = { messages: [], notices: [] }
  session.addEventListener('data', (e) => {
    const frame = decodeFrame(e.detail.data)
    if (!frame || e.detail.peerPubkey !== store) return
    if (frame.type === FRAME.CHALLENGE) {
      const pass = signed(who.secret, guestPassFor({ delegation, key: getPublicKey(key), now: Date.now() }))
      const answer = signed(key, challengeAnswerFor({ challenge: JSON.parse(decodeText(frame.payload)), delegation, peerKey: auth.pubkey, now: Date.now() }))
      session.send(store, encodeFrame(FRAME.AUTH, JSON.stringify({ delegation: pass, answer })))
    }
    if (frame.type === FRAME.NOTICE) seen.notices.push(decodeText(frame.payload))
    if (frame.type === FRAME.FORWARD) seen.messages.push(readMessage(frame.payload))
  })
  await session.connect(await roomForHost(store), { displayName: 'guest' })
  w.closing.push(async () => {
    await session.disconnect().catch(() => {})
    relayPool.disconnect()
  })
  const answer = (id, type) => until(() => seen.messages.find((m) => m.header.id === id && (m.header.t === type || m.header.t === 'refused')), type + ' from the store').then(() => seen.messages.filter((m) => m.header.id === id).at(-1))
  return { seen, answer, send: (header, bytes) => session.send(store, encodeFrame(FRAME.FORWARD, encodeMessage(header, bytes))) }
}

test('store-live: paired, a member deposits and another fetches over WebRTC, and a banned member is dropped within 5 s', { timeout: 55000 }, async (t) => {
  const w = await storeWorld(t)
  const pairing = await w.pairing()
  const lines = []
  const running = runStore({ pair: pairing.code, name: 'Shelf', confirmPairing: () => true, print: (l) => lines.push(l), storeFile: path.join(w.dir, 'store.json'), storeDir: path.join(w.dir, 'kept'), auditLog: path.join(w.dir, 'audit.log'), floor: 0, retryMs: 200, probeMs: 500, grantWaitMs: 10000 })
  running.catch(() => {})
  const answered = await until(() => w.everything().find((e) => e.kind === 30078 && tagOf(e, 'p') === w.admin.pubkey), 'the pairing answer').then(() => w.everything().find((e) => tagOf(e, 'p') === w.admin.pubkey))
  const store = answered.pubkey
  await w.publish(w.admin, w.grantTemplate(store))
  const started = await running
  w.closing.push(() => started.stop())
  assert.equal(started.pubkey, store)

  const content = contentFor('x'.repeat(90000) + 'the end')
  const file = await w.record(w.member, content)
  await started.policy.probe()
  const member = await connect(w, store, w.member)
  const welcome = await member.answer(0, 'welcome')
  assert.deepEqual(welcome.header.deposit, ['general'])
  member.send({ t: 'deposit', id: 1, channel: 'general', file: file.id, sha256: file.sha256, size: file.size })
  const accepted = await member.answer(1, 'accept')
  assert.equal(accepted.header.t, 'accept', accepted.header.reason)
  for (let at = 0; at < content.size; at += 16384) member.send({ t: 'body', id: 1 }, content.bytes.subarray(at, at + 16384))
  member.send({ t: 'end', id: 1 })
  assert.equal((await member.answer(1, 'done')).header.t, 'done')

  const other = await connect(w, store, w.other)
  await other.answer(0, 'welcome')
  other.send({ t: 'fetch', id: 2, channel: 'general', sha256: content.sha256 })
  assert.equal((await other.answer(2, 'end')).header.t, 'end')
  assert.deepEqual(Buffer.concat(other.seen.messages.filter((m) => m.header.id === 2 && m.header.t === 'body').map((m) => m.bytes)), content.bytes)

  await w.publish(w.owner, { tags: [['d', 'zellous-ban:' + w.server + ':' + w.other.pubkey], ['s', w.server]], content: { banned: true } })
  const at = Date.now()
  await until(() => other.seen.notices.includes('your access ended'), 'the banned member to be dropped', 5000)
  t.diagnostic('dropped ' + (Date.now() - at) + ' ms after the relays had the ban')
  const before = other.seen.messages.length
  other.send({ t: 'fetch', id: 3, channel: 'general', sha256: content.sha256 })
  await pause(500)
  assert.equal(other.seen.messages.length, before)
  await started.stop()
})
