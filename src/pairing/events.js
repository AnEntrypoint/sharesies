import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools'
import { HEX64, KIND, verified as verifiedBy } from 'wireweave/capabilities'

export { CAPS, HEX64, KIND, MAX_DELEGATION_S, MAX_GRANT_S, SKEW_S, contentOf, dTag, newestPer, tagOf } from 'wireweave/capabilities'

export const AUDIT_KIND = 4400
export const CHALLENGE_KIND = 22242
export const MAX_GUEST_S = 12 * 3600
export const CHALLENGE_SKEW_S = 60
export const MIN_RELAYS = 3
export const MAX_RELAYS = 8

export const newer = (a, b) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)

const MAX_REMEMBERED = 40000

export function createVerifier(check = verifyEvent) {
  const seen = new Map()
  return (event) => {
    const whole = JSON.stringify([event.pubkey, event.created_at, event.kind, event.tags, event.content, event.sig])
    if (seen.get(event.id) === whole) return true
    if (!check(event)) return false
    seen.set(event.id, whole)
    if (seen.size > MAX_REMEMBERED) seen.delete(seen.keys().next().value)
    return true
  }
}

export const verified = (event, verify = verifyEvent) => verifiedBy(event, verify)

export function sign(secretKey, { kind = KIND, tags, content, createdAt }) {
  return finalizeEvent({ kind, tags, content: typeof content === 'string' ? content : JSON.stringify(content), created_at: createdAt ?? Math.floor(Date.now() / 1000) }, secretKey)
}

export const publicKeyOf = (secretKey) => getPublicKey(secretKey)

export function allowedRelay(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'wss:') return true
    return parsed.protocol === 'ws:' && ['127.0.0.1', '[::1]'].includes(parsed.hostname)
  } catch {
    return false
  }
}
