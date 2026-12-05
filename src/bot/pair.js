import { generateSecretKey, nip19, verifyEvent } from 'nostr-tools'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { botPairing, policy } from 'wireweave'
import { parsePairCode, pairId } from '../zellous/pairing.js'
import { createRelaySet } from '../zellous/relays.js'
import { NO_SIGNATURE, meetUser, stayAwake } from '../zellous/pair.js'
import { contentOf, publicKeyOf, sign, tagOf } from '../zellous/events.js'
import { grantFilter } from './policy.js'

const RETRY_MS = 2000
const CLOCK_SLACK_S = 60
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function botSummary(who) {
  return [
    'This pairing code belongs to the Zellous browser of:',
    '  ' + who.npub,
    '  published name: ' + (who.name || '(none)'),
    'That person decides where this bot may post. Whoever can call its webhooks can post as it.',
    'Run this only with a code you made yourself.'
  ].join('\n')
}

export async function pairBot({ code: text, name, key = generateSecretKey(), confirm, print = () => {}, now = Date.now, retryMs = RETRY_MS, WebSocketImpl }) {
  const code = parsePairCode(text, { now })
  const refused = policy.botNameRefusal(name)
  if (refused) throw new Error(refused)
  if (typeof confirm !== 'function') throw new Error('pairing needs a confirmation at this machine')
  const bot = publicKeyOf(key)
  if (bot === code.user) throw new Error('a bot needs a key of its own')
  const relays = createRelaySet(code.relays, { WebSocketImpl })
  const release = stayAwake()
  try {
    const who = { pubkey: code.user, npub: nip19.npubEncode(code.user), name: await meetUser(relays, code) }
    if ((await confirm(who)) !== true) throw new Error('pairing refused at this machine')
    const started = Math.floor(now() / 1000)
    const template = await botPairing.botPairAnswer({ host: bot, name, nonce: code.nonce, user: code.user, expiry: code.expiry, id: pairId(code.nonce), now: now() })
    relays.publish(sign(key, { kind: template.kind, createdAt: template.created_at, tags: template.tags, content: template.content }))
    print('Fingerprint: ' + (await botPairing.botFingerprint({ host: bot, name }, code.user, code.expiry, wordlist)).join(' '))
    print('Confirm in Zellous only if it shows the same six words.')
    while (now() < code.expiry * 1000) {
      await relays.probe([grantFilter(bot)], retryMs)
      for (const event of relays.events()) {
        const server = tagOf(event, 's')
        if (event.kind !== 30078 || event.pubkey !== code.user || event.created_at < started - CLOCK_SLACK_S) continue
        if (tagOf(event, 'r') !== bot || !server || !verifyEvent(structuredClone(event)) || contentOf(event)?.revoked !== false) continue
        return { key, server, admin: code.user, relays: code.relays, grant: event }
      }
      await pause(retryMs)
    }
    throw new Error('no signed grant arrived' + NO_SIGNATURE)
  } finally {
    release()
    relays.close()
  }
}
