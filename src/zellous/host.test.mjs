import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nip44 } from 'nostr-tools'
import { createZellousHost } from './host.js'
import { AUDIT_BATCH_BYTES, AUDIT_BATCH_RECORDS, createSharedAudit } from './audit.js'
import { auditRecords, createWorld, fakeRelays, fakeSurface } from './fixtures.mjs'

const PEER = 'b'.repeat(64)
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

async function setup({ grants, confirm = async () => true, cap } = {}) {
  const w = createWorld({ cap })
  let clock = Date.now()
  const relays = fakeRelays([w.roles(), ...(grants ? grants(w) : [w.grant(w.owner, { user: w.guest.pubkey }, 'view')])])
  const surface = fakeSurface()
  const asked = []
  const host = createZellousHost({
    delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface,
    confirm: confirm && (async (request) => { asked.push(request.subject); return confirm(request) }),
    now: () => clock, evaluateMs: 3600000, probeMs: 3600000
  })
  await host.start()
  const enter = async (who = w.guest, peer = PEER) => {
    const result = host.answer(peer, w.answer(w.guestSession(who), host.challenge(peer), peer))
    await settle()
    return result
  }
  const pass = async (ms, { probe = true } = {}) => {
    clock += ms
    if (probe) await host.probe()
    else host.evaluate()
    await settle()
  }
  const advance = (ms) => { clock += ms }
  const add = async (event) => {
    relays.add(event)
    await settle()
  }
  const audit = () => relays.published.filter((e) => e.kind === w.AUDIT_KIND)
  const read = (event, reader) => JSON.parse(nip44.decrypt(JSON.parse(event.content).to[reader.pubkey], nip44.getConversationKey(reader.secret, w.hostKey.pubkey)))
  return { w, relays, surface, host, asked, enter, pass, advance, add, audit, read, done: () => host.end('test over') }
}

const both = (w) => [w.grant(w.owner, { user: w.guest.pubkey }, 'input')]

test('term-consent: input waits for the host to confirm that person', async () => {
  let answer
  const t = await setup({ grants: both, confirm: () => new Promise((resolve) => { answer = resolve }) })
  await t.enter()
  assert.equal(t.surface.members.get(PEER).scope, 'view')
  assert.equal(t.host.permits(PEER, { strong: true }), false)
  answer(true)
  await settle()
  assert.equal(t.surface.members.get(PEER).scope, 'input')
  assert.equal(t.host.permits(PEER, { strong: true }), true)
  t.done()
})

test('term-consent-none: with nobody to ask, input is never given', async () => {
  const t = await setup({ grants: both, confirm: null })
  await t.enter()
  assert.equal(t.surface.members.get(PEER).scope, 'view')
  t.done()
})

test('term-consent-bind: consent for one person is not consent for another', async () => {
  const t = await setup({ grants: (w) => [w.grant(w.owner, { user: w.guest.pubkey }, 'input'), w.grant(w.owner, { user: w.other.pubkey }, 'input')], confirm: async ({ subject }) => subject.length > 0 && t?.w.guest.pubkey === subject })
  await t.enter()
  await t.enter(t.w.other, 'c'.repeat(64))
  assert.equal(t.surface.members.get('c'.repeat(64)).scope, 'view')
  assert.deepEqual(t.asked, [t.w.guest.pubkey, t.w.other.pubkey])
  t.done()
})

test('term-nag: a refused person is asked again at most three times an hour', async () => {
  const t = await setup({ grants: both, confirm: async () => false })
  await t.enter()
  for (let i = 1; i < 8; i++) await t.add(t.w.grant(t.w.owner, { user: t.w.guest.pubkey }, 'input', { at: i }))
  assert.equal(t.asked.length, 3)
  t.done()
})

test('term-revoke: a ban, an admin revoke and a delegation revoke take effect when seen', async () => {
  for (const kill of [(w) => w.ban(w.admin, w.guest.pubkey), (w) => w.adminRevoke(w.admin, '*'), (w) => w.event(w.owner, 'zellous-delegation:' + w.session, { revoked: true })]) {
    const t = await setup()
    await t.enter()
    assert.equal(t.surface.members.size, 1)
    await t.add(kill(t.w))
    assert.equal(t.surface.members.size, 0)
    t.done()
  }
})

test('cap-grant-deadline: an expired grant stops input on the next message', async () => {
  const t = await setup({ grants: (w) => [w.grant(w.owner, { user: w.guest.pubkey }, 'input', { exp: w.seconds(30) })] })
  await t.enter()
  assert.equal(t.host.permits(PEER, { strong: true }), true)
  t.advance(31000)
  assert.equal(t.host.permits(PEER, { strong: true }), false)
  assert.equal(t.surface.members.size, 0)
  t.done()
})

test('cap-health: without a relay quorum input falls to view after 60 s and everyone is dropped after 120 s', async () => {
  const t = await setup({ grants: both })
  await t.enter()
  assert.equal(t.surface.members.get(PEER).scope, 'input')
  t.relays.answering = 1
  await t.pass(61000)
  assert.equal(t.surface.members.get(PEER).scope, 'view')
  assert.match(t.surface.members.get(PEER).view.reason, /stale/)
  await t.pass(60000)
  assert.equal(t.surface.members.size, 0)
  assert.equal((await t.enter()).ok, false)
  t.done()
})

test('cap-withhold: one answering relay out of three is not a good read', async () => {
  const t = await setup()
  await t.enter()
  t.relays.answering = 1
  await t.pass(121000)
  assert.equal(t.host.health(), 'closed')
  assert.equal(t.surface.members.size, 0)
  t.done()
})

test('term-kick: a person the host removes cannot come back, even with a live grant', async () => {
  const t = await setup()
  await t.enter()
  t.host.kick(PEER)
  assert.equal(t.surface.members.size, 0)
  assert.equal((await t.enter(t.w.guest, 'c'.repeat(64))).ok, false)
  t.done()
})

test('term-watchers: every member is told who is watching and who can type', async () => {
  const t = await setup({ grants: (w) => [w.grant(w.owner, { user: w.guest.pubkey }, 'input'), w.grant(w.owner, { user: w.other.pubkey }, 'view')] })
  await t.enter()
  await t.enter(t.w.other, 'c'.repeat(64))
  const view = t.surface.members.get(PEER).view
  assert.deepEqual(view.watchers.map((v) => [v.pubkey, v.scope]), [[t.w.guest.pubkey, 'input'], [t.w.other.pubkey, 'view']])
  assert.equal(view.you.scope, 'input')
  t.done()
})

test('cap-audit: the signed log is readable by the owner and audit holders, not members, and holds only listed fields', async () => {
  const t = await setup()
  await t.enter()
  t.done()
  const events = t.audit()
  const types = events.flatMap((e) => auditRecords(t.read(e, t.w.owner))).map((r) => r.type)
  for (const type of ['share-start', 'grant-used', 'join', 'leave', 'share-end']) assert.ok(types.includes(type), type)
  for (const e of events) {
    assert.equal(e.pubkey, t.w.hostKey.pubkey)
    assert.deepEqual(e.tags.map((tag) => tag[0]).sort(), ['r', 's'])
    assert.ok(!e.content.includes('join') && !e.content.includes(t.w.guest.pubkey))
    assert.deepEqual(Object.keys(JSON.parse(e.content).to), [t.w.owner.pubkey, t.w.admin.pubkey])
  }
})

test('cap-audit-fields: terminal bytes handed to the audit are not published', () => {
  const w = createWorld()
  const out = []
  const audit = createSharedAudit({ sessionKey: w.hostKey.secret, delegation: w.delegation, readers: () => [w.owner.pubkey], publish: (e) => out.push(e) })
  audit.record('leave', { subject: w.guest.pubkey, content: 'typed-secret', inputs: 2 })
  assert.equal(audit.record('input', { content: 'typed-secret' }), null)
  audit.flush()
  const plain = nip44.decrypt(JSON.parse(out[0].content).to[w.owner.pubkey], nip44.getConversationKey(w.owner.secret, w.hostKey.pubkey))
  assert.ok(!plain.includes('typed-secret'))
})

test('cap-audit-rate: denied records are limited to six a minute for one subject', () => {
  const w = createWorld()
  const out = []
  const audit = createSharedAudit({ sessionKey: w.hostKey.secret, delegation: w.delegation, readers: () => [w.owner.pubkey], publish: (e) => out.push(e) })
  for (let i = 0; i < 40; i++) audit.record('denied', { subject: w.guest.pubkey, reason: 'no grant' })
  audit.flush()
  const records = out.flatMap((e) => auditRecords(JSON.parse(nip44.decrypt(JSON.parse(e.content).to[w.owner.pubkey], nip44.getConversationKey(w.owner.secret, w.hostKey.pubkey)))))
  assert.equal(records.length, 6)
})

function logged(options = {}) {
  const w = createWorld()
  const out = []
  const audit = createSharedAudit({ sessionKey: w.hostKey.secret, delegation: w.delegation, readers: () => [w.owner.pubkey], publish: (e) => out.push(e), ...options })
  const key = nip44.getConversationKey(w.owner.secret, w.hostKey.pubkey)
  const bodies = () => out.map((e) => JSON.parse(nip44.decrypt(JSON.parse(e.content).to[w.owner.pubkey], key)))
  return { w, out, audit, bodies }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('cap-audit-batch: records made together are one event, and the next ones wait for the gap and leave together', async () => {
  const { w, out, audit, bodies } = logged({ gapMs: 300 })
  audit.record('grant-used', { subject: w.guest.pubkey, scope: 'view', granter: w.owner.pubkey })
  audit.record('join', { subject: w.guest.pubkey, scope: 'view' })
  await wait(30)
  assert.equal(out.length, 1)
  const [first] = bodies()
  assert.deepEqual([first.type, first.subject, first.detail], ['batch', w.guest.pubkey, 'grant-used, join'])
  assert.deepEqual(auditRecords(first).map((r) => [r.zellous, r.v, r.type, r.scope]), [['audit', 1, 'grant-used', 'view'], ['audit', 1, 'join', 'view']])
  audit.record('revoke', { subject: w.guest.pubkey, reason: 'removed' })
  await wait(30)
  audit.record('denied', { subject: w.other.pubkey, reason: 'no grant' })
  assert.equal(out.length, 1)
  await wait(500)
  assert.equal(out.length, 2)
  assert.equal(bodies()[1].subject, undefined, 'two people are not named as one')
  audit.record('leave', { subject: w.guest.pubkey })
  await wait(500)
  assert.equal(bodies()[2].type, 'leave', 'a record alone keeps its old shape')
})

test('cap-audit-at-once: typing being enabled, panic, forwarded requests and the end of a share leave at once, with what waited', () => {
  const { w, out, audit, bodies } = logged({ gapMs: 60000 })
  for (const type of ['input-enabled', 'panic', 'requests', 'share-end']) {
    const before = out.length
    audit.record('join', { subject: w.guest.pubkey })
    assert.equal(out.length, before)
    audit.record(type, { subject: w.guest.pubkey, reason: 'x' })
    assert.equal(out.length, before + 1, type)
    assert.deepEqual(auditRecords(bodies().at(-1)).map((r) => r.type), ['join', type])
  }
})

test('cap-audit-size: one event holds a bounded batch and loses no record', () => {
  const { w, out, audit, bodies } = logged({ gapMs: 60000 })
  for (let i = 0; i < 40; i++) audit.record('join', { subject: w.guest.pubkey, scope: 'view' })
  for (let i = 0; i < 6; i++) audit.record('denied', { subject: i.toString().repeat(64), reason: 'x'.repeat(2500) })
  audit.flush()
  const sizes = bodies().map((b) => auditRecords(b).length)
  assert.equal(sizes.reduce((a, b) => a + b), 46)
  assert.ok(Math.max(...sizes) <= AUDIT_BATCH_RECORDS, String(sizes))
  for (const body of bodies()) assert.ok(JSON.stringify(body).length < AUDIT_BATCH_BYTES + 1000)
  assert.equal(out.length, bodies().length)
})
