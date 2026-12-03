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
export const roomLabel = (hostKey) => 'sharesies-room-v2:' + hostKey

export async function proveInvite(seed, hostKey, guestKey) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(proofMessage(hostKey, guestKey))))
}

export async function roomForHost(hostKey) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(roomLabel(hostKey)))).slice(0, 32)
}
