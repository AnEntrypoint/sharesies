import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveAccess } from './resolve.js'
import { checkChallengeAnswer, createChallenge, guestStillValid } from './handshake.js'
import { createWorld, person } from './fixtures.mjs'

const PEER = 'b'.repeat(64)

const ask = (world, events, subject = world.guest.pubkey) => resolveAccess({ events, delegation: world.delegation, subject })

test('cap-view: the sharer or a named admin may grant view to a person, a role or the server', () => {
  const w = createWorld()
  const base = [w.roles()]
  assert.equal(ask(w, base).scope, null)
  assert.equal(ask(w, [...base, w.grant(w.owner, { user: w.guest.pubkey }, 'view')]).scope, 'view')
  assert.equal(ask(w, [...base, w.grant(w.admin, { server: true }, 'view')]).scope, 'view')
  assert.equal(ask(w, [...base, w.grant(w.owner, { role: 'admin' }, 'view')], w.admin.pubkey).scope, 'view')
  assert.equal(ask(w, [...base, w.grant(w.owner, { role: 'admin' }, 'view')]).scope, null)
})

test('cap-chain: a grant signed by someone without the right gives nothing', () => {
  const w = createWorld()
  const forged = w.grant(w.other, { user: w.guest.pubkey }, 'view')
  const tampered = { ...w.grant(w.owner, { user: w.other.pubkey }, 'view'), pubkey: w.owner.pubkey, sig: '0'.repeat(128) }
  assert.equal(ask(w, [w.roles(), forged]).scope, null)
  assert.equal(ask(w, [w.roles(), tampered], w.other.pubkey).scope, null)
})

test('cap-replay: a grant for another session, host or capability gives nothing', () => {
  const w = createWorld()
  for (const wrong of [{ session: 'c'.repeat(64) }, { host: w.other.pubkey }, { cap: 'forward' }]) {
    const g = w.grant(w.owner, { user: w.guest.pubkey }, 'view', wrong)
    assert.equal(ask(w, [w.roles(), g]).scope, null, JSON.stringify(wrong))
  }
})

test('cap-expiry: a grant longer than 15 minutes or past its end gives nothing', () => {
  const w = createWorld()
  assert.equal(ask(w, [w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view', { exp: w.seconds(3600) })]).scope, null)
  assert.equal(ask(w, [w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view', { exp: w.seconds(-1) })]).scope, null)
})

test('cap-input-target: input comes only from the sharer, to a named person', () => {
  const w = createWorld()
  const sharerIsNotAdmin = w.roles()
  assert.equal(ask(w, [sharerIsNotAdmin, w.grant(w.admin, { user: w.guest.pubkey }, 'input')]).scope, null)
  assert.equal(ask(w, [sharerIsNotAdmin, w.grant(w.owner, { server: true }, 'input')]).scope, null)
  assert.equal(ask(w, [sharerIsNotAdmin, w.grant(w.owner, { user: w.guest.pubkey }, 'input')]).scope, 'input')
})

test('cap-demoted: an admin named in the delegation loses the right when demoted', () => {
  const w = createWorld()
  const g = w.grant(w.admin, { user: w.guest.pubkey }, 'view')
  assert.equal(ask(w, [w.roles(), g]).scope, 'view')
  assert.equal(ask(w, [w.roles([], -50), g]).scope, null)
})

test('cap-block: a kicked guest is not let back by a newer grant from a lower rank', () => {
  const w = createWorld()
  const kick = w.adminRevoke(w.owner, w.guest.pubkey, { at: -20 })
  const again = w.grant(w.admin, { user: w.guest.pubkey }, 'view')
  assert.equal(ask(w, [w.roles(), kick, again]).reason, 'access was revoked')
  const lift = w.adminRevoke(w.owner, w.guest.pubkey, { revoked: false, at: -5 })
  assert.equal(ask(w, [w.roles(), kick, lift, again]).scope, 'view')
})

test('cap-admin-kick: any admin can end access the server owner granted, and the owner can lift it', () => {
  const w = createWorld()
  const events = [w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view'), w.adminRevoke(w.admin, w.guest.pubkey, { at: -20 })]
  assert.equal(ask(w, events).scope, null)
  assert.equal(ask(w, [...events, w.adminRevoke(w.other, w.guest.pubkey, { revoked: false })]).scope, null)
  assert.equal(ask(w, [...events, w.adminRevoke(w.owner, w.guest.pubkey, { revoked: false })]).scope, 'view')
})

test('cap-block-sharer: no grant from anyone else overrides the sharer revoking', () => {
  const w = createWorld()
  const sharer = person()
  w.delegation.owner = sharer.pubkey
  const roles = w.roles([sharer.pubkey, w.admin.pubkey])
  w.delegation.admins = [w.owner.pubkey]
  assert.equal(ask(w, [roles, w.grant(w.owner, { server: true }, 'view')]).scope, 'view')
  const stop = w.grant(sharer, { user: w.guest.pubkey }, 'view', { revoked: true, at: -20 })
  assert.equal(ask(w, [roles, stop, w.grant(w.owner, { server: true }, 'view')]).scope, null)
})

test('cap-banned: a banned member gets nothing even with a live grant', () => {
  const w = createWorld()
  const events = [w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view')]
  assert.equal(ask(w, [...events, w.ban(w.admin, w.guest.pubkey)]).reason, 'banned')
})

test('cap-challenge: an answer from another connection, challenge or host is refused', () => {
  const w = createWorld()
  const pass = w.guestSession()
  const challenge = createChallenge(w.session)
  const check = (text, over = {}) => checkChallengeAnswer(text, { challenge, host: w.hostKey.pubkey, peerKey: PEER, ...over })
  assert.equal(check(w.answer(pass, challenge, PEER)).guest.subject, w.guest.pubkey)
  assert.equal(check(w.answer(pass, challenge, 'c'.repeat(64))).reason, 'answer from another connection')
  assert.equal(check(w.answer(pass, createChallenge(w.session), PEER)).reason, 'answer to another challenge')
  assert.equal(check(w.answer(pass, challenge, PEER, { host: w.other.pubkey })).reason, 'answer for another host or session')
  assert.equal(check(w.answer(pass, challenge, PEER, { at: -600 })).reason, 'answer too old')
})

test('cap-guestkey: a stolen delegation without its key, or a revoked or over long one, is refused', () => {
  const w = createWorld()
  const challenge = createChallenge(w.session)
  const check = (text) => checkChallengeAnswer(text, { challenge, host: w.hostKey.pubkey, peerKey: PEER })
  const pass = w.guestSession()
  assert.match(check(w.answer(pass, challenge, PEER, { key: person() })).reason, /no valid guest delegation/)
  assert.match(check(w.answer(w.guestSession(w.guest, { exp: w.seconds(20 * 3600) }), challenge, PEER)).reason, /no valid guest delegation/)
  const gone = w.guestSession(w.guest, { key: pass.key, revoked: true, at: 5 })
  assert.equal(guestStillValid([pass.event, gone.event], { subject: w.guest.pubkey, key: pass.key.pubkey, exp: w.seconds(60) }, w.session), false)
})
