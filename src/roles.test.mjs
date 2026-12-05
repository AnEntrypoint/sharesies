import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { SharedSession } from './session.js'
import { LIMITS } from './limits.js'

function mockPty() {
  const pty = new EventEmitter()
  pty.written = []
  pty.resizes = []
  pty.write = (buf) => pty.written.push(Buffer.from(buf))
  pty.resize = (w, h) => pty.resizes.push([w, h])
  pty.kill = () => {}
  return pty
}

function mockClient() {
  const got = { role: [], notice: [], resize: [] }
  const keep = (list) => ({ send: (v) => list.push(v) })
  const sink = { send() {} }
  const client = { got, closed: false }
  client.channel = { messages: [sink, sink, sink, sink, keep(got.resize), keep(got.role), keep(got.notice)], close: () => { client.closed = true } }
  return client
}

function memoryAudit(includeContent = false) {
  const events = []
  return { events, includeContent, record: (event, fields) => events.push({ event, ...fields }), rejected: (fields) => events.push({ event: 'rejected', ...fields }) }
}

async function sessionWith(options = {}) {
  let time = 1000
  const clock = { advance: (ms) => { time += ms } }
  const audit = options.audit || memoryAudit()
  const session = new SharedSession({ command: 'sh', ptyFactory: mockPty, now: () => time, ...options, audit })
  await session.start()
  return { session, audit, clock }
}

const typed = (session) => Buffer.concat(session.pty.written).toString()

test('viewer-input: a viewer, the default role, never reaches the PTY', async () => {
  const { session, audit } = await sessionWith()
  const viewer = mockClient()
  session.addClient(viewer)
  assert.deepEqual(viewer.got.role, ['view'])
  assert.equal(session.input(viewer, Buffer.from('rm -rf /\n')), false)
  assert.equal(typed(session), '')
  assert.ok(audit.events.some((e) => e.event === 'denied' && e.reason === 'read-only'))
})

test('viewer-input: an input client types, and loses it the moment the role changes', async () => {
  const { session } = await sessionWith()
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  session.input(guest, Buffer.from('ls\n'))
  session.setRole(guest.id, 'view')
  session.input(guest, Buffer.from('pwd\n'))
  assert.equal(typed(session), 'ls\n')
})

test('a session without input cannot grant it', async () => {
  const { session } = await sessionWith({ allowInput: false })
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  assert.deepEqual(guest.got.role, ['view'])
  assert.equal(session.setRole(guest.id, 'input'), false)
})

test('viewer-resize: a viewer cannot resize the shared terminal', async () => {
  const { session } = await sessionWith()
  const viewer = mockClient()
  session.addClient(viewer)
  session.pty.resizes.length = 0
  session.requestResize(viewer, 20, 5)
  assert.deepEqual(session.pty.resizes, [])
})

test('resize-clamp: sizes are clamped and the sender is told the real size', async () => {
  const { session } = await sessionWith()
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  session.requestResize(guest, 4000000000, 1)
  assert.deepEqual(session.pty.resizes.at(-1), [LIMITS.maxCols, LIMITS.minRows])
  assert.deepEqual(guest.got.resize.at(-1), { width: LIMITS.maxCols, height: LIMITS.minRows })
  const before = session.pty.resizes.length
  session.requestResize(guest, 0, 0)
  assert.equal(session.pty.resizes.length, before)
})

test('resize-rate: a flood of resizes is thinned and the last size still lands', async () => {
  const { session, clock } = await sessionWith({ limits: { ...LIMITS, resizeBurst: 2, resizeRetryMs: 5 } })
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  session.pty.resizes.length = 0
  for (let i = 0; i < 50; i++) session.requestResize(guest, 100 + i, 30)
  assert.equal(session.pty.resizes.length, 2)
  clock.advance(1000)
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(session.pty.resizes.at(-1), [149, 30])
})

test('input-size: an oversized message is refused', async () => {
  const { session } = await sessionWith()
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  assert.equal(session.input(guest, Buffer.alloc(LIMITS.maxInputBytes + 1, 'a')), false)
  assert.equal(typed(session), '')
})

test('input-rate: a flood is cut off and the sender is disconnected', async () => {
  const { session, audit } = await sessionWith()
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  for (let i = 0; i < LIMITS.inputBurstMessages + LIMITS.refusalsBeforeKick; i++) session.input(guest, Buffer.from('a'))
  assert.equal(session.pty.written.length, LIMITS.inputBurstMessages)
  assert.equal(session.clients.size, 0)
  assert.equal(guest.closed, true)
  assert.equal(audit.events.filter((e) => e.event === 'denied').length, 1)
})

test('client-cap: clients beyond the limit are turned away', async () => {
  const { session } = await sessionWith({ limits: { ...LIMITS, maxClients: 1 } })
  session.addClient(mockClient())
  const extra = mockClient()
  assert.equal(session.addClient(extra), false)
  assert.equal(session.clients.size, 1)
  assert.deepEqual(extra.got.notice, ['session full: try again when someone has left, or ask the host'])
})

test('kick: a kicked client is closed and its later input is ignored', async () => {
  const { session } = await sessionWith()
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  assert.equal(session.kick(guest.id), true)
  session.input(guest, Buffer.from('still here'))
  assert.equal(guest.closed, true)
  assert.deepEqual(guest.got.notice, ['kicked'])
  assert.equal(typed(session), '')
})

test('revoke: dropping an invite drops everyone on it and nobody else', async () => {
  const { session } = await sessionWith()
  const a = mockClient()
  const b = mockClient()
  const c = mockClient()
  session.addClient(a, { invite: 'bob' })
  session.addClient(b, { invite: 'bob' })
  session.addClient(c, { invite: 'view' })
  assert.equal(session.dropInvite('bob'), 2)
  assert.deepEqual([...session.clients], [c])
})

test('expiry: input is refused after the deadline even before the timer fires, and nobody can rejoin', async () => {
  const { session, clock } = await sessionWith({ expiresAt: 5000 })
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  clock.advance(10000)
  assert.equal(session.input(guest, Buffer.from('late')), false)
  assert.equal(typed(session), '')
  assert.equal(session.addClient(mockClient()), false)
  session.destroy()
})

test('expiry: the timer ends sharing and drops every client', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: mockPty, expiresAt: Date.now() + 30 })
  const guest = mockClient()
  session.addClient(guest)
  const reason = await new Promise((resolve, reject) => {
    session.onSharingEnd(resolve)
    setTimeout(() => reject(new Error('sharing did not end')), 2000)
  })
  assert.equal(reason, 'expired')
  assert.equal(guest.closed, true)
  assert.equal(session.clients.size, 0)
})

test('audit: joins, leaves and input counts are recorded without content', async () => {
  const { session, audit } = await sessionWith()
  const guest = mockClient()
  session.addClient(guest, { role: 'input', invite: 'input' })
  session.input(guest, Buffer.from('secret-password'))
  session.removeClient(guest)
  const leave = audit.events.find((e) => e.event === 'leave')
  assert.equal(leave.inputs, 1)
  assert.equal(leave.inputBytes, 15)
  assert.ok(audit.events.some((e) => e.event === 'join' && e.invite === 'input'))
  assert.doesNotMatch(JSON.stringify(audit.events), /secret-password|c2VjcmV0/)
})

test('audit-content: input content is recorded only when the host opts in', async () => {
  const audit = memoryAudit(true)
  const { session } = await sessionWith({ audit })
  const guest = mockClient()
  session.addClient(guest, { role: 'input' })
  session.input(guest, Buffer.from('hello'))
  const entry = audit.events.find((e) => e.event === 'input')
  assert.equal(Buffer.from(entry.content, 'base64').toString(), 'hello')
})
