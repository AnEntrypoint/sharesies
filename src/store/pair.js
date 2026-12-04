import { createHash, createHmac } from 'node:crypto'
import { generateSecretKey, nip19, verifyEvent } from 'nostr-tools'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { policy } from 'wireweave'
import { parsePairCode, pairId } from '../zellous/pairing.js'
import { createRelaySet } from '../zellous/relays.js'
import { profileName } from '../zellous/pair.js'
import { KIND, SKEW_S, contentOf, dTag, publicKeyOf, sign, tagOf } from '../zellous/events.js'
import { storeGrantFilter } from './grant.js'

const RETRY_MS = 2000
const WORDS = 6
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const storeMacInput = ({ host, name }, user, expiry) => JSON.stringify(['zellous-store-pair', 1, host, name, user, expiry])

export function storeFingerprint(offer, user, expiry) {
  const bits = BigInt('0x' + createHash('sha256').update(storeMacInput(offer, user, expiry)).digest('hex'))
  return Array.from({ length: WORDS }, (_, i) => wordlist[Number((bits >> BigInt(256 - 11 * (i + 1))) & 2047n)])
}

export function storeAnswer({ key, name, code, now = Date.now }) {
  const host = publicKeyOf(key)
  const mac = createHmac('sha256', code.nonce).update(storeMacInput({ host, name }, code.user, code.expiry)).digest('hex')
  const event = sign(key, {
    createdAt: Math.floor(now() / 1000),
    tags: [['d', dTag.pair(pairId(code.nonce))], ['p', code.user], ['r', host], ['expiration', String(code.expiry)]],
    content: { v: 1, cap: 'store', host, name, mac }
  })
  return { event, fingerprint: storeFingerprint({ host, name }, code.user, code.expiry) }
}

export function storeSummary(who) {
  return [
    'This pairing code belongs to the Zellous browser of:',
    '  ' + who.npub,
    '  published name: ' + (who.name || '(none)'),
    'That person decides which channels this store serves, who may add files and how much.',
    'You keep on this computer whatever members deposit, and you answer for it.',
    'Whoever connects shows this computer their network address. You can see who deposited what.',
    'Run this only with a code you made yourself.'
  ].join('\n')
}

export async function pairStore({ code: text, name, key = generateSecretKey(), confirm, print = () => {}, now = Date.now, retryMs = RETRY_MS, WebSocketImpl }) {
  const code = parsePairCode(text, { now })
  const refused = policy.botNameRefusal(name)
  if (refused) throw new Error(refused.replace('A bot name', 'A store name'))
  if (typeof confirm !== 'function') throw new Error('pairing needs a confirmation at this machine')
  const store = publicKeyOf(key)
  if (store === code.user) throw new Error('a store needs a key of its own')
  const relays = createRelaySet(code.relays, { WebSocketImpl })
  try {
    const who = { pubkey: code.user, npub: nip19.npubEncode(code.user), name: await profileName(relays, code.user) }
    if ((await confirm(who)) !== true) throw new Error('pairing refused at this machine')
    const started = Math.floor(now() / 1000)
    const answer = storeAnswer({ key, name, code, now })
    relays.publish(answer.event)
    print('Fingerprint: ' + answer.fingerprint.join(' '))
    print('Confirm in Zellous only if it shows the same six words.')
    while (now() < code.expiry * 1000) {
      await relays.probe([storeGrantFilter(store)], retryMs)
      for (const event of relays.events()) {
        const server = tagOf(event, 's')
        if (event.kind !== KIND || event.pubkey !== code.user || event.created_at < started - SKEW_S) continue
        if (tagOf(event, 'r') !== store || !server || !verifyEvent(structuredClone(event)) || contentOf(event)?.revoked !== false) continue
        return { key, server, admin: code.user, relays: code.relays }
      }
      await pause(retryMs)
    }
    throw new Error('no signed grant arrived before the pairing code expired')
  } finally {
    relays.close()
  }
}
