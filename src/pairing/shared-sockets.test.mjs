import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WebSocketServer } from 'ws'
import { createRelaySet } from './relays.js'
import { createSharedSockets } from './shared-sockets.js'

const until = async (done, what) => {
  const deadline = Date.now() + 5000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function relay(t) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => server.once('listening', resolve))
  const seen = { connections: 0, messages: [], live: null }
  server.on('connection', (socket) => {
    seen.connections += 1
    seen.live = socket
    socket.on('message', (raw) => seen.messages.push(JSON.parse(raw.toString())))
  })
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  seen.url = 'ws://127.0.0.1:' + server.address().port
  seen.say = (message) => seen.live.send(JSON.stringify(message))
  return seen
}

function user(t, Sockets, url, options) {
  const socket = new Sockets(url, options)
  const heard = []
  const state = { opened: 0, closed: 0 }
  socket.on('message', (raw) => heard.push(JSON.parse(raw.toString())))
  socket.on('open', () => { state.opened += 1 })
  socket.on('close', () => { state.closed += 1 })
  t.after(() => socket.close())
  return { socket, heard, state, ask: (id, filter = {}) => socket.send(JSON.stringify(['REQ', id, filter])) }
}

test('one-line: two users of one relay share one connection, also one that comes later', async (t) => {
  const net = await relay(t)
  const Sockets = createSharedSockets()
  const first = user(t, Sockets, net.url)
  const second = user(t, Sockets, net.url)
  await until(() => first.state.opened && second.state.opened, 'both to open')
  const third = user(t, Sockets, net.url)
  await until(() => third.state.opened, 'the late one to open')
  assert.equal(net.connections, 1)
})

test('one-line-ids: users that pick the same subscription id each get their own answers', async (t) => {
  const net = await relay(t)
  const Sockets = createSharedSockets()
  const first = user(t, Sockets, net.url)
  const second = user(t, Sockets, net.url)
  await until(() => first.state.opened && second.state.opened, 'both to open')
  first.ask('p1')
  second.ask('p1')
  await until(() => net.messages.length === 2, 'both requests')
  const [a, b] = net.messages.map((m) => m[1])
  assert.equal(a, 'p1')
  assert.notEqual(b, 'p1')
  net.say(['EOSE', b])
  net.say(['EVENT', a, { id: 'x' }])
  await until(() => first.heard.length && second.heard.length, 'both answers')
  assert.deepEqual(first.heard, [['EVENT', 'p1', { id: 'x' }]])
  assert.deepEqual(second.heard, [['EOSE', 'p1']])
})

test('one-line-large: a long answer to one user costs the others nothing, and a long answer to a limited user ends only that user', async (t) => {
  const net = await relay(t)
  const Sockets = createSharedSockets()
  const policy = user(t, Sockets, net.url, { maxPayload: 1000 })
  const signals = user(t, Sockets, net.url)
  await until(() => policy.state.opened && signals.state.opened, 'both to open')
  policy.ask('p1')
  signals.ask('s')
  await until(() => net.messages.length === 2, 'both requests')
  net.say(['EVENT', 's', { content: 'x'.repeat(400000) }])
  net.say(['NOTICE', 'y'.repeat(2000)])
  net.say(['EOSE', 'p1'])
  await until(() => policy.heard.length, 'the short answer')
  assert.deepEqual(policy.heard, [['EOSE', 'p1']])
  assert.equal(signals.heard.length, 2)
  assert.equal(policy.state.closed + signals.state.closed, 0)
  net.say(['EVENT', 'p1', { content: 'x'.repeat(2000) }])
  net.say(['EOSE', 'p1'])
  await until(() => policy.state.closed, 'the limited user to be ended, as its own socket would have been')
  net.say(['EOSE', 's'])
  await until(() => signals.heard.length === 3, 'the other still to hear')
  assert.deepEqual(policy.heard, [['EOSE', 'p1']])
  assert.equal(signals.state.closed, 0)
})

test('one-line-leave: one user leaving ends its subscriptions and leaves the others connected', async (t) => {
  const net = await relay(t)
  const Sockets = createSharedSockets()
  const first = user(t, Sockets, net.url)
  const second = user(t, Sockets, net.url)
  await until(() => first.state.opened && second.state.opened, 'both to open')
  first.ask('mine')
  second.ask('theirs')
  first.socket.close()
  await until(() => net.messages.some((m) => m[0] === 'CLOSE'), 'the close')
  assert.deepEqual(net.messages.filter((m) => m[0] === 'CLOSE'), [['CLOSE', 'mine']])
  net.say(['EOSE', 'theirs'])
  await until(() => second.heard.length, 'the other to hear')
  second.socket.close()
  await until(() => net.live.readyState === 3, 'the connection to end with its last user')
})

test('one-line-deflate: the connection offers compression, which relays that take it use on every repeated read', async (t) => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate: true })
  await new Promise((resolve) => server.once('listening', resolve))
  const agreed = []
  server.on('connection', (socket) => agreed.push(socket.extensions))
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  const url = 'ws://127.0.0.1:' + server.address().port
  const own = createRelaySet([url])
  t.after(() => own.close())
  await until(() => agreed.length === 1, 'the policy reader')
  const shared = user(t, createSharedSockets(), url)
  await until(() => shared.state.opened, 'the shared connection')
  assert.equal(agreed.length, 2)
  for (const extensions of agreed) assert.match(extensions, /permessage-deflate/)
})

test('one-line-lost: when the connection drops every user is told, and they share the next one', async (t) => {
  const net = await relay(t)
  const Sockets = createSharedSockets()
  const first = user(t, Sockets, net.url)
  const second = user(t, Sockets, net.url)
  await until(() => first.state.opened && second.state.opened, 'both to open')
  net.live.terminate()
  await until(() => first.state.closed && second.state.closed, 'both to be told')
  const again = user(t, Sockets, net.url)
  const too = user(t, Sockets, net.url)
  await until(() => again.state.opened && too.state.opened, 'both to open again')
  assert.equal(net.connections, 2)
})
