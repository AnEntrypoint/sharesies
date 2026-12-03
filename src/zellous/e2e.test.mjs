import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import createTestnet from 'hyperdht/testnet.js'
import { nip44 } from 'nostr-tools'
import { runServer } from '../server.js'
import { createRtcTransport } from '../rtc-node.js'
import { restrictPeers } from '../rtc-peers.js'
import { roomForHost } from '../invite.js'
import { FRAME, encodeFrame, decodeFrame, decodeText } from '../rtc-protocol.js'
import { encodePairCode, pairId } from './pairing.js'
import { KIND, AUDIT_KIND, contentOf, dTag, sign } from './events.js'
import { createRelaySet } from './relays.js'
import { createWorld, startRelays } from './fixtures.mjs'

const posix = { skip: process.platform === 'win32', timeout: 120000 }
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(check, what, ms = 30000) {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await pause(50)
  }
}

async function browser(w, urls, scopes) {
  const relays = createRelaySet(urls)
  const nonce = randomBytes(16)
  const expiry = w.seconds(300)
  const code = encodePairCode({ nonce, user: w.owner.pubkey, expiry, relays: urls.slice(0, 1) })
  const sharer = async () => {
    let offer = null
    await until(async () => {
      await relays.probe([{ kinds: [KIND] }], 500)
      const event = relays.events().find((e) => e.tags.some((t) => t[1] === dTag.pair(pairId(nonce))))
      offer = event && contentOf(event)
      return offer
    }, 'the pairing answer')
    const { mac, v, ...fields } = offer
    w.session = fields.session
    w.host = fields.host
    const publish = (who, d, content) => relays.publish(sign(who.secret, { tags: [['d', d], ['s', w.server], ['r', fields.session]], content }))
    publish(w.owner, dTag.delegation(fields.session), { v: 1, ...fields, server: w.server, channel: 'general', admins: [w.admin.pubkey], relays: urls, pair: pairId(nonce), exp: w.seconds(3600), revoked: false })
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

export async function zellousGuest(w, who, urls) {
  const { session, relayPool, auth } = await createRtcTransport({ relays: urls, iceServers: [] })
  restrictPeers(session, (peer) => peer === w.host)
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

test('zellous-terminal: pairing, signed grants, a forced viewer frame, input after consent, an admin kick and the signed log, with a real PTY', posix, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-zellous-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const asked = []
  const starting = runServer({ command: 'sh', input: true, dangerShell: true, pair: page.code, confirmPairing: async () => true, confirmInput: async ({ subject }) => asked.push(subject) > 0, zellousTiming: { evaluateMs: 200, probeMs: 1000 }, localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], auditLog: path.join(dir, 'audit.log') })
  const sharer = await page.sharer()
  const host = await starting
  const open = []
  try {
    assert.equal(host.invites.length, 0)
    sharer.grant(w.guest, 'view')
    sharer.grant(w.other, 'input')
    await pause(500)

    const viewer = await zellousGuest(w, w.guest, net.urls)
    open.push(viewer)
    await until(() => viewer.seen.roles[0] === 'view', 'viewer admitted', 25000).catch((err) => {
      console.log('DEBUG', host.webHostKey === w.host, host.zellous?.health(), JSON.stringify(viewer.seen), fs.readFileSync(path.join(dir, 'audit.log'), 'utf8'))
      throw err
    })
    viewer.send(FRAME.STDIN, 'echo FORCED_$((3+3))\n')

    const typist = await zellousGuest(w, w.other, net.urls)
    open.push(typist)
    await until(() => typist.seen.roles.includes('input'), 'typist given input', 60000)
    assert.deepEqual(asked, [w.other.pubkey])
    typist.send(FRAME.STDIN, 'echo TYPED_$((4+4))\n')
    await until(() => viewer.seen.output.includes('TYPED_8'), 'shared output')
    assert.doesNotMatch(viewer.seen.output, /FORCED_6/)
    await until(() => viewer.seen.views.at(-1)?.watchers.length === 2, 'watcher list')

    sharer.kick(w.guest)
    await until(() => viewer.seen.notices.length, 'kick notice', 5000)
    await until(() => host.clients().length === 1, 'viewer gone', 5000)
    const before = viewer.seen.output.length
    typist.send(FRAME.STDIN, 'echo AFTER_$((5+5))\n')
    await until(() => typist.seen.output.includes('AFTER_10'), 'output after kick')
    assert.equal(viewer.seen.output.length, before)

    await until(async () => {
      await page.relays.probe([{ kinds: [AUDIT_KIND] }], 500)
      return page.relays.events().filter((e) => e.kind === AUDIT_KIND).length >= 5
    }, 'signed audit events')
    const key = nip44.getConversationKey(w.owner.secret, w.host)
    const records = page.relays.events().filter((e) => e.kind === AUDIT_KIND).map((e) => JSON.parse(nip44.decrypt(JSON.parse(e.content).to[w.owner.pubkey], key)))
    for (const type of ['share-start', 'join', 'input-enabled', 'revoke', 'leave']) assert.ok(records.some((r) => r.type === type), type)
    assert.doesNotMatch(JSON.stringify(records), /TYPED_/)
    assert.doesNotMatch(JSON.stringify(net.relays[0].events), /TYPED_/)
  } finally {
    for (const guest of open) await guest.close()
    await host.stop()
  }
})

export { browser, until, pause }
