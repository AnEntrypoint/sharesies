const INVITE = /^([0-9a-f]{64})\.([0-9a-f]{64})$/i

export function formatInvite(seed, hostKey) {
  return seed + '.' + hostKey
}

export function parseInvite(text) {
  const match = INVITE.exec(String(text || '').trim())
  return match ? { seed: match[1].toLowerCase(), hostKey: match[2].toLowerCase() } : null
}

const encoder = new TextEncoder()
const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')

export const proofMessage = (hostKey, guestKey) => 'sharesies-auth-v1:' + hostKey + ':' + guestKey
export const presenceMessage = (hostKey, guestKey) => 'sharesies-presence-v1:' + hostKey + ':' + guestKey
export const roomLabel = (hostKey) => 'sharesies-room-v2:' + hostKey

async function signedBy(seed, message) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)))
}

export const proveInvite = (seed, hostKey, guestKey) => signedBy(seed, proofMessage(hostKey, guestKey))

const GUEST_NAME = 'guest v1.'
const PROOF = /^[0-9a-f]{64}$/

export const guestName = async (seed, hostKey, guestKey) => GUEST_NAME + await signedBy(seed, presenceMessage(hostKey, guestKey))

export function proofInName(name) {
  if (typeof name !== 'string' || !name.startsWith(GUEST_NAME)) return null
  const proof = name.slice(GUEST_NAME.length)
  return PROOF.test(proof) ? proof : null
}

export async function roomForHost(hostKey) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(roomLabel(hostKey)))).slice(0, 32)
}
