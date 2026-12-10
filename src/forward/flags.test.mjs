import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { WebSocketServer } from 'ws'
import { parseArgs } from '../../sharesies.mjs'
import { runForward } from './serve.js'
import { encodeMessage, readMessage } from './messages.js'
import { FRAME } from '../rtc-protocol.js'
import { createWorld, startRelays } from '../pairing/fixtures.mjs'
import { browser, until, zellousGuest } from '../pairing/live-fixtures.mjs'

const typed = (words) => {
  const { connect, positionals, app, shell, help, version, ...options } = parseArgs(words)
  return options
}

test('fwd-flag-sensitive: a sensitive port is refused until the flag on the command line allows it', async () => {
  await assert.rejects(runForward({ ...typed(['--forward', '22', '--pair', 'zpair1x']) }), /--forward-sensitive/)
  await assert.rejects(runForward({ ...typed(['--forward', '22', '--forward-sensitive', '--pair', 'zpair1x']) }), (err) => !/--forward-sensitive/.test(err.message))
})

test('fwd-flags: from the command line an app on ::1 gets the added header and sockets, and the page may be framed by the named origin', { skip: process.platform === 'win32', timeout: 120000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const seen = []
  const app = http.createServer((req, res) => {
    seen.push(req.headers)
    res.end('page ' + req.url)
  })
  const sockets = new WebSocketServer({ server: app })
  sockets.on('connection', (socket) => socket.on('message', (data) => socket.send('echo ' + data)))
  await new Promise((resolve) => app.listen(0, '::1', resolve))
  t.after(() => {
    for (const socket of sockets.clients) socket.terminate()
    app.closeAllConnections()
    app.close()
  })
  const port = app.address().port
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-flags-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld({ cap: 'forward', port, scopes: ['read', 'full'] })
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const options = typed(['--forward', String(port), '--forward-ipv6', '--forward-full', '--forward-websockets', '--forward-header', 'X-Custom', '--forward-origin', 'https://frame.example/path', '--pair', page.code, '--audit-log', path.join(dir, 'audit.log')])
  const starting = runForward({ ...options, confirmPairing: async () => true, confirmInput: async () => true, localTTY: false, iceServers: [], print() {} })
  const sharer = await page.sharer()
  const share = await starting
  let guest = null
  try {
    sharer.grant(w.guest, 'full')
    guest = await zellousGuest(w, w.guest, net.urls)
    await until(() => guest.seen.roles.at(-1) === 'full', 'guest admitted with full use, seen ' + guest.seen.roles.join(' ') + ' ' + guest.seen.notices.join(' '), 60000)
    const messages = () => guest.seen.forward.map((m) => { const r = readMessage(m); return { ...r.header, bytes: r.bytes.toString() } })
    const send = (header, bytes) => guest.send(FRAME.FORWARD, encodeMessage(header, bytes))
    send({ t: 'request', id: 1, method: 'GET', path: '/six', headers: [['x-custom', 'kept'], ['x-other', 'dropped']], length: 0 })
    send({ t: 'end', id: 1 })
    await until(() => messages().some((m) => m.t === 'end' && m.id === 1), 'the response from ::1')
    assert.equal(seen[0]['x-custom'], 'kept')
    assert.equal(seen[0]['x-other'], undefined)
    const policies = messages().find((m) => m.t === 'response' && m.id === 1).headers.filter(([name]) => name === 'content-security-policy').map(([, value]) => value)
    assert.match(policies.join(' '), /frame-ancestors 'self' https:\/\/frame\.example(;|$| )/)
    send({ t: 'socket-open', id: 2, path: '/ws', protocols: [] })
    await until(() => sockets.clients.size === 1, 'the socket at the app', 10000)
    send({ t: 'socket-data', id: 2, binary: false }, Buffer.from('ping'))
    await until(() => messages().some((m) => m.t === 'socket-data' && m.bytes === 'echo ping'), 'the echo through the share', 10000)
  } finally {
    await guest?.close()
    await share.stop()
  }
})
