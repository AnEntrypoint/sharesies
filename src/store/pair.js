import { generateSecretKey, nip19, verifyEvent } from 'nostr-tools'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { policy, storePairing } from 'wireweave'
import { parsePairCode, pairId } from '../pairing/pairing.js'
import { createRelaySet } from '../pairing/relays.js'
import { NO_SIGNATURE, meetUser, stayAwake } from '../pairing/pair.js'
import { KIND, SKEW_S, contentOf, publicKeyOf, sign, tagOf } from '../pairing/events.js'
import { storeGrantFilter } from './grant.js'

const RETRY_MS = 2000
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function storeAnswer({ key, name, code, now = Date.now }) {
  const host = publicKeyOf(key)
  const template = await storePairing.storePairAnswer({ host, name, nonce: code.nonce, user: code.user, expiry: code.expiry, id: pairId(code.nonce), now: now() })
  const event = sign(key, { kind: template.kind, createdAt: template.created_at, tags: template.tags, content: template.content })
  return { event, fingerprint: await storePairing.storeFingerprint({ host, name }, code.user, code.expiry, wordlist) }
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
  const refused = policy.storeNameRefusal(name)
  if (refused) throw new Error(refused)
  if (typeof confirm !== 'function') throw new Error('pairing needs a confirmation at this machine')
  const store = publicKeyOf(key)
  if (store === code.user) throw new Error('a store needs a key of its own')
  const relays = createRelaySet(code.relays, { WebSocketImpl })
  const release = stayAwake()
  try {
    const who = { pubkey: code.user, npub: nip19.npubEncode(code.user), name: await meetUser(relays, code) }
    if ((await confirm(who)) !== true) throw new Error('pairing refused at this machine')
    const started = Math.floor(now() / 1000)
    const answer = await storeAnswer({ key, name, code, now })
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
    throw new Error('no signed grant arrived' + NO_SIGNATURE)
  } finally {
    release()
    relays.close()
  }
}
