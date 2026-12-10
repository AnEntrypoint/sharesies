import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkChallengeAnswer, createChallenge, guestStillValid } from './handshake.js'
import { createWorld, person } from './fixtures.mjs'

const PEER = 'b'.repeat(64)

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
