import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { PassThrough } from 'node:stream'
import createTestnet from 'hyperdht/testnet.js'
import DHT from 'hyperdht'
import Protomux from 'protomux'
import encodings from 'compact-encoding'
import headless from '@xterm/headless'
import { createTerminalFilter } from 'wireweave/terminal-filter'
import { runClient } from './client.js'
import { formatInvite } from './invite.js'
import { getProtocol } from './protocol.js'
import { createRtcTransport as nodeTransport } from './rtc-node.js'
import { createRtcTransport as browserTransport } from '../web/src/rtc-browser.js'
import { createHostLink } from '../web/src/host-link.js'
import { FRAME, encodeFrame } from './rtc-protocol.js'

const posix = { skip: process.platform === 'win32', timeout: 60000 }
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(check, what, ms = 20000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await pause(25)
  }
}

async function hostileHost(t, testnet) {
  const node = new DHT({ bootstrap: testnet.bootstrap })
  const { handshakeSpawn, resize } = await getProtocol()
  const { buffer, uint, string } = encodings
  const channels = []
  const server = node.createServer((socket) => {
    socket.on('error', () => {})
    const channel = new Protomux(socket).createChannel({
      protocol: 'hypershell',
      id: null,
      handshake: handshakeSpawn,
      messages: [buffer, buffer, buffer, uint, resize, string, string].map((encoding) => ({ encoding, onmessage() {} }))
    })
    channel.open({ command: '', args: [], width: 80, height: 24 })
    channel.messages[5].send('view')
    channels.push(channel)
  })
  await server.listen(DHT.keyPair())
  t.after(() => node.destroy())
  return {
    invite: formatInvite(randomBytes(32).toString('hex'), server.address().publicKey.toString('hex')),
    channels,
    stdout: (text) => channels.at(-1).messages[1].send(Buffer.from(text)),
    stderr: (text) => channels.at(-1).messages[2].send(Buffer.from(text)),
    exit: () => channels.at(-1).close()
  }
}

function terminal() {
  const stdin = new PassThrough()
  const seen = { screen: '', exit: null }
  const writer = { isTTY: true, columns: 80, rows: 24, on() {}, write: (d) => { seen.screen += d.toString(); return true } }
  const errors = { write: (d) => { seen.screen += d.toString(); return true } }
  return { seen, io: { stdin, stdout: writer, stderr: errors, on() {}, exit: (code) => { seen.exit = code } }, type: (text) => stdin.write(text) }
}

async function joined(t) {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const first = await hostileHost(t, testnet)
  const second = await hostileHost(t, testnet)
  const term = terminal()
  const client = await runClient([first.invite, second.invite], { bootstrap: testnet.bootstrap, io: term.io })
  t.after(() => client.teardown(0))
  await until(() => first.channels.length && second.channels.length && client.sessions.every((s) => s.session?.role === 'view'), 'both sessions')
  await pause(100)
  return { first, second, term, client }
}

test('atk-background-screen: a session in the background cannot draw over the one in front', posix, async (t) => {
  const { first, second, term, client } = await joined(t)
  second.stderr('FORGED PROMPT')
  first.stdout('front marker')
  await until(() => term.seen.screen.includes('front marker') && client.sessions[1]?.unseen > 0, 'both outputs')
  assert.doesNotMatch(term.seen.screen, /FORGED PROMPT/)
  term.type('\x1d2')
  await until(() => term.seen.screen.includes('FORGED PROMPT'), 'the second session in front')
})

test('atk-terminal-modes: modes a host switched on are switched off when leaving it', posix, async (t) => {
  const { first, term } = await joined(t)
  const modes = '\x1b[?1003h\x1b[?1006h\x1b[?2004h'
  const off = (text) => ['\x1b[?1003l', '\x1b[?1006l', '\x1b[?2004l', '\x1b[!p'].every((mode) => text.includes(mode))
  first.stdout(modes)
  await until(() => term.seen.screen.includes('\x1b[?1003h'), 'the modes')
  let from = term.seen.screen.length
  term.type('\x1d2')
  await until(() => term.seen.screen.length > from, 'the switch')
  assert.ok(off(term.seen.screen.slice(from)), 'on switching')
  term.type('\x1d1')
  await pause(300)
  from = term.seen.screen.length
  term.type('\x1dq')
  await until(() => term.seen.exit !== null, 'the detach')
  assert.ok(off(term.seen.screen.slice(from)), 'on leaving')
  assert.ok(!term.seen.screen.slice(from).includes('\x1b[2J'), 'leaving keeps the screen')
})

test('atk-host-sequences: no output from a host holds the web terminal', async () => {
  const term = new headless.Terminal({ cols: 80, rows: 24, allowProposedApi: true })
  for (const final of ['b', 'I', 'L', 'M', 'S', 'T', 'Z', '@', 'P', 'X', 'C', 'B', 'H']) {
    const safe = Buffer.from(createTerminalFilter()(Buffer.from('a\x1b[2147483647' + final))).toString()
    assert.doesNotMatch(safe, /\d{6}/, final)
    await new Promise((resolve) => term.write(safe, resolve))
  }
})

test('atk-host-size: the web guest never takes a size from a host on trust', () => {
  const session = new EventTarget()
  session.send = () => {}
  const sizes = []
  const host = 'a'.repeat(64)
  createHostLink({ session, invite: { seed: 's', hostKey: host }, guestKey: 'c'.repeat(64), onResize: (size) => sizes.push(size) })
  for (const [width, height] of [[4294967295, 1], [1, 4294967295], [100000, 100000], [0, 0], [120, 40]]) {
    session.dispatchEvent(new CustomEvent('data', { detail: { peerPubkey: host, data: encodeFrame(FRAME.RESIZE, { width, height }) } }))
  }
  assert.equal(sizes.length, 4)
  for (const { width, height } of sizes) assert.ok(width <= 500 && height <= 200, width + 'x' + height)
  assert.deepEqual(sizes.at(-1), { width: 120, height: 40 })
})

test('atk-fragments-node: the node session keeps nothing from the channel it never reads', async (t) => {
  const { session, relayPool } = await nodeTransport({ relays: [] })
  t.after(() => relayPool.disconnect())
  assert.equal(session.maxReassemblyBytes, 0)
})

test('atk-fragments-web: the web guest keeps nothing from the channel it never reads', async (t) => {
  const real = globalThis.WebSocket
  globalThis.WebSocket = class { send() {} close() {} }
  const { session, relayPool } = browserTransport()
  t.after(() => {
    relayPool.disconnect()
    globalThis.WebSocket = real
  })
  assert.equal(session.maxReassemblyBytes, 0)
})
