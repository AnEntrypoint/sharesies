import { generateSecretKey, nip19 } from 'nostr-tools'
import { KIND, contentOf, dTag } from './events.js'
import { checkDelegation, createAnswer, opensSealedAnswers, pairId, parsePairCode, randomSessionId } from './pairing.js'
import { createRelaySet } from './relays.js'
import { createSharedSockets } from './shared-sockets.js'
import { HINT_COMMAND } from '../version.js'
import { plainText } from 'wireweave/terminal-filter'

const RETRY_MS = 2000
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function nameOf(relays, pubkey) {
  const event = relays.events().filter((e) => e.kind === 0 && e.pubkey === pubkey).sort((a, b) => b.created_at - a.created_at)[0]
  const c = event && contentOf(event)
  const name = c && (c.display_name || c.name)
  return typeof name === 'string' ? plainText(name).slice(0, 40) : ''
}

export async function profileName(relays, pubkey) {
  await relays.lookup([{ kinds: [0], authors: [pubkey], limit: 5 }], 4000)
  return nameOf(relays, pubkey)
}

const FIRST_ANSWER_MS = [4000, 8000]
export const NO_SIGNATURE = ' before the pairing code expired: make a new code in Zellous, and confirm and sign there within five minutes of making it'

export function stayAwake() {
  const held = setInterval(() => {}, 60000)
  return () => clearInterval(held)
}

export async function meetUser(relays, code, also = []) {
  for (const timeoutMs of FIRST_ANSWER_MS) {
    if (await relays.lookup([{ kinds: [0], authors: [code.user], limit: 5 }, ...also], timeoutMs)) return nameOf(relays, code.user)
  }
  throw new Error('nothing was paired: none of the relays in the pairing code answered (' + code.relays.join(' ') + '). Check that this computer is online and may reach them with: ' + HINT_COMMAND + ' doctor --relay ' + code.relays[0] + ' . Then make a new code in Zellous')
}

export async function pairHost({ code: text, cap, label, scopes, port, dht = '', sandbox, confirm, print = () => {}, now = Date.now, retryMs = RETRY_MS, WebSocketImpl }) {
  const code = parsePairCode(text, { now })
  if (typeof confirm !== 'function') throw new Error('pairing needs a confirmation at this machine')
  const sockets = createSharedSockets(WebSocketImpl)
  const found = createRelaySet(code.relays, { WebSocketImpl: sockets })
  const release = stayAwake()
  try {
    const opening = { kinds: [KIND], authors: [code.user], '#d': [dTag.pairOpens(pairId(code.nonce))], limit: 5 }
    const who = { pubkey: code.user, npub: nip19.npubEncode(code.user), name: await meetUser(found, code, [opening]), cap, label, scopes, port, sandbox }
    if ((await confirm(who)) !== true) throw new Error('pairing refused at this machine')
    const sessionKey = generateSecretKey()
    const session = randomSessionId()
    const answer = createAnswer({ code, sessionKey, session, dht, cap, label, scopes, port, sandbox, sealed: opensSealedAnswers(found.events(), code), now })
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
    throw new Error('no signed delegation arrived' + NO_SIGNATURE)
  } finally {
    release()
    found.close()
  }
}
