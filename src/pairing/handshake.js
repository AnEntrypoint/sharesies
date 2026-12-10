import { randomBytes } from 'node:crypto'
import * as nostrTools from 'nostr-tools'
import { readPresenceClaim } from 'wireweave'
import { CHALLENGE_KIND, CHALLENGE_SKEW_S, HEX64, KIND, MAX_GUEST_S, SKEW_S, contentOf, dTag, newestPer, tagOf, verified } from './events.js'

export const createChallenge = (session) => ({ nonce: randomBytes(24).toString('hex'), session })

export function checkGuestDelegation(event, { session, key, now = Date.now, verify }) {
  if (event?.kind !== KIND || !verified(event, verify)) return null
  if (tagOf(event, 'd') !== dTag.guest(session, key) || tagOf(event, 'r') !== session) return null
  const c = contentOf(event)
  const seconds = Math.floor(now() / 1000)
  if (!c || c.revoked || !Number.isInteger(c.exp) || c.exp <= seconds) return null
  if (event.created_at > seconds + SKEW_S || c.exp > event.created_at + MAX_GUEST_S + 60) return null
  return { subject: event.pubkey, key, exp: c.exp, createdAt: event.created_at }
}

export function openClaim(claim, { secretKey, session, key, now = Date.now, verify }) {
  const pass = readPresenceClaim({ nostrTools, secretKey, from: key, claim, session, now: now() })
  return pass && checkGuestDelegation(pass, { session, key, now, verify })
}

export function checkChallengeAnswer(text, { challenge, host, peerKey, now = Date.now, verify }) {
  let message
  try {
    message = JSON.parse(text)
  } catch {
    return { reason: 'unreadable answer' }
  }
  const answer = message?.answer
  if (answer?.kind !== CHALLENGE_KIND || !verified(answer, verify)) return { reason: 'bad answer signature' }
  if (tagOf(answer, 'challenge') !== challenge.nonce) return { reason: 'answer to another challenge' }
  if (tagOf(answer, 'p') !== host || tagOf(answer, 'r') !== challenge.session) return { reason: 'answer for another host or session' }
  if (!HEX64.test(peerKey) || answer.content !== peerKey) return { reason: 'answer from another connection' }
  if (Math.abs(Math.floor(now() / 1000) - answer.created_at) > CHALLENGE_SKEW_S) return { reason: 'answer too old' }
  const guest = checkGuestDelegation(message.delegation, { session: challenge.session, key: answer.pubkey, now, verify })
  if (!guest) return { reason: 'no valid guest delegation for the answering key' }
  return { guest, delegationEvent: message.delegation }
}

export function guestStillValid(events, guest, session, options = {}) {
  const d = dTag.guest(session, guest.key)
  const mine = events.filter((e) => e.kind === KIND && e.pubkey === guest.subject && tagOf(e, 'd') === d && verified(e, options.verify))
  const latest = newestPer(mine, () => d)[0]
  const now = options.now ?? Date.now
  if (guest.exp <= Math.floor(now() / 1000)) return false
  return !latest || !contentOf(latest)?.revoked
}
