import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import * as nostrTools from 'nostr-tools'
import { finalizeEvent, generateSecretKey, getPublicKey, nip44 } from 'nostr-tools'
import * as xstate from 'xstate'
import { createFSM, createTerminalGuest } from 'wireweave'
import { WebSocket } from 'ws'
import { createHostLink } from '../../web/src/host-link.js'
import { guestName, parseInvite, roomForHost } from '../../src/invite.js'
import { createRtcTransport } from '../../src/rtc-node.js'
import { connectToHostOnly } from '../../src/rtc-peers.js'
import { runServer } from '../../src/server.js'
import { sign } from '../../src/zellous/events.js'
import { createWorld, startRelays } from '../../src/zellous/fixtures.mjs'
import { browser, zellousGuest } from '../../src/zellous/live-fixtures.mjs'

const ROUNDS = [['none', 0], ['sealed', 50], ['sealed', 100], ['presence', 1], ['presence', 5], ['presence', 10], ['presence', 30], ['paired presence', 10], ['paired claims', 10], ['paired claims', 30]]
const GUESTS = 5
const JOIN_MS = 30000
const WARM_MS = 20000
const BOUNDS = [['presence', 10], ['paired presence', 10]]
const BOUND_MS = 3000
const self = fileURLToPath(import.meta.url)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const opened = (url) => new Promise((resolve) => {
  const socket = new WebSocket(url)
  socket.once('open', () => resolve(socket))
})

async function relaying() {
  console.log((await startRelays(3)).urls.join(' '))
}

async function flooding([url, kind, rate, hostKey, roomId, room, ns]) {
  const socket = await opened(url)
  const box = nip44.v2.encrypt('{}', nip44.v2.utils.getConversationKey(generateSecretKey(), hostKey))
  const began = Date.now()
  let sent = 0
  for (;;) {
    while (sent < ((Date.now() - began) / 1000) * Number(rate)) {
      const secret = generateSecretKey()
      const claim = kind === 'paired claims' ? { claim: { v: 1, box: nip44.v2.encrypt('{}', randomBytes(32)) } } : {}
      const d = kind === 'sealed' ? 'wireweave-data-rtc:' + roomId + ':' + getPublicKey(secret) + ':' + hostKey + ':' + randomBytes(8).toString('hex') : 'wireweave-data:' + roomId
      const tags = kind === 'sealed' ? [['d', d], ['p', hostKey], ['r', roomId]] : [['d', d], ['action', 'join'], ['room', room], ['ns', ns]]
      const content = kind === 'sealed' ? { v: 1, enc: 'nip44', box } : { action: 'join', name: 'guest v1.' + randomBytes(32).toString('hex'), room, ts: Date.now(), since: Date.now(), seals: 1, ...claim }
      socket.send(JSON.stringify(['EVENT', finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: JSON.stringify(content) }, secret)]))
      sent += 1
      if (sent % 10 === 0) console.log(sent + ' sent, ' + Math.round(sent / ((Date.now() - began) / 1000)) + ' a second')
    }
    await wait(5)
  }
}

const own = (args) => spawn(process.execPath, [self, ...args], { stdio: ['ignore', 'pipe', 'inherit'] })

function presenceOf(socket, hostKey) {
  return new Promise((resolve) => {
    socket.on('message', (data) => {
      const [verb, , event] = JSON.parse(String(data))
      if (verb === 'EVENT' && event.tags.some((tag) => tag[0] === 'room')) resolve(event)
    })
    socket.send(JSON.stringify(['REQ', 'w', { kinds: [30078], authors: [hostKey] }]))
  })
}

async function guest(url, invite, proven) {
  const { session, relayPool, auth } = await createRtcTransport({ relays: [url], iceServers: [] })
  connectToHostOnly(session, invite.hostKey)
  const roles = []
  createHostLink({ session, invite, guestKey: auth.pubkey, onOutput() {}, onRole: (role) => roles.push(role), onResize() {}, onExit() {}, onNotice() {} })
  const began = Date.now()
  await session.connect(await roomForHost(invite.hostKey), { displayName: proven ? await guestName(invite.seed, invite.hostKey, auth.pubkey) : 'guest' })
  while (!roles.length && Date.now() - began < JOIN_MS) await wait(25)
  const took = roles.length ? Date.now() - began : null
  await session.disconnect().catch(() => {})
  relayPool.disconnect()
  return took
}

async function shareByInvite(testnet, [url], log) {
  const host = await runServer({ command: 'cat', web: true, localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], relays: [url], auditLog: log })
  const invite = parseInvite(host.invites[0].webUrl.split('#')[1])
  return { host, key: invite.hostKey, close() {}, proven: () => guest(url, invite, true), unproven: () => guest(url, invite, false) }
}

async function claimed(w, urls) {
  const joining = createTerminalGuest({ delegation: { host: w.host, session: w.session, server: w.server, cap: 'terminal', relays: urls, exp: w.seconds(3600) }, nostrTools, xstate, fsm: createFSM(xstate), sign: async (t) => sign(w.guest.secret, { kind: t.kind, createdAt: t.created_at, tags: t.tags, content: t.content }), joinMs: JOIN_MS })
  const began = Date.now()
  joining.join().catch(() => {})
  while (!['live', 'ended'].includes(joining.state) && Date.now() - began < JOIN_MS) await wait(25)
  const took = joining.state === 'live' ? Date.now() - began : null
  joining.leave()
  return took
}

async function unclaimed(w, urls) {
  const began = Date.now()
  const joined = await zellousGuest(w, w.guest, urls)
  while (!joined.seen.roles.length && Date.now() - began < JOIN_MS) await wait(25)
  const took = joined.seen.roles.length ? Date.now() - began : null
  await joined.close()
  return took
}

async function shareByPairing(testnet, urls, log) {
  const w = createWorld()
  const page = await browser(w, urls)
  const starting = runServer({ command: 'cat', pair: page.code, confirmPairing: async () => true, localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], auditLog: log })
  const sharer = await page.sharer()
  const host = await starting
  sharer.grant(w.guest, 'view')
  await wait(500)
  return { host, key: w.host, close: () => page.relays.close(), proven: () => claimed(w, urls), unproven: () => unclaimed(w, urls) }
}

async function round(testnet, dir, [kind, rate]) {
  const relay = own(['relay'])
  const urls = await new Promise((resolve) => relay.stdout.once('data', (data) => resolve(String(data).trim().split(' '))))
  const [url] = urls
  const share = await (kind.startsWith('paired') ? shareByPairing : shareByInvite)(testnet, urls, path.join(dir, kind + rate + '.log'))
  const watch = await opened(url)
  const presence = await presenceOf(watch, share.key)
  watch.close()
  const tag = (name) => presence.tags.find((one) => one[0] === name)[1]
  let flood = null
  let sent = 'nothing sent'
  if (rate) {
    flood = own(['flood', url, kind, String(rate), share.key, tag('d').split(':')[1], tag('room'), tag('ns')])
    flood.stdout.on('data', (data) => { sent = String(data).trim().split('\n').at(-1) })
  }
  const before = process.cpuUsage()
  const since = Date.now()
  await wait(rate ? WARM_MS : 1000)
  const used = process.cpuUsage(before)
  const busy = Math.round((used.user + used.system) / 10 / (Date.now() - since))
  const joins = { proven: [], unproven: [] }
  for (let n = 0; n < GUESTS; n += 1) {
    joins.proven.push(await share.proven())
    joins.unproven.push(await share.unproven())
  }
  flood?.kill('SIGKILL')
  await share.host.stop()
  share.close()
  relay.kill('SIGKILL')
  const shown = (list) => list.map((ms) => ms ?? 'out').join(', ')
  process.stdout.write(kind + ' ' + rate + '/s (' + sent + ', sharing process ' + busy + '% of a core) | with a proof or claim: ' + shown(joins.proven) + ' | without: ' + shown(joins.unproven) + '\n')
  return !BOUNDS.some((bound) => bound[0] === kind && bound[1] === rate) || joins.proven.every((ms) => ms !== null && ms <= BOUND_MS)
}

if (process.argv[2] === 'relay') await relaying()
else if (process.argv[2] === 'flood') await flooding(process.argv.slice(3))
else {
  console.log = () => {}
  const rounds = process.argv[2] ? JSON.parse(process.argv[2]) : ROUNDS
  const testnet = await createTestnet(3)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-flood-'))
  let held = true
  for (const one of rounds) held = await round(testnet, dir, one) && held
  await testnet.destroy()
  fs.rmSync(dir, { recursive: true, force: true })
  process.stdout.write((held ? 'PASS' : 'FAIL') + ': at 10 stranger announcements a second a guest with a proof or a claim is let in within ' + BOUND_MS + ' ms\n')
  process.exit(held ? 0 : 1)
}
