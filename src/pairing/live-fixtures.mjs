import { randomBytes } from 'node:crypto'
import { nip44 } from 'nostr-tools'
import { pairOpensFor } from 'wireweave/capabilities'
import { createRtcTransport } from '../rtc-node.js'
import { restrictPeers } from '../rtc-peers.js'
import { roomForHost } from '../invite.js'
import { FRAME, encodeFrame, decodeFrame, decodeText } from '../rtc-protocol.js'
import { encodePairCode, pairId } from './pairing.js'
import { KIND, contentOf, dTag, sign } from './events.js'
import { createRelaySet } from './relays.js'

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function until(check, what, ms = 30000) {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await pause(50)
  }
}

export async function browser(w, urls, scopes, { opens = true, lasts = 3600 } = {}) {
  const relays = createRelaySet(urls)
  const nonce = randomBytes(16)
  const expiry = w.seconds(300)
  const code = encodePairCode({ nonce, user: w.owner.pubkey, expiry, relays: urls.slice(0, 1) })
  if (opens) {
    const said = sign(w.owner.secret, pairOpensFor({ pairing: { id: pairId(nonce), expiry }, now: Date.now() }))
    relays.publish(said)
    await until(async () => (await relays.lookup([{ ids: [said.id] }], 500)) && relays.events().some((event) => event.id === said.id), 'the page to say it opens sealed answers')
  }
  const sharer = async () => {
    let offer = null
    await until(async () => {
      await relays.probe([{ kinds: [KIND] }], 500)
      const event = relays.events().find((e) => e.tags.some((t) => t[1] === dTag.pair(pairId(nonce))))
      offer = event && contentOf(event)
      return offer
    }, 'the pairing answer')
    const { mac, v, sealed, sandbox, ...told } = offer
    const report = sealed ? JSON.parse(nip44.v2.decrypt(sealed, nip44.v2.utils.getConversationKey(w.owner.secret, told.host))) : null
    const fields = report ? { ...told, label: report.label } : told
    w.session = fields.session
    w.host = fields.host
    const publish = (who, d, content) => relays.publish(sign(who.secret, { tags: [['d', d], ['s', w.server], ['r', fields.session]], content }))
    publish(w.owner, dTag.delegation(fields.session), { v: 1, ...fields, server: w.server, channel: 'general', admins: [w.admin.pubkey], relays: urls, pair: pairId(nonce), exp: w.seconds(lasts), revoked: false })
    relays.publish(sign(w.owner.secret, { tags: [['d', 'zellous-roles:' + w.server], ['s', w.server]], content: { admins: [w.admin.pubkey], mods: [] } }))
    return {
      grant(who, scope) {
        publish(w.owner, dTag.grant(fields.session, who.pubkey), { v: 1, cap: fields.cap, scope, target: { user: who.pubkey }, host: fields.host, session: fields.session, exp: w.seconds(600), nonce: 'n', revoked: false, ...(fields.port ? { port: fields.port } : {}) })
      },
      kick(who) {
        publish(w.admin, dTag.revoke(fields.session, who.pubkey), { kind: 'kick', revoked: true })
      }
    }
  }
  return { code, sharer, relays }
}

export async function zellousGuest(w, who, urls, { sealing = true, signalingSeed, arrange = () => {} } = {}) {
  const { session, relayPool, auth } = await createRtcTransport({ relays: urls, iceServers: [], sealing, signalingSeed })
  restrictPeers(session, (peer) => peer === w.host)
  arrange(session)
  const seen = { output: '', roles: [], notices: [], views: [], forward: [] }
  const pass = w.guestSession(who, { of: w.session })
  session.addEventListener('data', (e) => {
    const frame = decodeFrame(e.detail.data)
    if (!frame || e.detail.peerPubkey !== w.host) return
    if (frame.type === FRAME.CHALLENGE) session.send(w.host, encodeFrame(FRAME.AUTH, w.answer(pass, JSON.parse(decodeText(frame.payload)), auth.pubkey, { host: w.host, of: w.session })))
    if (frame.type === FRAME.STDOUT) seen.output += decodeText(frame.payload)
    if (frame.type === FRAME.ROLE) seen.roles.push(decodeText(frame.payload))
    if (frame.type === FRAME.NOTICE) seen.notices.push(decodeText(frame.payload))
    if (frame.type === FRAME.WATCHERS) seen.views.push(JSON.parse(decodeText(frame.payload)))
    if (frame.type === FRAME.FORWARD) seen.forward.push(frame.payload)
  })
  await session.connect(await roomForHost(w.host), { displayName: 'guest' })
  return {
    seen,
    send: (type, payload) => session.send(w.host, encodeFrame(type, payload)),
    async close() {
      await session.disconnect().catch(() => {})
      relayPool.disconnect()
    }
  }
}
