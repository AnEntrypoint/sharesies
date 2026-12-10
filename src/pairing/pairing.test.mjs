import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { checkDelegation, createAnswer, encodePairCode, fingerprint, pairId, pairMac, parsePairCode } from './pairing.js'
import { pairHost } from './pair.js'
import { confirmOnTerminal, pairingSummary } from './prompts.js'
import { KIND, contentOf, dTag, sign } from './events.js'
import { createRelaySet } from './relays.js'
import { createWorld, person, startRelays } from './fixtures.mjs'

const makeCode = (user, relays) => {
  const nonce = randomBytes(16)
  const expiry = Math.floor(Date.now() / 1000) + 300
  return { nonce, expiry, text: encodePairCode({ nonce, user, expiry, relays }) }
}

test('pair-code: a code round trips and an expired or foreign one is refused', () => {
  const user = person().pubkey
  const code = makeCode(user, ['wss://relay.example'])
  assert.deepEqual(parsePairCode(code.text), { nonce: code.nonce, user, expiry: code.expiry, relays: ['wss://relay.example'] })
  assert.throws(() => parsePairCode('zpair1nonsense'), /not a pairing code/)
  assert.throws(() => parsePairCode(code.text, { now: () => Date.now() + 301000 }), /expired/)
  assert.throws(() => parsePairCode(makeCode(user, ['ws://relay.example']).text), /no usable relay/)
})

test('pair-delegation: only a delegation by the key in the code, for this host and pairing, is accepted', () => {
  const w = createWorld()
  const nonce = randomBytes(16)
  const code = { nonce, user: w.owner.pubkey, expiry: w.seconds(300), relays: ['wss://relay.example'] }
  const answer = createAnswer({ code, sessionKey: w.hostKey.secret, session: w.session, cap: 'terminal', label: 'htop', scopes: ['view'] })
  assert.equal(contentOf(answer.event).mac, pairMac(nonce, answer.offer, code.user, code.expiry))
  assert.equal(answer.fingerprint.length, 6)
  assert.deepEqual(answer.fingerprint, fingerprint(answer.offer, code.user, code.expiry))
  const body = { v: 1, ...answer.offer, server: w.server, channel: 'general', admins: [], relays: w.delegation.relays, pair: pairId(nonce), exp: w.seconds(3600), revoked: false }
  const check = (who, change = {}) => checkDelegation(sign(who.secret, { kind: KIND, tags: [['d', dTag.delegation(w.session)]], content: { ...body, ...change } }), { owner: w.owner.pubkey, offer: answer.offer, pair: pairId(nonce) })
  assert.equal(check(w.owner).delegation.host, w.hostKey.pubkey)
  assert.match(check(w.other).reason, /not signed by the key/)
  assert.match(check(w.owner, { host: w.other.pubkey }).reason, /another host/)
  assert.match(check(w.owner, { pair: 'x' }).reason, /another pairing/)
  assert.match(check(w.owner, { scopes: ['view', 'input'] }).reason, /did not offer/)
  assert.match(check(w.owner, { exp: w.seconds(48 * 3600) }).reason, /24 hours/)
  assert.match(check(w.owner, { relays: ['wss://one.example'] }).reason, /3 to 8/)
})

test('term-pair-reverse: nothing is published unless the person at this machine confirms', { timeout: 30000 }, async () => {
  const net = await startRelays()
  const user = person()
  const code = makeCode(user.pubkey, [net.urls[0]])
  let shown = null
  const pairing = pairHost({ code: code.text, cap: 'terminal', label: 'bash', scopes: ['view'], confirm: async (who) => { shown = who; return false } })
  const outcome = await Promise.race([pairing.then(() => 'paired', (err) => err.message), new Promise((resolve) => setTimeout(resolve, 3000, 'still running'))])
  assert.match(outcome, /refused at this machine/)
  assert.match(shown.npub, /^npub1/)
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(net.relays[0].events.length, 0)
  await assert.rejects(confirmOnTerminal(shown, { input: { isTTY: false } }), /typing at a terminal/)
  net.close()
})

test('term-pair-danger: before sharing with input and no sandbox the question says what typing there means', () => {
  const who = { npub: 'npub1x', name: '', cap: 'terminal', scopes: ['view', 'input'] }
  assert.match(pairingSummary({ ...who, sandbox: { active: false, dangerConfirmed: true } }), /no sandbox \(--danger-shell\): whoever you let type acts as you on this machine/)
  assert.match(pairingSummary({ ...who, sandbox: { active: false, dangerConfirmed: false } }), /watch only/)
  assert.doesNotMatch(pairingSummary({ ...who, sandbox: { active: true, kind: 'bwrap' } }), /no sandbox/)
  assert.doesNotMatch(pairingSummary({ ...who, scopes: ['view'], sandbox: { active: false } }), /no sandbox/)
})

test('term-pair-danger-asked: the host hands the question what contains the program', { timeout: 30000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const code = makeCode(person().pubkey, [net.urls[0]])
  const sandbox = { active: false, kind: null, dangerConfirmed: true }
  let shown = null
  await assert.rejects(pairHost({ code: code.text, cap: 'terminal', label: 'bash', scopes: ['view', 'input'], sandbox, confirm: async (who) => { shown = who; return false } }), /refused/)
  assert.deepEqual(shown.sandbox, sandbox)
})

test('pair-flow: the host answers a code and takes the delegation the browser signs for it', { timeout: 30000 }, async () => {
  const net = await startRelays()
  const w = createWorld()
  const code = makeCode(w.owner.pubkey, [net.urls[0]])
  const browser = createRelaySet([net.urls[0]])
  const lines = []
  const pairing = pairHost({ code: code.text, cap: 'terminal', label: 'htop', scopes: ['view'], confirm: async () => true, print: (l) => lines.push(l), retryMs: 300 })
  let offer = null
  while (!offer) {
    await browser.probe([{ kinds: [KIND] }], 300)
    const event = browser.events().find((e) => e.tags.some((t) => t[1] === dTag.pair(pairId(code.nonce))))
    if (event) offer = contentOf(event)
  }
  assert.equal(offer.mac, pairMac(code.nonce, offer, w.owner.pubkey, code.expiry))
  const { mac, v, ...fields } = offer
  const content = { v: 1, ...fields, server: w.server, channel: 'general', admins: [], relays: net.urls, pair: pairId(code.nonce), exp: w.seconds(3600), revoked: false }
  browser.publish(sign(w.owner.secret, { tags: [['d', dTag.delegation(fields.session)], ['s', w.server], ['r', fields.session]], content }))
  const paired = await pairing
  assert.equal(paired.delegation.host, offer.host)
  assert.match(lines[0], /^Fingerprint: (\w+ ){5}\w+$/)
  paired.relays.close()
  browser.close()
  net.close()
})
