import { generateSecretKey, nip19 } from 'nostr-tools'
import { KIND, contentOf } from './events.js'
import { checkDelegation, createAnswer, pairId, parsePairCode, randomSessionId } from './pairing.js'
import { createRelaySet } from './relays.js'
import { createSharedSockets } from './shared-sockets.js'
import { plainText } from 'wireweave/terminal-filter'

const RETRY_MS = 2000
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function profileName(relays, pubkey) {
  await relays.lookup([{ kinds: [0], authors: [pubkey], limit: 5 }], 4000)
  const event = relays.events().filter((e) => e.kind === 0 && e.pubkey === pubkey).sort((a, b) => b.created_at - a.created_at)[0]
  const c = event && contentOf(event)
  const name = c && (c.display_name || c.name)
  return typeof name === 'string' ? plainText(name).slice(0, 40) : ''
}

export async function pairHost({ code: text, cap, label, scopes, port, dht = '', sandbox, confirm, print = () => {}, now = Date.now, retryMs = RETRY_MS, WebSocketImpl }) {
  const code = parsePairCode(text, { now })
  if (typeof confirm !== 'function') throw new Error('pairing needs a confirmation at this machine')
  const sockets = createSharedSockets(WebSocketImpl)
  const found = createRelaySet(code.relays, { WebSocketImpl: sockets })
  try {
    const who = { pubkey: code.user, npub: nip19.npubEncode(code.user), name: await profileName(found, code.user), cap, label, scopes, port, sandbox }
    if ((await confirm(who)) !== true) throw new Error('pairing refused at this machine')
    const sessionKey = generateSecretKey()
    const session = randomSessionId()
    const answer = createAnswer({ code, sessionKey, session, dht, cap, label, scopes, port, sandbox, now })
    found.publish(answer.event)
    print('Fingerprint: ' + answer.fingerprint.join(' '))
    print('Confirm in Zellous only if it shows the same six words.')
    const pair = pairId(code.nonce)
    while (now() < code.expiry * 1000) {
      await found.probe([{ kinds: [KIND], authors: [code.user], '#r': [session], limit: 20 }], retryMs)
      for (const event of found.events()) {
        const checked = checkDelegation(event, { owner: code.user, offer: answer.offer, pair, now })
        if (!checked.delegation) continue
        const relays = createRelaySet(checked.delegation.relays, { WebSocketImpl: sockets })
        relays.add(event)
        return { delegation: checked.delegation, delegationEvent: event, sessionKey, relays, sockets }
      }
      await pause(retryMs)
    }
    throw new Error('no signed delegation arrived before the pairing code expired')
  } finally {
    found.close()
  }
}
