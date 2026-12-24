import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHostLink, waitForHost } from './host-link.js'
import { FRAME, encodeFrame, decodeFrame } from '../../src/rtc-protocol.js'

const HOST = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)

function setup() {
  const session = new EventTarget()
  session.sent = []
  session.send = (peerKey, bytes) => session.sent.push({ peerKey, frame: decodeFrame(bytes) })
  const seen = { output: [], roles: [] }
  const link = createHostLink({
    session,
    invite: { seed: 's'.repeat(64), hostKey: HOST },
    guestKey: 'c'.repeat(64),
    onOutput: (d) => seen.output.push(Buffer.from(d).toString()),
    onRole: (r) => seen.roles.push(r),
    onResize() {},
    onExit() {},
    onNotice() {}
  })
  const emit = (type, detail) => session.dispatchEvent(new CustomEvent(type, { detail }))
  return { session, seen, link, emit }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

test('host-key: only the host named in the invite is spoken to or believed', async () => {
  const { session, seen, link, emit } = setup()
  emit('peer-open', { peerPubkey: OTHER })
  emit('data', { peerPubkey: OTHER, data: encodeFrame(FRAME.ROLE, 'input') })
  emit('data', { peerPubkey: OTHER, data: encodeFrame(FRAME.STDOUT, 'fake screen') })
  await settle()
  assert.deepEqual(session.sent, [])
  assert.deepEqual(seen, { output: [], roles: [] })
  assert.equal(link.type('password'), false)
})

test('end-notice: the reason the host gave is not overwritten by the closing connection', async () => {
  const session = new EventTarget()
  session.send = () => {}
  const status = []
  createHostLink({
    session,
    invite: { seed: 's'.repeat(64), hostKey: HOST },
    guestKey: 'c'.repeat(64),
    onNotice: (reason) => status.push(reason),
    onLost: () => status.push('lost'),
    onTrouble: () => status.push('trouble')
  })
  const emit = (type, detail) => session.dispatchEvent(new CustomEvent(type, { detail }))
  emit('data', { peerPubkey: HOST, data: encodeFrame(FRAME.NOTICE, 'revoked') })
  emit('peer-error', { peerPubkey: HOST })
  emit('peer-close', { peerPubkey: HOST })
  assert.deepEqual(status, ['revoked'])
})

test('escape-filter-web: the page never writes a clipboard or query sequence to the terminal', () => {
  const session = new EventTarget()
  session.send = () => {}
  let written = ''
  createHostLink({ session, invite: { seed: 's'.repeat(64), hostKey: HOST }, guestKey: 'c'.repeat(64), onOutput: (bytes) => { written += new TextDecoder().decode(bytes) } })
  const emit = (data) => session.dispatchEvent(new CustomEvent('data', { detail: { peerPubkey: HOST, data } }))
  emit(encodeFrame(FRAME.STDOUT, 'a\x1b]52;c;'))
  emit(encodeFrame(FRAME.STDERR, 'e\x1b[6n'))
  emit(encodeFrame(FRAME.STDOUT, 'Zm9v\x07b'))
  assert.equal(written, 'aeb')
})

test('a browser viewer sends its proof but never input or resizes', async () => {
  const { session, link, emit } = setup()
  emit('peer-open', { peerPubkey: HOST })
  await settle()
  emit('data', { peerPubkey: HOST, data: encodeFrame(FRAME.ROLE, 'view') })
  link.type('ls')
  link.resize(100, 30)
  assert.deepEqual(session.sent.map((s) => s.frame.type), [FRAME.AUTH])
  emit('data', { peerPubkey: HOST, data: encodeFrame(FRAME.ROLE, 'input') })
  link.type('ls')
  assert.equal(session.sent.at(-1).frame.type, FRAME.STDIN)
})

test('host-wait: a guest still waiting is told whether the host was heard, and a connected one is told nothing', async () => {
  const told = []
  const wait = (heard, name) => waitForHost({ session: { presenceSeen: new Map(heard ? [[HOST, {}]] : []) }, hostKey: HOST, after: 5, connectAfter: 5, tell: ({ status }) => told.push(name + ': ' + status) })
  wait(false, 'silent')
  wait(true, 'heard')
  wait(false, 'connected')()
  await settle()
  assert.deepEqual(told, ['silent: No host found yet, still trying', 'heard: Host found, no connection yet, still trying'])
})

test('relay-warn-web: the page is told to warn, with the reason, when its link to the host goes through TURN, and to stop when it is direct again', () => {
  const session = new EventTarget()
  session.send = () => {}
  const told = []
  createHostLink({ session, invite: { seed: 's'.repeat(64), hostKey: HOST }, guestKey: 'c'.repeat(64), onRelay: (text) => told.push(text) })
  const path = (peerPubkey, kind, why) => session.dispatchEvent(new CustomEvent('peer-path', { detail: { peerPubkey, path: kind, via: null, why } }))
  path(OTHER, 'turn', 'another peer')
  path(HOST, 'turn', 'no public address')
  path(HOST, 'none', '')
  path(HOST, 'direct', '')
  assert.equal(told.length, 2)
  assert.match(told[0], /^WARNING: .*TURN relay.*\(no public address\)/)
  assert.equal(told[1], null)
})
