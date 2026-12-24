import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import DHT from 'hyperdht'
import Protomux from 'protomux'
import encodings from 'compact-encoding'
import { getProtocol } from './protocol.js'
import { WebSocketServer } from 'ws'
import { WebSocket } from 'ws'
import { finalizeEvent, generateSecretKey, verifyEvent } from 'nostr-tools'
import { EphemeralRelay } from 'wireweave/ephemeral-relay'
import { runServer } from './server.js'
import { connectSession } from './client.js'
import { deriveKeyPair } from './keys.js'
import { createRtcTransport } from './rtc-node.js'
import { restrictPeers } from './rtc-peers.js'
import { parseInvite, roomForHost } from './invite.js'
import { createHostLink } from '../web/src/host-link.js'
import { FRAME, encodeFrame } from './rtc-protocol.js'
import { LIMITS } from './limits.js'

const posix = { skip: process.platform === 'win32', timeout: 90000 }

async function until(check, what, ms = 20000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-e2e-'))
  return { dir, auditLog: path.join(dir, 'audit.log'), remove: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

const events = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))

async function guest(node, invite) {
  const seen = { output: '', roles: [], notices: [], closed: false }
  const session = await connectSession(node, invite, {
    onStdout: (d) => { seen.output += d },
    onStderr() {},
    onExit: () => { seen.closed = true },
    onRole: (r) => seen.roles.push(r),
    onNotice: (n) => seen.notices.push(n)
  })
  return { session, seen }
}

async function rawGuest(node, text) {
  const { seed, hostKey } = parseInvite(text)
  const { handshakeSpawn, resize } = await getProtocol()
  const { keyPair } = await deriveKeyPair(seed)
  const socket = node.connect(Buffer.from(hostKey, 'hex'), { keyPair })
  socket.on('error', () => {})
  await new Promise((resolve) => socket.once('open', resolve))
  const channel = new Protomux(socket).createChannel({
    protocol: 'hypershell',
    id: null,
    handshake: handshakeSpawn,
    messages: [{ encoding: encodings.buffer }, { encoding: encodings.buffer }, { encoding: encodings.buffer }, { encoding: encodings.uint }, { encoding: resize }, { encoding: encodings.string }, { encoding: encodings.string }]
  })
  channel.open({ command: '', args: [], width: 80, height: 24 })
  return {
    type: (line) => channel.messages[0].send(Buffer.from(line)),
    resize: (width, height) => channel.messages[4].send({ width, height }),
    close: () => socket.destroy()
  }
}

test('HyperDHT with a real PTY: roles, scrubbed environment, revoke and host identity', posix, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const files = scratch()
  const sentinel = 'must-not-reach-the-child'
  process.env.SHARESIES_TEST_MARKER = sentinel
  const host = await runServer({ command: 'sh', input: true, dangerShell: true, localTTY: false, bootstrap: testnet.bootstrap, auditLog: files.auditLog })
  const node = new DHT({ bootstrap: testnet.bootstrap })
  try {
    const [view, input] = host.invites
    const watcher = await guest(node, view.invite)
    const typist = await guest(node, input.invite)
    await until(() => watcher.seen.roles.length && typist.seen.roles.length, 'roles')
    assert.deepEqual([watcher.seen.roles[0], typist.seen.roles[0]], ['view', 'input'])

    assert.equal(watcher.session.send(Buffer.from('echo POLITE_$((1+1))\n')), false)
    const forced = await rawGuest(node, view.invite)
    forced.type('echo FORCED_$((3+3))\n')
    forced.resize(20, 5)
    await until(() => host.clients().some((c) => c.refused['read-only'] && c.refused['resize without input role']), 'forced viewer frames to be refused')
    assert.equal(host.session.width, 80)
    typist.session.send(Buffer.from('echo TYPIST_$((2+2)) [${SHARESIES_TEST_MARKER:-clean}]\n'))
    await until(() => watcher.seen.output.includes('TYPIST_4 [clean]'), 'shared output')
    assert.doesNotMatch(typist.seen.output, /FORCED_6|POLITE_2/)
    forced.close()

    host.session.setRole(host.clients().find((c) => c.role === 'input').client, 'view')
    await until(() => typist.seen.roles.at(-1) === 'view', 'demotion')

    assert.equal(host.revoke('view'), true)
    await until(() => watcher.seen.closed, 'revoked guest to be dropped', 5000)
    assert.deepEqual(watcher.seen.notices, ['revoked: the host withdrew this access; ask the host if that was not meant'])
    await assert.rejects(guest(node, view.invite))

    const impostor = parseInvite(input.invite).seed + '.' + (await deriveKeyPair('someone else')).keyPair.publicKey.toString('hex')
    await assert.rejects(Promise.race([guest(node, impostor), pause(15000).then(() => { throw new Error('no such host') })]))
  } finally {
    delete process.env.SHARESIES_TEST_MARKER
    await host.stop()
    await node.destroy()
  }
  const log = events(files.auditLog)
  for (const name of ['session-start', 'join', 'leave', 'revoke', 'role', 'rejected', 'session-end']) {
    assert.ok(log.some((e) => e.event === name), 'audit is missing ' + name)
  }
  const logged = fs.readFileSync(files.auditLog, 'utf8')
  assert.doesNotMatch(logged, /TYPIST/)
  assert.equal(logged.includes(sentinel), false)
  files.remove()
})

test('host-key: HyperDHT guests cannot impersonate the host and strangers are refused', posix, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const files = scratch()
  const host = await runServer({ command: 'cat', localTTY: false, bootstrap: testnet.bootstrap, auditLog: files.auditLog })
  const node = new DHT({ bootstrap: testnet.bootstrap })
  try {
    const { seed, hostKey } = parseInvite(host.invites[0].invite)
    const fromSeed = (await deriveKeyPair(seed)).keyPair.publicKey.toString('hex')
    assert.notEqual(fromSeed, hostKey)
    await assert.rejects(guest(node, 'a'.repeat(64) + '.' + hostKey))
    assert.equal(host.clients().length, 0)
  } finally {
    await host.stop()
    await node.destroy()
    files.remove()
  }
})

async function rtcGuest(invite, relays) {
  const { seed, hostKey } = parseInvite(invite)
  const { session, relayPool, auth } = await createRtcTransport({ relays, iceServers: [] })
  restrictPeers(session, (peer) => peer === hostKey)
  const seen = { output: '', roles: [], notices: [] }
  const link = createHostLink({
    session,
    invite: { seed, hostKey },
    guestKey: auth.pubkey,
    onOutput: (d) => { seen.output += Buffer.from(d).toString() },
    onRole: (r) => seen.roles.push(r),
    onResize() {},
    onExit() {},
    onNotice: (n) => seen.notices.push(n)
  })
  await session.connect(await roomForHost(hostKey), { displayName: 'guest' })
  const close = async () => {
    await session.disconnect().catch(() => {})
    relayPool.disconnect()
  }
  return { session, link, seen, hostKey, close }
}

test('WebRTC with a real PTY and a local relay: proof, roles and a forced viewer frame', posix, async (t) => {
  const relay = new EphemeralRelay({ WebSocketServer, verifyEvent })
  t.after(() => relay.close())
  await until(() => relay.port, 'relay')
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const files = scratch()
  const relays = [relay.url]
  const host = await runServer({ command: 'sh', input: true, dangerShell: true, web: true, localTTY: false, bootstrap: testnet.bootstrap, relays, iceServers: [], auditLog: files.auditLog })
  const open = []
  try {
    const invites = host.invites.map((i) => i.webUrl.split('#')[1])
    const viewer = await rtcGuest(invites[0], relays)
    open.push(viewer)
    await until(() => viewer.seen.roles[0] === 'view', 'viewer admitted', 40000)
    viewer.session.send(viewer.hostKey, encodeFrame(FRAME.STDIN, 'echo FORCED_$((3+3))\n'))

    const typist = await rtcGuest(invites[1], relays)
    open.push(typist)
    await until(() => typist.seen.roles[0] === 'input', 'typist admitted', 40000)
    typist.link.type('echo BROWSER_$((4+4))\n')
    await until(() => viewer.seen.output.includes('BROWSER_8'), 'shared output')
    assert.doesNotMatch(viewer.seen.output, /FORCED_6/)

    const stranger = await rtcGuest('0'.repeat(64) + '.' + viewer.hostKey, relays)
    open.push(stranger)
    await until(() => stranger.seen.notices.length, 'stranger refused', 40000)
    assert.deepEqual(stranger.seen.roles, [])
    assert.equal(stranger.seen.output, '')

    host.revoke('view')
    await until(() => viewer.seen.notices.includes('revoked: the host withdrew this access; ask the host if that was not meant'), 'revoked browser guest', 5000)
    assert.equal(host.clients().length, 1)
  } finally {
    for (const g of open) await g.close()
    await host.stop()
    files.remove()
  }
})

async function squat(t, url, count) {
  const socket = new WebSocket(url)
  t.after(() => socket.close())
  await new Promise((resolve) => socket.once('open', resolve))
  const seen = new Promise((resolve) => socket.on('message', (raw) => {
    const [type, , event] = JSON.parse(raw)
    if (type === 'EVENT' && event.tags.some((tag) => tag[0] === 'ns' && tag[1] === 'sharesies')) resolve(event)
  }))
  socket.send(JSON.stringify(['REQ', 'watch', { kinds: [30078] }]))
  return async () => {
    const presence = await seen
    const tag = (name) => presence.tags.find((entry) => entry[0] === name)
    const room = tag('room')[1]
    for (let i = 0; i < count; i++) {
      const join = { kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [tag('d'), ['action', 'join'], tag('room'), tag('ns')], content: JSON.stringify({ action: 'join', name: 'squatter', room, ts: Date.now() }) }
      socket.send(JSON.stringify(['EVENT', finalizeEvent(join, generateSecretKey())]))
    }
  }
}

test('rtc-slots: squatters on a real relay lose their slots and a guest with an invite gets in', posix, async (t) => {
  const relay = new EphemeralRelay({ WebSocketServer, verifyEvent })
  t.after(() => relay.close())
  await until(() => relay.port, 'relay')
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const files = scratch()
  const relays = [relay.url]
  const fill = await squat(t, relay.url, 2)
  const limits = { ...LIMITS, maxRtcPeers: 2, rtcConnectTimeoutMs: 3000, rtcTurnWaitMs: 0 }
  const host = await runServer({ command: 'cat', web: true, localTTY: false, bootstrap: testnet.bootstrap, relays, iceServers: [], limits, auditLog: files.auditLog })
  const open = []
  try {
    await fill()
    const stalled = () => events(files.auditLog).filter((e) => e.reason === 'did not connect in time')
    await until(() => stalled().length > 0, 'squatters to be dropped')
    const viewer = await rtcGuest(host.invites[0].webUrl.split('#')[1], relays)
    open.push(viewer)
    await until(() => viewer.seen.roles[0] === 'view', 'a real guest to be admitted', 50000)
  } finally {
    for (const g of open) await g.close()
    await host.stop()
    files.remove()
  }
})

test('escape-filter-cli: a guest receives output without clipboard, title or query sequences', posix, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const files = scratch()
  const host = await runServer({ command: 'sh', input: true, dangerShell: true, localTTY: false, bootstrap: testnet.bootstrap, auditLog: files.auditLog })
  const node = new DHT({ bootstrap: testnet.bootstrap })
  try {
    const typist = await guest(node, host.invites[1].invite)
    await until(() => typist.seen.roles[0] === 'input', 'typist admitted')
    typist.session.send(Buffer.from("printf '\\033]52;c;Zm9v\\007\\033]0;owned\\007\\033[6n\\033[31mPAINT_%s\\033[0m\\n' END\n"))
    await until(() => typist.seen.output.includes('PAINT_END'), 'the output')
    assert.ok(typist.seen.output.includes('\x1b[31mPAINT_END'))
    assert.doesNotMatch(typist.seen.output, /\x1b\]|\x1b\[6n/)
  } finally {
    await node.destroy()
    await host.stop()
    files.remove()
  }
})

test('late-screen-e2e: a read-only guest joining a quiet shell sees the current screen', posix, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const files = scratch()
  const host = await runServer({ command: 'sh', input: true, dangerShell: true, localTTY: false, bootstrap: testnet.bootstrap, auditLog: files.auditLog })
  const node = new DHT({ bootstrap: testnet.bootstrap })
  try {
    const typist = await guest(node, host.invites[1].invite)
    await until(() => typist.seen.roles[0] === 'input', 'typist admitted')
    typist.session.send(Buffer.from('echo EARLIER_$((20+3))\n'))
    await until(() => typist.seen.output.includes('EARLIER_23'), 'the output')
    await pause(500)
    const late = await guest(node, host.invites[0].invite)
    await until(() => late.seen.output.includes('EARLIER_23'), 'the late viewer to see the screen', 8000)
  } finally {
    await node.destroy()
    await host.stop()
    files.remove()
  }
})
