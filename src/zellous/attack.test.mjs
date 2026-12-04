import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { nip44, verifyEvent } from 'nostr-tools'
import { decide, filters } from 'wireweave/capabilities'
import { createZellousHost } from './host.js'
import { createTerminalSurface } from './terminal-surface.js'
import { createSharedSession } from '../session.js'
import { wireRtcTransport } from '../rtc-server.js'
import { createRelaySet } from './relays.js'
import { checkChallengeAnswer } from './handshake.js'
import { encodePairCode, parsePairCode } from './pairing.js'
import { createVerifier, dTag } from './events.js'
import { auditRecords, createWorld, fakeRelays, fakeSurface, person } from './fixtures.mjs'
import { rng } from '../forward/fixtures.mjs'

const PEER = 'b'.repeat(64)
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

async function hosted(grants) {
  const w = createWorld()
  const relays = fakeRelays([w.roles(), ...grants(w)])
  let reads = 0
  const events = relays.events
  relays.events = () => { reads += 1; return events() }
  const surface = fakeSurface()
  const host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface, confirm: async () => true, evaluateMs: 3600000, probeMs: 3600000 })
  await host.start()
  const enter = async (who, peer = PEER) => {
    const result = host.answer(peer, w.answer(w.guestSession(who), host.challenge(peer), peer))
    await settle()
    return result
  }
  return { w, relays, host, surface, enter, reads: () => reads, held: () => events() }
}

test('atk-reserved-places: a full house of viewers still has room for the owner, admins and people granted typing', async () => {
  const w = createWorld()
  const viewers = Array.from({ length: 14 }, person)
  const typist = person()
  const relays = fakeRelays([w.roles(), w.grant(w.owner, { server: true }, 'view'), w.grant(w.owner, { user: typist.pubkey }, 'input')])
  const written = []
  const shared = createSharedSession({ command: 'x', ptyFactory: () => ({ on() {}, once() {}, write: (d) => written.push(d), resize() {}, kill() {} }) })
  await shared.start()
  const data = Object.assign(new EventTarget(), { peers: new Map(), send: () => true, _closePeer() {} })
  let host = null
  const gate = { challenge: (peer) => host.challenge(peer), authenticate: (peer, text) => host.answer(peer, text), permits: (peer, needs) => host.permits(peer, needs), gone: (peer) => host.gone(peer) }
  const wired = wireRtcTransport(shared, data, { gate })
  host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface: createTerminalSurface({ shared, dataSession: data, wired }), evaluateMs: 3600000, probeMs: 3600000 })
  await host.start()
  const enter = async (who) => {
    const peer = randomBytes(32).toString('hex')
    return host.answer(peer, w.answer(w.guestSession(who), host.challenge(peer), peer)).ok
  }
  const taken = []
  for (const who of viewers) taken.push(await enter(who))
  assert.deepEqual([taken.filter(Boolean).length, taken.slice(12)], [12, [false, false]])
  assert.deepEqual([await enter(typist), await enter(w.admin), await enter(w.owner), await enter(person())], [true, true, true, false])
  assert.equal(shared.clients.size, 15)
  host.end('over')
  shared.destroy()
})

test('atk-viewer-flood: a viewer sending input frames does not make the host judge everything again', async () => {
  const t = await hosted((w) => [w.grant(w.owner, { user: w.guest.pubkey }, 'view')])
  await t.enter(t.w.guest)
  const before = t.reads()
  for (let i = 0; i < 2000; i++) assert.equal(t.host.permits(PEER, { strong: true }), false)
  assert.ok(t.reads() - before <= 1, String(t.reads() - before))
  t.host.end('over')
})

test('atk-stranger-keys: someone with no grant leaves nothing behind in the host', async () => {
  const t = await hosted(() => [])
  const before = t.held().length
  for (let i = 0; i < 50; i++) assert.equal((await t.enter(person(), randomBytes(32).toString('hex'))).ok, false)
  assert.equal(t.held().length, before)
  t.host.end('over')
})

test('atk-stranger-audit: strangers turned away cannot fill the audit log or the relays', async () => {
  const t = await hosted(() => [])
  const before = t.relays.published.length
  const strangers = Array.from({ length: 80 }, person)
  for (const stranger of strangers) await t.enter(stranger, randomBytes(32).toString('hex'))
  t.host.end('over')
  const key = nip44.getConversationKey(t.w.owner.secret, t.w.hostKey.pubkey)
  const records = t.relays.published.slice(before).flatMap((e) => auditRecords(JSON.parse(nip44.decrypt(JSON.parse(e.content).to[t.w.owner.pubkey], key))))
  const denied = records.filter((r) => r.type === 'denied').length
  assert.ok(denied > 0 && denied <= 21, String(denied))
})

test('atk-verify-once: a signature is checked once, and a changed event is checked again', async () => {
  const w = createWorld()
  let checks = 0
  const verify = createVerifier((event) => { checks += 1; return verifyEvent(structuredClone(event)) })
  const good = w.roles()
  assert.equal(verify(good), true)
  assert.equal(verify(good), true)
  assert.equal(checks, 1)
  assert.equal(verify({ ...good, content: '{"admins":[]}' }), false)
  assert.equal(checks, 2)
  const relays = fakeRelays([w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view')])
  checks = 0
  const host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface: fakeSurface(), evaluateMs: 3600000, probeMs: 3600000, checkSignature: (event) => { checks += 1; return verifyEvent(event) } })
  await host.start()
  host.answer(PEER, w.answer(w.guestSession(), host.challenge(PEER), PEER))
  await settle()
  const after = checks
  for (let i = 0; i < 20; i++) host.evaluate()
  assert.equal(checks, after)
  host.end('over')
})

test('atk-grant-shape: a grant with a malformed target from a named admin cannot crash the host', () => {
  const w = createWorld()
  const hostile = [{ user: [w.guest.pubkey] }, { role: ['admin'] }, { role: {} }, { user: { toString: 'x' } }, { server: 'yes' }, [w.guest.pubkey], 'server', 5]
  for (const target of hostile) {
    const grantee = Array.isArray(target?.user) ? target.user : Array.isArray(target?.role) ? 'role.admin' : 'x'
    const event = w.event(w.admin, dTag.grant(w.session, grantee), { v: 1, cap: 'terminal', scope: 'view', target, host: w.hostKey.pubkey, session: w.session, exp: w.seconds(600), revoked: false })
    const verdict = decide({ events: [w.roles(), event], delegation: w.delegation, subject: w.guest.pubkey, now: Date.now(), verify: verifyEvent })
    assert.equal(verdict.scope, null, JSON.stringify(target))
  }
})

test('atk-policy-fuzz: random signed content never throws and never grants what no granter wrote', { timeout: 120000 }, () => {
  const w = createWorld()
  const random = rng(77)
  const pick = (list) => list[random(list.length)]
  const nobody = person()
  const value = () => pick([null, 0, -1, 1e308, true, '', 'view', 'input', [], {}, [w.guest.pubkey], { user: w.guest.pubkey }, { user: [w.guest.pubkey] }, { role: 7 }, { server: true }, w.session, w.hostKey.pubkey, w.seconds(600), 'x'.repeat(2000)])
  const heads = ['zellous-grant:' + w.session + ':', 'zellous-revoke:' + w.session + ':', 'zellous-delegation:' + w.session, 'zellous-guest:' + w.session + ':', 'zellous-roles:' + w.server, 'zellous-role:' + w.server + ':', 'zellous-member:' + w.server + ':', 'zellous-override:' + w.server + ':', 'zellous-ban:' + w.server + ':', 'zellous-mute:' + w.server + ':', 'zellous-modnick:' + w.server + ':', 'zellous-rules:' + w.server]
  const tails = [w.guest.pubkey, 'server', 'role.admin', '*', 'general:' + w.guest.pubkey, 'general:everyone', '', '__proto__', 'constructor']
  const make = (author) => {
    const content = {}
    for (const name of ['v', 'cap', 'scope', 'target', 'host', 'session', 'exp', 'revoked', 'roles', 'admins', 'mods', 'allow', 'deny', 'position', 'expiry', 'action', 'nick', 'everyone', 'relays']) if (random(2)) content[name] = random(3) ? value() : pick({ v: [1], cap: ['terminal'], scope: ['view', 'input'], host: [w.hostKey.pubkey], session: [w.session], exp: [w.seconds(600)], revoked: [false] }[name] ?? [[w.admin.pubkey]])
    return w.event(author, pick(heads) + pick(tails), random(20) ? content : pick([null, 5, 'x', []]), { at: -random(300) })
  }
  const hostile = Array.from({ length: 600 }, () => make(pick([nobody, w.guest])))
  const trusted = Array.from({ length: 300 }, () => make(w.admin))
  const verify = createVerifier()
  const ask = (events) => decide({ events, delegation: w.delegation, subject: w.guest.pubkey, now: Date.now(), verify })
  for (let i = 0; i < hostile.length; i += 20) assert.equal(ask([w.roles(), ...hostile.slice(0, i + 20)]).scope, null)
  for (let i = 0; i < trusted.length; i += 10) {
    const events = [w.roles(), ...trusted.slice(0, i + 10)]
    assert.notEqual(ask(events).scope, 'input')
    filters({ events, delegation: w.delegation, guests: [], now: Date.now(), verify })
  }
})

test('atk-answer-fuzz: broken challenge answers and pairing codes are refused without throwing', () => {
  const w = createWorld()
  const random = rng(5)
  const challenge = { nonce: 'n', session: w.session }
  const good = w.answer(w.guestSession(), challenge, PEER)
  const shapes = ['', 'null', '5', '[]', '{}', '{"answer":null}', '{"answer":{"kind":22242,"tags":[null]}}', '{"answer":{"kind":22242,"pubkey":"' + w.guest.pubkey + '","created_at":0,"tags":"x","content":"","id":"","sig":""}}', '['.repeat(100000) + ']'.repeat(100000), '{"answer":' + '{"a":'.repeat(20000) + '1' + '}'.repeat(20001)]
  for (let i = 0; i < 300; i++) {
    const at = random(good.length)
    shapes.push(good.slice(0, at) + (random(2) ? String.fromCharCode(random(128)) : '') + good.slice(at + random(8)))
  }
  for (const text of shapes) {
    const checked = checkChallengeAnswer(text, { challenge, host: w.hostKey.pubkey, peerKey: PEER })
    if (checked.guest) assert.equal(checked.guest.subject, w.guest.pubkey)
  }
  const code = encodePairCode({ nonce: randomBytes(16), user: w.owner.pubkey, expiry: w.seconds(200), relays: ['wss://relay.example'] })
  for (let i = 0; i < 3000; i++) {
    const at = random(code.length)
    const text = random(3) ? code.slice(0, at) + 'qpzry9x8'[random(8)] + code.slice(at + 1) : i % 2 ? code.slice(0, at) : encodePairCode({ nonce: randomBytes(random(40)), user: 'ab'.repeat(random(40)), expiry: random(2 ** 31), relays: Array.from({ length: random(6) }, () => randomBytes(random(60)).toString('latin1')) })
    try {
      assert.ok(parsePairCode(text).relays.every((url) => /^wss?:/.test(url)))
    } catch (err) {
      assert.ok(/pairing code/.test(err.message), err.message)
    }
  }
})

async function hostileRelay(t, speak) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => wss.once('listening', resolve))
  t.after(() => { for (const s of wss.clients) s.terminate(); wss.close() })
  wss.on('connection', (socket) => socket.on('message', (raw) => {
    const [type, id, ...asked] = JSON.parse(raw)
    if (type === 'REQ') speak((message) => socket.readyState === 1 && socket.send(typeof message === 'string' ? message : JSON.stringify(message)), id, asked)
  }))
  return 'ws://127.0.0.1:' + wss.address().port
}

async function against(t, speak, options, waitMs = 1500) {
  const w = createWorld()
  const set = createRelaySet([await hostileRelay(t, (send, id, asked) => speak(w, send, id, asked))], options)
  t.after(() => set.close())
  await settle(200)
  const answered = await set.probe(filters({ events: [w.roles()], delegation: w.delegation, now: Date.now(), verify: verifyEvent }), waitMs)
  return { w, set, answered }
}

test('atk-relay-garbage: a relay sending broken messages cannot crash the host', { timeout: 30000 }, async (t) => {
  const { set } = await against(t, (w, send, id) => {
    for (const message of ['', 'x', '{}', 'null', '[]', '["EVENT"]', '["EOSE"]', '["EVENT",5,5]']) send(message)
    for (const body of [null, 5, {}, { id: 'a' }, { id: 'a', tags: [null] }, { id: 'a', kind: 30078, tags: [null] }, { id: 'a', kind: 30078, pubkey: 7, tags: [[]], created_at: 'x' }, { ...w.roles(), tags: [null] }, { ...w.roles(), sig: '00' }]) send(['EVENT', id, body])
    send(['EOSE', id])
  })
  assert.equal(set.events().length, 0)
})

test('atk-relay-unasked: events nobody asked for are not held and cannot close the share', { timeout: 60000 }, async (t) => {
  const junk = (w) => Array.from({ length: 150 }, (_, i) => w.event(person(), 'junk:' + i, {}))
  const list = junk(createWorld())
  const { set, answered } = await against(t, (w, send, id) => {
    for (const event of list) send(['EVENT', id, event])
    send(['EOSE', id])
  }, { maxEvents: 100 })
  assert.equal(set.events().length, 0)
  assert.equal(answered, 1)
})

test('atk-relay-endless: a relay that never stops is cut off long before the timeout', { timeout: 60000 }, async (t) => {
  let event = null
  let sent = 0
  const timers = []
  t.after(() => timers.forEach(clearInterval))
  const started = Date.now()
  const { answered } = await against(t, (w, send, id) => {
    event ??= w.roles()
    timers.push(setInterval(() => { for (let i = 0; i < 500; i++) send(['EVENT', id, event]); sent += 500 }, 5))
  }, {}, 30000)
  timers.forEach(clearInterval)
  assert.equal(answered, 0)
  assert.ok(sent > 5000, String(sent))
  assert.ok(Date.now() - started < 20000, String(Date.now() - started))
})
