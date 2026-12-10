import { test } from 'node:test'
import assert from 'node:assert/strict'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, nip44, verifyEvent } from 'nostr-tools'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { createPairing, delegationFor, pairFilters, pairOpensFor, readPairAnswer } from 'wireweave/capabilities'
import { createRtcTransport } from '../rtc-node.js'
import { restrictPeers } from '../rtc-peers.js'
import { LIMITS } from '../limits.js'
import { createRelaySet } from './relays.js'
import { pairHost } from './pair.js'
import { person, startRelays } from './fixtures.mjs'
import { until } from './live-fixtures.mjs'

const REPORT = { active: true, kind: 'bwrap', witnessed: true, shell: false, dangerConfirmed: false }

async function pagePairing(t, { opens }) {
  const net = await startRelays()
  t.after(() => net.close())
  const user = person()
  const relays = createRelaySet(net.urls)
  t.after(() => relays.close())
  const pairing = await createPairing({ user: user.pubkey, relays: net.urls.slice(0, 1), now: Date.now(), encodeBytes: nip19.encodeBytes })
  const say = async (who, template) => {
    const event = finalizeEvent(template, who.secret)
    relays.publish(event)
    await until(() => net.relays.some((relay) => relay.events.some((held) => held.id === event.id)), 'a relay to take an event')
  }
  if (opens) await say(opens === true ? user : opens, pairOpensFor({ pairing, now: Date.now() }))
  const printed = []
  const paired = pairHost({ code: pairing.code, cap: 'terminal', label: 'htop', scopes: ['view'], sandbox: REPORT, confirm: async () => true, print: (line) => printed.push(line), retryMs: 300 })
  let event = null
  await until(async () => {
    await relays.probe(pairFilters(pairing), 500)
    event = relays.events().find((one) => one.pubkey !== user.pubkey && one.content.includes('"mac"'))
    return event
  }, 'the answer of the program')
  const open = async (from, box) => nip44.v2.decrypt(box, nip44.v2.utils.getConversationKey(user.secret, from))
  const read = await readPairAnswer(event, pairing, { now: Date.now(), verify: verifyEvent, words: wordlist, open })
  assert.equal(read.reason, 'ok')
  await say(user, delegationFor({ answer: read.answer, pairing, server: user.pubkey + ':srv', channel: 'general', scopes: ['view'], admins: [], relays: net.urls, exp: Math.floor(Date.now() / 1000) + 600, now: Date.now() }))
  const result = await paired
  t.after(() => result.relays.close())
  return { clear: JSON.parse(event.content), read: read.answer, printed, result }
}

test('sig-pair-sealed: a page that says it opens sealed answers is told the program name and sandbox report, and no relay is', { timeout: 30000 }, async (t) => {
  const { clear, read, printed, result } = await pagePairing(t, { opens: true })
  assert.deepEqual(['label', 'sandbox'].filter((key) => key in clear), [])
  assert.deepEqual([read.offer.label, read.sandbox], ['htop', REPORT])
  assert.ok(printed.join('\n').includes(read.fingerprint.join(' ')), 'both ends show the same six words')
  assert.equal(result.delegation.label, 'htop')
})

for (const [name, opens] of [['a page that says nothing', false], ['someone else says it for the page', person()]]) {
  test('sig-pair-clear: when ' + name + ', the answer is in clear as before', { timeout: 30000 }, async (t) => {
    const { clear } = await pagePairing(t, { opens })
    assert.deepEqual([clear.label, clear.sandbox, 'sealed' in clear], ['htop', REPORT, false])
  })
}

async function room(t, ends) {
  const net = await startRelays(1)
  t.after(() => net.close())
  const made = []
  for (const { sealing = true } of ends) {
    const end = await createRtcTransport({ relays: net.urls, iceServers: [], sealing })
    t.after(async () => {
      await end.session.disconnect().catch(() => {})
      end.relayPool.disconnect()
    })
    made.push(end)
  }
  const [host, guest] = made
  restrictPeers(host.session, () => true)
  restrictPeers(guest.session, (peer) => peer === host.auth.pubkey)
  const heard = []
  host.session.addEventListener('data', (e) => heard.push(new TextDecoder().decode(e.detail.data)))
  const meet = async () => {
    const began = Date.now()
    await host.session.connect('sealed-room', { displayName: 'host' })
    await guest.session.connect('sealed-room', { displayName: 'guest' })
    await until(() => guest.session.peers.get(host.auth.pubkey)?.dc?.readyState === 'open', 'the two to connect', 20000)
    guest.session.send(host.auth.pubkey, new TextEncoder().encode('across'))
    await until(() => heard.includes('across'), 'the host to hear the guest', 5000)
    return Date.now() - began
  }
  return { net, host, guest, meet }
}

for (const [name, ends] of [['both ends seal', [{}, {}]], ['only the host can', [{}, { sealing: false }]], ['only the guest can', [{ sealing: false }, {}]]]) {
  test('sig-mixed: the two connect when ' + name, { timeout: 40000 }, async (t) => {
    const { net, meet } = await room(t, ends)
    await meet()
    const clear = net.relays[0].events.filter((e) => e.content.includes('candidate:'))
    assert.equal(clear.length === 0, ends.every((end) => end.sealing !== false), clear.length + ' clear candidates')
  })
}

const sealedFrom = (pubkey, box) => ({ pubkey, content: JSON.stringify({ v: 1, enc: 'nip44', box }) })
const opened = (session) => Promise.all([...session.inbox.values()])

test('sig-admitted: nothing of a peer the host does not admit is opened', { timeout: 20000 }, async (t) => {
  const end = await createRtcTransport({ relays: ['ws://127.0.0.1:1'], iceServers: [] })
  t.after(() => end.relayPool.disconnect())
  const asked = []
  const open = end.session.seal.open
  end.session.seal.open = (peer, box) => {
    asked.push(peer)
    return open(peer, box)
  }
  const [welcome, unwelcome] = [getPublicKey(generateSecretKey()), getPublicKey(generateSecretKey())]
  restrictPeers(end.session, (peer) => peer === welcome)
  end.session._handleSignal(sealedFrom(unwelcome, 'not-a-box'))
  end.session._handleSignal(sealedFrom(welcome, 'not-a-box'))
  await opened(end.session)
  assert.deepEqual(asked, [welcome])
  assert.equal(end.session.peers.size, 0)
})

test('sig-strangers: of a thousand new senders only a few are opened, nothing is created, and a guest still connects', { timeout: 60000 }, async (t) => {
  const { host, meet } = await room(t, [{}, {}])
  let opens = 0
  const open = host.session.seal.open
  host.session.seal.open = (peer, box) => {
    opens += 1
    return open(peer, box)
  }
  const strangers = Array.from({ length: 1000 }, () => getPublicKey(generateSecretKey()))
  const box = nip44.v2.encrypt('{}', nip44.v2.utils.getConversationKey(generateSecretKey(), host.auth.pubkey))
  const began = Date.now()
  for (const stranger of strangers) host.session._handleSignal(sealedFrom(stranger, box))
  const offered = (Date.now() - began) / 1000
  await opened(host.session)
  const spent = Date.now() - began
  const most = LIMITS.newSealerBurst + Math.ceil(offered * LIMITS.newSealersPerSecond)
  assert.ok(opens >= LIMITS.newSealerBurst && opens <= most, opens + ' opened, at most ' + most)
  assert.equal(host.session.peers.size, 0)
  const joined = await meet()
  t.diagnostic(opens + ' of a thousand opened in ' + spent + ' ms; the guest then connected in ' + joined + ' ms')
})
