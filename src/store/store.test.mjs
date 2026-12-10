import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { generateSecretKey, getPublicKey, nip19, verifyEvent } from 'nostr-tools'
import { policy, storePairing } from 'wireweave'
import { health } from 'wireweave/capabilities'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { until, pause } from '../pairing/live-fixtures.mjs'
import { encodeMessage } from '../forward/messages.js'
import { sign } from '../pairing/events.js'
import { contentFor, storeWorld } from './fixtures.mjs'
import { openDisk } from './disk.js'
import { pairStore, storeSummary } from './pair.js'
import { confirmStore } from './run.js'
import { storeDir } from './settings.js'
import { readStoreGrant } from './grant.js'

const entry = fileURLToPath(new URL('../../sharesies.mjs', import.meta.url))
const slow = { timeout: 60000 }
const scratch = (w, name) => path.join(w.dir, name)

async function shared(w, options = {}) {
  const s = await w.open(options)
  const file = await w.record(w.member, contentFor('the minutes of the meeting ' + Math.random()))
  await w.seen(s, file.event)
  return { s, file }
}

const override = (w, channel, role, content) => w.publish(w.owner, { tags: [['d', 'zellous-override:' + w.server + ':' + channel + ':' + role], ['s', w.server]], content })
const restrict = async (w, channel) => {
  await override(w, channel, policy.EVERYONE, { allow: [], deny: ['view'] })
  await override(w, channel, 'admin', { allow: ['view'], deny: [] })
}
const ban = (w, who) => w.publish(w.owner, { tags: [['d', 'zellous-ban:' + w.server + ':' + who.pubkey], ['s', w.server]], content: { banned: true } })

test('store-pass: a stranger, a pass for another store and an answer from another connection get nothing', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open({ grant: { deposit: { users: [w.member.pubkey] } } })
  assert.equal(s.guest(w.member).result.ok, true)
  assert.equal(s.guest(w.member, { session: getPublicKey(generateSecretKey()) }).result.ok, false)
  assert.equal(s.guest(w.member, { answerPeer: getPublicKey(generateSecretKey()) }).result.ok, false)
  await ban(w, w.stranger)
  await s.settle()
  const outsider = s.guest(w.stranger)
  assert.equal(outsider.result.ok, false)
  const file = await w.record(w.member, contentFor('x'))
  await outsider.fetch(file)
  assert.equal(s.said.filter((m) => m.peerKey === outsider.peerKey).length, 0)
})

test('store-deposit-named: only the people the grant names may add files', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open({ grant: { deposit: { users: [w.member.pubkey] } } })
  const theirs = await w.record(w.other, contentFor('not named'))
  await w.seen(s, theirs.event)
  assert.deepEqual((await s.guest(w.other).deposit(theirs)).reason, 'you may not add files to this store')
})

test('store-fetch: a deposited file comes back byte for byte to a member who can view the channel', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  assert.deepEqual(await s.guest(w.member).deposit(file), { t: 'done', id: 1, held: false })
  const got = await s.guest(w.other).fetch(file)
  assert.equal(got.t, 'end')
  assert.deepEqual(got.bytes, file.bytes)
})

test('store-view: bytes of a channel a person cannot view answer like bytes that do not exist, also under a record of their own', slow, async (t) => {
  const w = await storeWorld(t)
  await restrict(w, 'staff')
  const s = await w.open({ grant: { channels: ['general', 'staff'] } })
  const secret = await w.record(w.admin, contentFor('the staff list'), { channel: 'staff' })
  await w.seen(s, secret.event)
  assert.equal((await s.guest(w.admin).deposit(secret)).t, 'done')
  const outsider = s.guest(w.member)
  const hidden = await outsider.fetch(secret)
  const unknown = await outsider.fetch({ channel: 'staff', sha256: contentFor('never held').sha256 })
  assert.equal(hidden.t, 'refused')
  assert.equal(hidden.reason, unknown.reason)
  const copy = await w.record(w.member, { bytes: secret.bytes, sha256: secret.sha256, size: secret.size })
  await w.seen(s, copy.event)
  assert.equal((await outsider.fetch(copy)).reason, unknown.reason)
  assert.equal((await outsider.fetch(secret, { channel: 'general' })).reason, unknown.reason)
})

test('store-view-brought: a second person who sends the same bytes opens them in their channel, once', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w, { grant: { channels: ['general', 'talk'] } })
  await s.guest(w.member).deposit(file)
  const again = await w.record(w.other, file, { channel: 'talk' })
  await w.seen(s, again.event)
  const reader = s.guest(w.admin)
  assert.equal((await reader.fetch(again)).t, 'refused')
  assert.equal((await s.guest(w.other).deposit(again)).t, 'done')
  assert.equal((await reader.fetch(again)).t, 'end')
  assert.equal(s.disk.used(), file.size)
})

test('store-author: a record someone else published is not a reason to take bytes', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  assert.equal((await s.guest(w.other).deposit(file)).reason, 'post the file in the channel first')
  assert.equal(Object.keys(s.disk.index().files).length, 0)
})

test('store-private: a private channel is never served, whatever the grant lists', slow, async (t) => {
  const w = await storeWorld(t)
  const hidden = 'a'.repeat(32)
  const s = await w.open({ grant: { channels: ['general', hidden] } })
  assert.deepEqual(s.rules.grant().channels, ['general'])
})

test('store-private-host: the store drops a private channel from a grant even if the shared rules let one through', () => {
  const hidden = 'a'.repeat(32)
  const state = { stores: new Map([['store', { removed: false, grants: [{ by: 'admin', exp: 2000, channels: ['general', hidden] }] }]]) }
  assert.deepEqual(readStoreGrant({ store: 'store', admin: 'admin', state, now: 1000000 }).grant.channels, ['general'])
})

test('store-hash: bytes that are not those of the record are not kept', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const other = Buffer.from(file.bytes)
  other[0] ^= 1
  assert.equal((await s.guest(w.member).deposit(file, other)).reason, 'the bytes are not those of the record')
  assert.equal(s.disk.used(), 0)
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'blobs')), [])
})

test('store-size: an upload is cut off at the size it declared', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  const id = guest.next()
  await guest.send({ t: 'deposit', id, channel: file.channel, file: file.id, sha256: file.sha256, size: file.size })
  await guest.send({ t: 'body', id }, file.bytes)
  await guest.send({ t: 'body', id }, Buffer.from('more'))
  assert.equal(guest.mine(id).at(-1).header.reason, 'more bytes than the record says')
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'partial')), [])
  assert.equal((await guest.deposit(file, file.bytes, { size: file.size + 1 })).reason, 'post the file in the channel first')
})

for (const [id, grant, reason] of [
  ['store-budget-file', { perFile: 10 }, 'the file is larger than this store takes'],
  ['store-budget-total', { total: 70 }, 'the store is full'],
  ['store-budget-person', { perPerson: 70 }, 'your room in this store is used up']
]) {
  test(id + ': a full budget refuses and nothing is evicted', slow, async (t) => {
    const w = await storeWorld(t)
    const s = await w.open({ grant })
    const first = await w.record(w.member, contentFor('1'.repeat(id === 'store-budget-file' ? 10 : 60)))
    const second = await w.record(w.member, contentFor('2'.repeat(60)))
    await w.seen(s, first.event)
    await w.seen(s, second.event)
    const guest = s.guest(w.member)
    assert.equal((await guest.deposit(first)).t, 'done')
    assert.equal((await guest.deposit(second)).reason, reason)
    assert.equal((await guest.fetch(first)).t, 'end')
  })
}

test('store-reserve: room is taken before the first byte, so two uploads cannot share it', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open({ grant: { total: 100 } })
  const a = await w.record(w.member, contentFor('a'.repeat(60)))
  const b = await w.record(w.other, contentFor('b'.repeat(60)))
  await w.seen(s, a.event)
  await w.seen(s, b.event)
  const first = s.guest(w.member)
  await first.send({ t: 'deposit', id: 1, channel: a.channel, file: a.id, sha256: a.sha256, size: a.size })
  assert.equal(first.mine(1).at(-1).header.t, 'accept')
  assert.equal((await s.guest(w.other).deposit(b)).reason, 'the store is full')
})

test('store-reserve-one: one upload at a time for a person', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const second = await w.record(w.member, contentFor('second'))
  await w.seen(s, second.event)
  const one = s.guest(w.member)
  await one.send({ t: 'deposit', id: one.next(), channel: file.channel, file: file.id, sha256: file.sha256, size: file.size })
  assert.equal((await s.guest(w.member).deposit(second)).reason, 'another upload is running; try again')
})

test('store-partial: an unfinished upload is deleted when its sender goes, when it stalls and when the store starts', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w, { limits: { requestsPerMinute: 30, bytesPerPersonPerMinute: 1e6, bytesPerMinute: 1e6, maxBuffered: 1e6, idleUploadMs: 300 } })
  const partial = path.join(s.dir, 'partial')
  const start = async () => {
    const guest = s.guest(w.member)
    await guest.send({ t: 'deposit', id: 1, channel: file.channel, file: file.id, sha256: file.sha256, size: file.size })
    assert.equal(fs.readdirSync(partial).length, 1)
    return guest
  }
  s.host.gone((await start()).peerKey)
  assert.equal(fs.readdirSync(partial).length, 0)
  const stalled = await start()
  await until(() => fs.readdirSync(partial).length === 0, 'the stalled upload to be deleted', 3000)
  assert.equal(stalled.mine(1).at(-1).header.reason, 'the upload stopped arriving')
  fs.writeFileSync(path.join(partial, 'left-over'), 'x')
  openDisk(s.dir)
  assert.equal(fs.readdirSync(partial).length, 1)
  openDisk(s.dir, { running: true })
  assert.equal(fs.readdirSync(partial).length, 0)
})

test('store-floor: nothing is taken that would leave the disk under its floor of free space', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w, { floor: 1000, free: () => 1010 })
  assert.equal((await s.guest(w.member).deposit(file)).reason, 'the computer running the store is short of space')
})

test('store-path: only a hash ever becomes a file name', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  await guest.send({ t: 'fetch', id: 1, channel: 'general', sha256: '../../index.json' })
  await guest.send({ t: 'deposit', id: 2, channel: 'general', file: '../x', sha256: file.sha256, size: file.size })
  assert.equal(s.said.filter((m) => m.peerKey === guest.peerKey).length, 0)
  assert.throws(() => s.disk.remove('../index.json'), /not a file hash/)
  assert.equal(s.disk.open('constructor'), null)
  await guest.deposit(file)
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'blobs')), [file.sha256])
})

test('store-path-own: a directory that holds other things, or is a link, is not taken', slow, async (t) => {
  const w = await storeWorld(t)
  const full = scratch(w, 'full')
  fs.mkdirSync(full)
  fs.writeFileSync(path.join(full, 'mine.txt'), 'mine')
  assert.throws(() => openDisk(full), /already holds files/)
  assert.deepEqual(fs.readdirSync(full), ['mine.txt'])
  const elsewhere = scratch(w, 'elsewhere')
  fs.mkdirSync(elsewhere)
  fs.symlinkSync(elsewhere, scratch(w, 'link'))
  assert.throws(() => openDisk(scratch(w, 'link')), /not a directory of its own/)
  openDisk(scratch(w, 'new'))
  assert.equal(fs.statSync(scratch(w, 'new')).mode & 0o777, 0o700)
})

test('store-link: a link in the place of a kept file is neither served nor written through', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  await guest.deposit(file)
  const kept = path.join(s.dir, 'blobs', file.sha256)
  const secret = scratch(w, 'secret')
  fs.writeFileSync(secret, 's'.repeat(file.size))
  fs.rmSync(kept)
  fs.symlinkSync(secret, kept)
  assert.equal((await guest.fetch(file)).reason, 'not available')
  const original = scratch(w, 'original')
  fs.writeFileSync(original, file.bytes)
  s.disk.add(original)
  assert.equal(fs.readFileSync(secret, 'utf8'), 's'.repeat(file.size))
})

const damages = {
  'store-blob-lost: a file whose bytes are gone from the store is kept again when it is sent again': (kept) => fs.rmSync(kept),
  'store-blob-damaged: a file whose bytes were changed on the disk, to the same size, is replaced when it is sent again': (kept) => fs.writeFileSync(kept, 'x'.repeat(fs.statSync(kept).size))
}

for (const [name, damage] of Object.entries(damages)) {
  test(name, slow, async (t) => {
    const w = await storeWorld(t)
    const { s, file } = await shared(w)
    const guest = s.guest(w.member)
    await guest.deposit(file)
    damage(path.join(s.dir, 'blobs', file.sha256))
    assert.notDeepEqual((await guest.fetch(file)).bytes, file.bytes)
    assert.equal((await guest.deposit(file)).t, 'done')
    assert.deepEqual((await s.guest(w.other).fetch(file)).bytes, file.bytes)
    assert.deepEqual(fs.readdirSync(path.join(s.dir, 'partial')), [])
  })
}

test('store-fault-said: a request the store could not carry out is reported to whoever runs it, without the file', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  s.disk.reserve = () => { throw Object.assign(new Error('no space for ' + file.sha256), { code: 'ENOSPC' }) }
  assert.equal((await guest.deposit(file)).reason, 'the store could not do that; whoever runs it can see why')
  assert.deepEqual(s.faults, ['deposit ENOSPC'])
})

const limits = (over) => ({ requestsPerMinute: 30, bytesPerPersonPerMinute: 1e6, bytesPerMinute: 1e6, maxBuffered: 1e6, idleUploadMs: 60000, ...over })

for (const [id, over, second] of [
  ['store-rate-person', { bytesPerPersonPerMinute: 150 }, 'member'],
  ['store-rate-total', { bytesPerMinute: 150 }, 'other'],
  ['store-rate-requests', { requestsPerMinute: 2 }, 'member']
]) {
  test(id + ': fetching again and again runs into a limit', slow, async (t) => {
    const w = await storeWorld(t)
    const s = await w.open({ limits: limits(over) })
    const file = await w.record(w.member, contentFor('r'.repeat(60)))
    await w.seen(s, file.event)
    const first = s.guest(w.member)
    assert.equal((await first.deposit(file)).t, 'done')
    assert.equal((await first.fetch(file)).t, 'end')
    const next = await s.guest(w[second]).fetch(file)
    assert.match(next.reason, /too (much|many)/)
  })
}

test('store-rate-one: one transfer at a time for a person', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  await guest.deposit(file)
  const both = [guest.fetch(file), guest.fetch(file)]
  const answers = await Promise.all(both)
  assert.deepEqual(answers.map((a) => a.t).sort(), ['end', 'refused'])
})

test('store-backlog: nothing more is read from disk for a guest whose channel is full', slow, async (t) => {
  const w = await storeWorld(t)
  let full = true
  const { s, file } = await shared(w, { backlog: () => (full ? 2 ** 30 : 0) })
  const guest = s.guest(w.member)
  await guest.deposit(file)
  const wanted = guest.fetch(file)
  await pause(300)
  assert.equal(s.said.filter((m) => m.peerKey === guest.peerKey && m.header.t === 'body').length, 0)
  full = false
  assert.equal((await wanted).t, 'end')
})

test('store-revoke: a banned member and a removed store end what is connected', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  const watcher = s.guest(w.other)
  await guest.deposit(file)
  await ban(w, w.member)
  await s.settle()
  assert.deepEqual(s.dropped.map((d) => d.peerKey), [guest.peerKey])
  await w.publish(w.admin, w.grantTemplate(s.store, { revoked: true }, Math.floor(Date.now() / 1000) + 1))
  await s.settle()
  assert.ok(s.dropped.some((d) => d.peerKey === watcher.peerKey))
  assert.equal(s.rules.refusal(), 'the store was removed')
})

test('store-revoke-pass: a member who withdraws their guest pass is dropped', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open()
  const guest = s.guest(w.member)
  const key = getPublicKey(guest.sessionKey)
  await w.publish(w.member, { created_at: Math.floor(Date.now() / 1000) + 1, tags: [['d', 'zellous-guest:' + s.store + ':' + key], ['r', s.store], ['s', w.server]], content: { revoked: true, exp: 0 } })
  await s.settle()
  assert.deepEqual(s.dropped.map((d) => d.peerKey), [guest.peerKey])
})

test('store-health: with the relays unread, deposits stop at 60 s and nothing is served at 120 s', slow, async (t) => {
  const w = await storeWorld(t)
  let skew = 0
  const { s, file } = await shared(w, { healthAt: ({ lastGoodRead, now }) => health({ lastGoodRead, now: now + skew }) })
  const guest = s.guest(w.member)
  await guest.deposit(file)
  const later = await w.record(w.member, contentFor('later'))
  await w.seen(s, later.event)
  w.net.relays.forEach((relay) => relay.close())
  await pause(200)
  skew = 61000
  assert.equal((await guest.deposit(later)).reason, 'you may not add files to this store')
  assert.equal((await guest.fetch(file)).t, 'end')
  skew = 121000
  await guest.fetch(file)
  assert.equal(s.dropped.at(-1).reason, 'the store lost contact with the relays')
})

test('store-remove: bytes go 7 days after the last record naming them is removed, not before', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  await guest.deposit(file)
  const removal = await w.unlist(w.member, file)
  await w.seen(s, removal)
  assert.deepEqual(await s.tidy(), [])
  assert.ok(s.disk.index().files[file.sha256].orphanedAt)
  assert.equal((await guest.fetch(file)).reason, 'not available')
  s.disk.change((i) => { i.files[file.sha256].orphanedAt -= 7 * 86400000 - 60000 })
  assert.deepEqual(await s.tidy(), [])
  s.disk.change((i) => { i.files[file.sha256].orphanedAt -= 120000 })
  assert.deepEqual(await s.tidy(), [{ hash: file.sha256, size: file.size }])
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'blobs')), [])
})

test('store-keep: nothing is deleted because information is missing', slow, async (t) => {
  const w = await storeWorld(t)
  let skew = 0
  const { s, file } = await shared(w, { keepMs: 0, healthAt: ({ lastGoodRead, now }) => health({ lastGoodRead, now: now + skew }) })
  await s.guest(w.member).deposit(file)
  const host = scratch(w, 'put-there')
  fs.writeFileSync(host, 'put there by the host')
  const added = s.disk.add(host)
  for (const relay of w.net.relays) relay.events.splice(relay.events.findIndex((e) => e.id === file.event.id), 1)
  const blind = await w.open({ keepMs: 0, key: s.key, diskDir: s.dir })
  assert.deepEqual(await blind.tidy(), [])
  const removal = await w.unlist(w.member, file)
  await w.seen(s, removal)
  skew = 61000
  assert.deepEqual(await s.tidy(), [])
  skew = 0
  assert.deepEqual((await s.tidy()).map((g) => g.hash), [file.sha256])
  assert.ok(s.disk.open(added.hash))
})

test('store-refused-hash: bytes the host removes are gone at once and never taken again', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  await guest.deposit(file)
  s.disk.remove(file.sha256, { refuse: true })
  assert.equal((await guest.fetch(file)).reason, 'not available')
  assert.equal((await guest.deposit(file)).reason, 'this file is not accepted here')
})

test('store-host-add: a file added at the host is served under a record of someone who runs the server, nobody else', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open()
  const content = contentFor('added at the host')
  const there = scratch(w, 'added')
  fs.writeFileSync(there, content.bytes)
  s.disk.add(there)
  const claimed = await w.record(w.member, content)
  await w.seen(s, claimed.event)
  const guest = s.guest(w.member)
  assert.equal((await guest.fetch(claimed)).t, 'refused')
  const listed = await w.record(w.admin, content)
  await w.seen(s, listed.event)
  assert.equal((await guest.fetch(listed)).t, 'end')
})

test('store-replay: an unsigned change, a grant from someone else and a record moved to another channel count for nothing', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w, { grant: { channels: ['general', 'talk'] } })
  const guest = s.guest(w.member)
  await guest.deposit(file)
  assert.equal((await guest.fetch(file, { channel: 'talk' })).t, 'refused')
  const wider = w.grantTemplate(s.store, { channels: ['general', 'secret'] }, Math.floor(Date.now() / 1000) + 1)
  const forged = await w.publish(w.other, wider)
  s.relays.add({ ...forged, pubkey: w.admin.pubkey })
  await w.seen(s, forged)
  assert.deepEqual(s.rules.grant().channels, ['general', 'talk'])
  s.relays.add(sign(w.owner.secret, { tags: wider.tags, content: wider.content, createdAt: wider.created_at }))
  assert.deepEqual(s.rules.grant().channels, ['general', 'talk'])
})

test('store-quarantine: a held deposit is not served until the host releases it', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w, { settings: { quarantine: true } })
  const guest = s.guest(w.member)
  assert.equal((await guest.deposit(file)).held, true)
  assert.equal((await guest.fetch(file)).reason, 'not available')
  assert.equal(openDisk(s.dir).release(file.sha256), true)
  assert.equal((await guest.fetch(file)).t, 'end')
})

test('store-approve: with approval on, a new depositor waits for the host', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w, { settings: { approve: true } })
  const guest = s.guest(w.member)
  assert.match((await guest.deposit(file)).reason, /waiting for the admin/)
  assert.equal(s.disk.used(), 0)
  assert.deepEqual(s.disk.index().waiting, [w.member.pubkey])
  openDisk(s.dir).approve(w.member.pubkey)
  assert.equal((await guest.deposit(file)).t, 'done')
})

test('store-quiet: the audit names deposits by hash, size and depositor only; refusals are a count', slow, async (t) => {
  const w = await storeWorld(t)
  const { s, file } = await shared(w)
  const guest = s.guest(w.member)
  await guest.deposit(file)
  await guest.fetch(file, { sha256: contentFor('asked for in vain').sha256 })
  await guest.deposit(file, Buffer.from('wrong bytes of a wrong length'))
  s.audit.flush()
  await until(() => w.audits(s.store).length >= 2, 'the audit events')
  const entries = w.audits(s.store)
  const deposit = entries.find((e) => e.type === 'store-deposit')
  assert.deepEqual(Object.keys(deposit).sort(), ['at', 'entries', 'type', 'v', 'zellous'])
  assert.deepEqual(deposit.entries, [{ sha256: file.sha256, size: file.size, subject: w.member.pubkey }])
  assert.deepEqual(Object.keys(entries.find((e) => e.type === 'store-refused')).sort(), ['at', 'count', 'type', 'v', 'zellous'])
  const said = JSON.stringify(w.everything().filter((e) => e.pubkey === s.store)) + s.localLines.join() + JSON.stringify(entries)
  for (const never of ['the minutes of the meeting', 'notes.txt', Buffer.from(s.key).toString('hex'), file.bytes.toString('base64')]) assert.ok(!said.includes(never), never)
})

test('store-issuer: the grant counts only while the admin who paired still runs the server', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open()
  assert.equal(s.rules.refusal(), 'ok')
  await w.role(w.admin, [], Math.floor(Date.now() / 1000))
  await s.settle()
  assert.equal(s.rules.refusal(), 'the admin who paired may no longer run a store')
})

test('store-issuer-channel: a grant covers only the channels the admin who paired may upload to', slow, async (t) => {
  const w = await storeWorld(t)
  await override(w, 'news', policy.EVERYONE, { allow: [], deny: ['upload'] })
  const s = await w.open({ grant: { channels: ['general', 'news'] } })
  assert.deepEqual(s.rules.grant().channels, ['general'])
})

test('store-record-only: a record that names a store and no public address is enough to deposit and fetch', slow, async (t) => {
  const w = await storeWorld(t)
  const s = await w.open()
  const file = await w.record(w.member, contentFor('kept nowhere else'), { stores: [s.store], urls: [] })
  await w.seen(s, file.event)
  assert.equal((await s.guest(w.member).deposit(file)).t, 'done')
  assert.equal((await s.guest(w.other).fetch(file)).t, 'end')
})

test('store-expiry: an expired grant and one longer than 180 days give nothing', slow, async (t) => {
  const w = await storeWorld(t)
  const now = Math.floor(Date.now() / 1000)
  const s = await w.open({ grant: { exp: now - 1 } })
  assert.equal(s.rules.refusal(), 'the grant expired')
  await w.publish(w.admin, w.grantTemplate(s.store, { exp: now + 200 * 86400 }, now + 1))
  await s.settle()
  assert.equal(s.rules.refusal(), 'no grant')
})

test('store-confirm: the question says who keeps and answers for the files, and only a typed yes takes it', async () => {
  const who = { npub: 'npub1x', name: 'Ada' }
  assert.match(storeSummary(who), /you answer for it/)
  assert.match(storeSummary(who), /network address/)
  const ask = async (typed) => {
    const input = new PassThrough()
    input.isTTY = true
    const output = new PassThrough()
    let shown = ''
    output.on('data', (d) => {
      shown += d
      if (shown.includes('Type yes')) input.end(typed)
    })
    const answer = await confirmStore(who, { input, output })
    assert.ok(shown.includes(storeSummary(who).split('\n')[3]))
    return answer
  }
  assert.equal(await ask('yes\n'), true)
  assert.equal(await ask('y\n'), false)
  await assert.rejects(() => confirmStore(who, { input: new PassThrough(), output: new PassThrough() }), /terminal/)
})

test('store-pair: the six words cover the key and the name, and only the paired person\'s signed grant pairs', slow, async (t) => {
  const w = await storeWorld(t)
  const pairing = await w.pairing()
  const lines = []
  const key = generateSecretKey()
  const store = getPublicKey(key)
  const made = pairStore({ code: pairing.code, name: 'Shelf', key, confirm: () => true, print: (l) => lines.push(l), retryMs: 200 })
  await until(() => lines.length >= 1, 'the fingerprint')
  const offer = { host: store, name: 'Shelf' }
  const six = (named) => storePairing.storeFingerprint(named, pairing.user, pairing.expiry, wordlist)
  assert.equal(lines[0], 'Fingerprint: ' + (await six(offer)).join(' '))
  assert.notDeepEqual(await six({ ...offer, name: 'Other' }), await six(offer))
  const heard = w.everything().find((e) => e.pubkey === store)
  assert.equal((await storePairing.readStoreAnswer(heard, pairing, { now: Date.now(), verify: verifyEvent, words: wordlist })).reason, 'ok')
  assert.equal(lines.filter((l) => wordlist.includes(l)).length, 0)
  const elsewhere = w.grantTemplate(store)
  await w.publish(w.other, { ...elsewhere, tags: elsewhere.tags.map((tag) => (tag[0] === 's' ? ['s', w.other.pubkey + ':elsewhere'] : tag)) })
  await pause(600)
  await w.publish(w.admin, w.grantTemplate(store))
  const result = await made
  assert.equal(result.admin, w.admin.pubkey)
  assert.equal(result.server, w.server)
  await assert.rejects(() => pairStore({ code: pairing.code, name: 'Shelf', confirm: () => false }), /refused at this machine/)
})

test('store-command: the host lists, adds, removes, releases and approves; options of other commands are refused', slow, async (t) => {
  const w = await storeWorld(t)
  const home = scratch(w, 'home')
  fs.mkdirSync(home)
  const env = { ...process.env, SHARESIES_HOME: home }
  const dir = scratch(w, 'kept')
  openDisk(dir)
  const settings = path.join(home, 'store.json')
  fs.writeFileSync(settings, JSON.stringify({ v: 1, key: '1'.repeat(64), dir }), { mode: 0o600 })
  const run = (...args) => spawnSync(process.execPath, [entry, 'store', ...args, '--store-file', settings], { env, encoding: 'utf8', timeout: 20000 })
  const there = scratch(w, 'upload')
  fs.writeFileSync(there, 'hello')
  const hash = contentFor('hello').sha256
  assert.match(run('add', there).stdout, new RegExp('kept ' + hash))
  assert.match(run('list').stdout, /1 files, 5 bytes/)
  assert.match(run('remove', hash).stdout, /refuses those bytes/)
  assert.match(run('approve', nip19.npubEncode(w.member.pubkey)).stdout, /approved/)
  assert.match(run('release', hash).stderr, /no such file is held/)
  assert.match(run('nonsense').stderr, /--app store/)
  assert.match(run('--hook', 'a=general').stderr, /belong to: .* bot|belongs to: .* bot/)
  assert.ok(storeDir({ SHARESIES_HOME: home }).startsWith(home))
  fs.chmodSync(settings, 0o644)
  assert.match(run('list').stderr, /holds the store key and is open to other users/)
})
