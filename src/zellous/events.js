import { finalizeEvent, getPublicKey, verifyEvent } from 'nostr-tools'

export const KIND = 30078
export const AUDIT_KIND = 4400
export const CHALLENGE_KIND = 22242
export const CAPS = Object.freeze({
  terminal: { scopes: ['view', 'input'], strong: 'input', weak: 'view' },
  forward: { scopes: ['read', 'full'], strong: 'full', weak: 'read' }
})
export const MAX_DELEGATION_S = 24 * 3600
export const MAX_GRANT_S = 15 * 60
export const MAX_GUEST_S = 12 * 3600
export const SKEW_S = 120
export const CHALLENGE_SKEW_S = 60
export const MIN_RELAYS = 3
export const MAX_RELAYS = 8

export const HEX64 = /^[0-9a-f]{64}$/

export const tagOf = (event, name) => (event?.tags || []).find((t) => t[0] === name)?.[1]

export function contentOf(event) {
  try {
    const value = JSON.parse(event.content)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

export const dTag = {
  pair: (pairId) => 'zellous-pair:' + pairId,
  delegation: (session) => 'zellous-delegation:' + session,
  grant: (session, grantee) => 'zellous-grant:' + session + ':' + grantee,
  revoke: (session, grantee) => 'zellous-revoke:' + session + ':' + grantee,
  guest: (session, key) => 'zellous-guest:' + session + ':' + key
}

export const newer = (a, b) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)

export function verified(event, verify = verifyEvent) {
  if (!event || !HEX64.test(event.pubkey || '') || !Number.isFinite(event.created_at)) return false
  try {
    return verify(structuredClone(event))
  } catch {
    return false
  }
}

export function newestPer(events, key) {
  const out = new Map()
  for (const event of events) {
    const k = key(event)
    if (!out.has(k) || newer(event, out.get(k))) out.set(k, event)
  }
  return [...out.values()]
}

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
