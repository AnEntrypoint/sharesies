import { createHash, createHmac, randomBytes } from 'node:crypto'
import { bech32 } from '@scure/base'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { nip44 } from 'nostr-tools'
import { CAPS, HEX64, KIND, MAX_DELEGATION_S, MAX_RELAYS, MIN_RELAYS, allowedRelay, contentOf, dTag, publicKeyOf, sign, tagOf, verified } from './events.js'

export const PAIR_PREFIX = 'zpair'
export const PAIR_TTL_S = 5 * 60
const CODE_VERSION = 1
const CODE_LIMIT = 2000
const WORDS = 6

export function encodePairCode({ nonce, user, expiry, relays }) {
  const when = Buffer.alloc(4)
  when.writeUInt32BE(expiry)
  const list = relays.flatMap((url) => {
    const bytes = Buffer.from(url)
    return [Buffer.from([bytes.length]), bytes]
  })
  const body = Buffer.concat([Buffer.from([CODE_VERSION]), nonce, Buffer.from(user, 'hex'), when, Buffer.from([relays.length]), ...list])
  return bech32.encode(PAIR_PREFIX, bech32.toWords(body), CODE_LIMIT)
}

export function parsePairCode(text, { now = Date.now } = {}) {
  let bytes
  try {
    const { prefix, words } = bech32.decode(String(text).trim().toLowerCase(), CODE_LIMIT)
    if (prefix !== PAIR_PREFIX) throw new Error('wrong prefix')
    bytes = Buffer.from(bech32.fromWords(words))
  } catch {
    throw new Error('this is not a pairing code; copy the whole zpair1... text from Zellous')
  }
  if (bytes.length < 54 || bytes[0] !== CODE_VERSION) throw new Error('unsupported pairing code version: make a new code in Zellous, and update sharesies if it is refused again')
  const nonce = bytes.subarray(1, 17)
  const user = bytes.subarray(17, 49).toString('hex')
  const expiry = bytes.readUInt32BE(49)
  const relays = []
  let at = 54
  for (let i = 0; i < bytes[53]; i++) {
    const length = bytes[at]
    relays.push(bytes.subarray(at + 1, at + 1 + length).toString())
    at += 1 + length
  }
  if (at !== bytes.length || relays.length < 1 || relays.length > 3 || !relays.every(allowedRelay)) {
    throw new Error('the pairing code names no usable relay: sharesies uses wss addresses only, so check the relays set in Zellous and make a new code')
  }
  const seconds = Math.floor(now() / 1000)
  if (expiry <= seconds) throw new Error('the pairing code has expired; make a new one in Zellous. If it was just made, check the clock of this computer')
  if (expiry > seconds + PAIR_TTL_S + 60) throw new Error('the pairing code lives longer than 5 minutes: check the clock of this computer, then make a new code in Zellous')
  return { nonce, user, expiry, relays }
}

export const pairId = (nonce) => createHash('sha256').update(nonce).digest('hex')

export function macInput(offer, user, expiry) {
  return JSON.stringify(['zellous-pair', 1, offer.host, offer.dht, offer.session, offer.cap, offer.label, offer.scopes, offer.port ?? null, user, expiry])
}

export const pairMac = (nonce, offer, user, expiry) => createHmac('sha256', nonce).update(macInput(offer, user, expiry)).digest('hex')

export function fingerprint(offer, user, expiry) {
  const digest = createHash('sha256').update(macInput(offer, user, expiry)).digest()
  const bits = BigInt('0x' + digest.toString('hex'))
  return Array.from({ length: WORDS }, (_, i) => wordlist[Number((bits >> BigInt(256 - 11 * (i + 1))) & 2047n)])
}

export const randomSessionId = () => randomBytes(32).toString('hex')

export const opensSealedAnswers = (events, code) => events.some((event) => {
  if (event.kind !== KIND || event.pubkey !== code.user || tagOf(event, 'd') !== dTag.pairOpens(pairId(code.nonce))) return false
  const content = contentOf(event)
  return content?.v === 1 && content.opens === 'nip44'
})

const sealedTo = (user, sessionKey, report) => nip44.v2.encrypt(JSON.stringify(report), nip44.v2.utils.getConversationKey(sessionKey, user))

export function createAnswer({ code, sessionKey, session, dht = '', cap, label, scopes, port, sandbox, sealed = false, now = Date.now }) {
  if (!CAPS[cap]) throw new Error('unknown capability ' + cap)
  const offer = { host: publicKeyOf(sessionKey), dht, session, cap, label, scopes, ...(port ? { port } : {}) }
  const report = { label, ...(sandbox ? { sandbox } : {}) }
  const { label: _, ...unnamed } = offer
  const told = sealed ? { ...unnamed, sealed: sealedTo(code.user, sessionKey, report) } : { ...offer, ...(sandbox ? { sandbox } : {}) }
  const event = sign(sessionKey, {
    createdAt: Math.floor(now() / 1000),
    tags: [['d', dTag.pair(pairId(code.nonce))], ['r', session], ['p', code.user], ['expiration', String(code.expiry)]],
    content: { v: 1, ...told, mac: pairMac(code.nonce, offer, code.user, code.expiry) }
  })
  return { event, offer, fingerprint: fingerprint(offer, code.user, code.expiry) }
}

export function checkDelegation(event, { owner, offer, pair, now = Date.now, verify }) {
  if (event?.kind !== KIND || event.pubkey !== owner) return { reason: 'not signed by the key in the pairing code' }
  if (!verified(event, verify)) return { reason: 'bad signature' }
  if (tagOf(event, 'd') !== dTag.delegation(offer.session)) return { reason: 'for another session' }
  const c = contentOf(event)
  const seconds = Math.floor(now() / 1000)
  if (!c || c.v !== 1) return { reason: 'unreadable' }
  if (c.host !== offer.host || c.session !== offer.session || c.dht !== offer.dht) return { reason: 'names another host' }
  if (c.cap !== offer.cap || c.port !== offer.port) return { reason: 'names another capability' }
  if (pair && c.pair !== pair) return { reason: 'for another pairing' }
  if (c.revoked) return { reason: 'revoked' }
  if (!Array.isArray(c.scopes) || !c.scopes.length || !c.scopes.every((s) => offer.scopes.includes(s))) return { reason: 'allows a scope this host did not offer' }
  if (!Number.isInteger(c.exp) || c.exp <= seconds) return { reason: 'expired' }
  if (c.exp > event.created_at + MAX_DELEGATION_S + 60) return { reason: 'lasts more than 24 hours' }
  if (typeof c.server !== 'string' || !HEX64.test(c.server.split(':')[0]) || typeof c.channel !== 'string') return { reason: 'names no server and channel' }
  const relays = Array.isArray(c.relays) ? [...new Set(c.relays.filter(allowedRelay))] : []
  if (relays.length < MIN_RELAYS || relays.length > MAX_RELAYS) return { reason: 'needs 3 to 8 relays' }
  const admins = Array.isArray(c.admins) ? c.admins.filter((a) => typeof a === 'string' && HEX64.test(a)) : []
  return {
    delegation: {
      owner, host: c.host, session: c.session, cap: c.cap, port: c.port, server: c.server, channel: c.channel,
      scopes: [...c.scopes], admins, relays, label: String(c.label ?? '').slice(0, 80), exp: c.exp, createdAt: event.created_at
    }
  }
}
