import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { nip44 } from 'nostr-tools'
import { runForward } from './serve.js'
import { AUDIT_KIND } from '../pairing/events.js'
import { encodeMessage, readMessage } from './messages.js'
import { listen, takePort } from './fixtures.mjs'
import { TAKEN } from './share.js'
import { FRAME } from '../rtc-protocol.js'
import { connections, createWorld, signalling, startRelays } from '../pairing/fixtures.mjs'
import { browser, until, pause, zellousGuest } from '../pairing/live-fixtures.mjs'

test('fwd-webrtc: a paired port share over real WebRTC admits a granted guest, ignores others and stops on panic', { skip: process.platform === 'win32', timeout: 120000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  let ticking = 0
  const app = await listen((req, res) => {
    if (req.url !== '/stream') return res.end('page ' + req.url)
    res.writeHead(200)
    const timer = setInterval(() => { ticking += 1; res.write('t') }, 50)
    res.on('close', () => clearInterval(timer))
  })
  t.after(app.close)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-forward-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld({ cap: 'forward', port: app.port })
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  await pause(500)
  const before = connections(net)
  const starting = runForward({ forward: app.port, pair: page.code, confirmPairing: async () => true, localTTY: false, iceServers: [], auditLog: path.join(dir, 'audit.log'), print() {}, zellousTiming: { evaluateMs: 200, probeMs: 1000 } })
  const sharer = await page.sharer()
  const share = await starting
  const open = []
  try {
    sharer.grant(w.guest, 'read')
    await pause(1500)
    assert.deepEqual(connections(net), before.map((n) => n + 1), 'one connection to each relay for grants and signals')
    const stranger = await zellousGuest(w, w.other, net.urls)
    open.push(stranger)
    await until(() => stranger.seen.notices.length, 'stranger refused', 60000)
    stranger.send(FRAME.FORWARD, encodeMessage({ t: 'request', id: 1, method: 'GET', path: '/stranger', headers: [], length: 0 }))

    const guest = await zellousGuest(w, w.guest, net.urls)
    open.push(guest)
    await until(() => guest.seen.roles[0] === 'read', 'guest admitted', 60000)
    const messages = () => guest.seen.forward.map((m) => { const r = readMessage(m); return { ...r.header, bytes: r.bytes.toString() } })
    const ask = (id, url) => {
      guest.send(FRAME.FORWARD, encodeMessage({ t: 'request', id, method: 'GET', path: url, headers: [], length: 0 }))
      guest.send(FRAME.FORWARD, encodeMessage({ t: 'end', id }))
    }
    ask(1, '/hello?token=hunter2')
    await until(() => messages().some((m) => m.t === 'end' && m.id === 1), 'response')
    assert.equal(messages().filter((m) => m.t === 'body' && m.id === 1).map((m) => m.bytes).join(''), 'page /hello?token=hunter2')
    assert.deepEqual(app.seen.map((s) => s.url), ['/hello?token=hunter2'])

    ask(2, '/stream')
    await until(() => messages().some((m) => m.t === 'body' && m.id === 2), 'stream')
    share.panic()
    await until(() => guest.seen.notices.length, 'panic notice', 5000)
    await pause(500)
    const after = ticking
    await pause(500)
    assert.equal(ticking, after)
    const key = nip44.getConversationKey(w.owner.secret, w.host)
    const records = () => page.relays.events().filter((e) => e.kind === AUDIT_KIND).map((e) => JSON.parse(nip44.decrypt(JSON.parse(e.content).to[w.owner.pubkey], key)))
    await until(async () => {
      await page.relays.probe([{ kinds: [AUDIT_KIND] }], 500)
      return records().some((r) => r.type === 'requests')
    }, 'signed request records', 10000)
    const signed = records().filter((r) => r.type === 'requests').flatMap((r) => r.entries)
    assert.ok(signed.some((entry) => entry.path === '/hello' && entry.status === 200))
    assert.doesNotMatch(JSON.stringify(records()), /hunter2/)
  } finally {
    for (const g of open) await g.close()
    await share.stop()
  }
  const said = net.relays.flatMap((relay) => relay.events).filter((e) => e.tags.some((tag) => tag[0] === 'd' && tag[1].startsWith('wireweave-data:'))).map((e) => JSON.parse(e.content)).filter((c) => c.name === 'host').map((c) => c.action)
  assert.ok(said.includes('join'), 'the sharing host announced itself')
  const signals = signalling(net)
  assert.ok(signals.senders >= 2, 'signals of the share and of a guest')
  assert.equal(signals.clear, 0, 'a relay holds a connection signal in clear')
  assert.ok(!said.includes('leave'), 'a goodbye left on a relay ends a later guest of the same host')
})

test('fwd-idle-takeover: the share ends by itself when another process takes the port', { skip: process.platform !== 'linux', timeout: 60000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const app = await listen((req, res) => res.end('page'))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-takeover-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld({ cap: 'forward', port: app.port })
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const stopped = []
  const printed = []
  const starting = runForward({ forward: app.port, pair: page.code, confirmPairing: async () => true, localTTY: false, iceServers: [], auditLog: path.join(dir, 'audit.log'), print: (line) => printed.push(line), onStopped: (reason) => stopped.push(reason) })
  await page.sharer()
  const share = await starting
  t.after(() => share.stop())
  assert.ok(printed.some((line) => line.startsWith('Takeover:  the share ends')))
  app.close()
  await new Promise((resolve) => app.server.once('close', resolve))
  const thief = await takePort(app.port)
  t.after(thief.close)
  await until(() => stopped.length, 'the share ending', 10000)
  assert.deepEqual(stopped, [TAKEN])
  assert.match(fs.readFileSync(path.join(dir, 'audit.log'), 'utf8'), /port-taken/)
})
