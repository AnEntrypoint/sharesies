import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { connect, listen, listenRaw, makeShare, pause } from './fixtures.mjs'
import { createForwardShare } from './share.js'
import { FORWARD_LIMITS } from './limits.js'
import { checkPort, rewriteLocation, extraHeader } from './rules.js'
import { pairingSummary } from '../zellous/prompts.js'

async function setup(t, handler = (req, res) => res.end('hello'), options = {}) {
  const app = await listen(handler)
  t.after(app.close)
  const entries = []
  const share = makeShare(app.port, { audit: (e) => entries.push(e), ...options })
  return { app, share, entries, g: connect(share, options.guest) }
}

const limits = (change) => ({ ...FORWARD_LIMITS, ...change })

test('fwd-basic: a request reaches the app as a local one and the response comes back', async (t) => {
  const { app, g } = await setup(t)
  const r = await g.request({ method: 'POST', path: '/a?b=1', headers: [['content-type', 'text/plain']], body: 'x'.repeat(40000) })
  assert.deepEqual([r.status, r.body], [200, 'hello'])
  const [seen] = app.seen
  assert.deepEqual([seen.method, seen.url, seen.body.length], ['POST', '/a?b=1', 40000])
  assert.equal(seen.headers.host, 'localhost:' + app.port)
  assert.equal(seen.headers.origin, 'http://localhost:' + app.port)
  assert.equal(seen.headers['accept-encoding'], 'identity')
})

test('fwd-target: absolute, network path and control character targets never reach any server', async (t) => {
  const other = await listen((req, res) => res.end('secret'))
  t.after(other.close)
  const { app, g } = await setup(t)
  for (const path of [`http://127.0.0.1:${other.port}/`, `//127.0.0.1:${other.port}/`, '//169.254.169.254/latest', '*', '/a b', 'a']) {
    assert.equal((await g.request({ path })).error, 'this path is not allowed', path)
  }
  assert.deepEqual([app.seen.length, other.seen.length], [0, 0])
})

test('fwd-redirect: a redirect elsewhere is replaced and never followed; the shared port becomes a path', async (t) => {
  const other = await listen((req, res) => res.end('secret'))
  t.after(other.close)
  let to = ''
  const { app, g } = await setup(t, (req, res) => res.writeHead(302, { location: to }).end())
  for (to of [`http://127.0.0.1:${other.port}/`, 'http://169.254.169.254/latest', '//evil.example/x', 'https://evil.example/', 'javascript:alert(1)']) {
    const r = await g.request()
    assert.equal(r.status, undefined, to)
    assert.match(r.error, /outside the shared port/)
  }
  to = `http://localhost:${app.port}//evil.example/x`
  assert.equal((await g.request()).headers.location, undefined)
  to = `http://localhost:${app.port}/next?q=1`
  assert.equal((await g.request()).headers.location, '/next?q=1')
  assert.equal(other.seen.length, 0)
  assert.equal(rewriteLocation('../up', app.port), '../up')
})

test('fwd-loopback: no name and no other address can be the destination', () => {
  for (const address of ['localhost', '0.0.0.0', '169.254.169.254', '10.0.0.1', 'example.com']) {
    assert.throws(() => createForwardShare({ port: 3000, address }), /127\.0\.0\.1 or ::1 only/, address)
  }
})

test('fwd-framing: a header or length cannot smuggle a second request', async (t) => {
  const raw = await listenRaw((socket) => socket.end('HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n'))
  t.after(raw.close)
  const g = connect(makeShare(raw.port))
  const bad = await g.request({ headers: [['accept', 'a\r\n\r\nGET /smuggled HTTP/1.1']] })
  assert.equal(bad.error, 'these headers are not allowed')
  await g.request({ method: 'POST', headers: [['content-length', '0'], ['transfer-encoding', 'chunked']], body: 'GET /smuggled HTTP/1.1\r\n\r\n' })
  await pause(100)
  const wire = raw.received.join('')
  assert.doesNotMatch(wire, /transfer-encoding/i)
  assert.equal(wire.match(/content-length: \d+/gi).length, 1)
  g.send({ t: 'request', id: 90, method: 'POST', path: '/', headers: [], length: 2 })
  g.send({ t: 'body', id: 90 }, Buffer.from('toolong'))
  assert.deepEqual(g.violations, ['body longer than announced'])
})

test('fwd-fresh: every request has its own connection and extra bytes reach nobody', async (t) => {
  const raw = await listenRaw((socket, n) => socket.write(`HTTP/1.1 200 OK\r\ncontent-length: 4\r\n\r\nown${n}HTTP/1.1 200 OK\r\ncontent-length: 6\r\n\r\nPOISON`))
  t.after(raw.close)
  const share = makeShare(raw.port)
  const first = await connect(share).request()
  const second = await connect(share).request()
  assert.deepEqual([first.body, second.body], ['own1', 'own2'])
  assert.ok(raw.received.every((r) => /connection: close/i.test(r)))
})

test('fwd-method: CONNECT, TRACE and unknown methods never reach the app', async (t) => {
  const { app, g } = await setup(t)
  for (const method of ['CONNECT', 'TRACE', 'PROPFIND', 'get']) assert.equal((await g.request({ method })).error, 'this method is not allowed for you', method)
  assert.equal(app.seen.length, 0)
})

test('fwd-scope: a read guest cannot send a method that writes', async (t) => {
  const { app, g } = await setup(t, undefined, { guest: { scope: 'read' } })
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await g.request({ method })).error, 'this method is not allowed for you', method)
  assert.equal((await g.request()).status, 200)
  assert.equal(app.seen.length, 1)
})

test('fwd-sensitive: databases, debuggers and low ports need the explicit flag', () => {
  for (const port of [22, 80, 2375, 5432, 6379, 9229]) assert.throws(() => checkPort(port), /forward-sensitive/, String(port))
  assert.equal(checkPort(5432, { sensitive: true }), 5432)
  assert.equal(checkPort(3000), 3000)
  assert.throws(() => checkPort(70000), /one port number/)
})

test('fwd-headers: identity, address and cookie headers from a guest are dropped', async (t) => {
  const { app, g } = await setup(t, undefined, { headers: [extraHeader('x-app-theme')] })
  const names = ['x-forwarded-for', 'x-forwarded-user', 'x-real-ip', 'forwarded', 'remote-user', 'cookie', 'host', 'proxy-authorization', 'upgrade', 'expect']
  await g.request({ headers: [...names.map((n) => [n, 'forged']), ['x-app-theme', 'dark'], ['authorization', 'Bearer own']] })
  const { headers } = app.seen[0]
  for (const name of names) assert.notEqual(headers[name], 'forged', name)
  assert.deepEqual([headers['x-app-theme'], headers.authorization], ['dark', 'Bearer own'])
  assert.throws(() => extraHeader('Content-Length'))
})

test('fwd-cookies: each guest has its own session with the app and sees no cookie', async (t) => {
  let n = 0
  const { app, share } = await setup(t, (req, res) => {
    if (req.url === '/login') res.writeHead(200, { 'set-cookie': ['sid=' + ++n + '; HttpOnly; Path=/'] })
    res.end()
  })
  const a = connect(share, { subject: 'a' })
  const b = connect(share, { subject: 'b' })
  const login = await a.request({ path: '/login' })
  assert.equal(login.headers['set-cookie'], undefined)
  await b.request({ path: '/me', headers: [['cookie', 'sid=1']] })
  await a.request({ path: '/me' })
  assert.deepEqual(app.seen.map((s) => s.headers.cookie), [undefined, undefined, 'sid=1'])
})

async function socketApp(t, options) {
  const { app, share } = await setup(t, undefined, options)
  const wss = new WebSocketServer({ server: app.server })
  const opened = []
  wss.on('connection', (socket, req) => {
    opened.push(req)
    app.stall = () => socket.pause()
    socket.on('message', (data, binary) => socket.send(data, { binary }))
  })
  t.after(() => { for (const s of wss.clients) s.terminate() })
  return { share, opened, app }
}

test('fwd-upgrade: no socket unless the host allowed it and the guest has full access', async (t) => {
  const off = await socketApp(t)
  const g = connect(off.share)
  g.send({ t: 'socket-open', id: 1, path: '/ws', protocols: [] })
  await g.request({ headers: [['upgrade', 'h2c'], ['connection', 'upgrade']] }).catch(() => {})
  await pause(200)
  assert.equal(off.opened.length, 0)
  assert.equal(off.app.seen.at(-1)?.headers.upgrade, undefined)
  const on = await socketApp(t, { websockets: true })
  const reader = connect(on.share, { scope: 'read' })
  reader.send({ t: 'socket-open', id: 1, path: '/ws', protocols: [] })
  await pause(200)
  assert.equal(on.opened.length, 0)
  const writer = connect(on.share)
  writer.send({ t: 'socket-open', id: 1, path: '/ws', protocols: [] })
  await pause(300)
  writer.send({ t: 'socket-data', id: 1, binary: false }, Buffer.from('ping'))
  await pause(200)
  assert.equal(writer.of(1).find((m) => m.t === 'socket-data')?.bytes.toString(), 'ping')
  writer.guest.setScope('read')
  assert.ok(writer.of(1).some((m) => m.t === 'socket-close'))
})

test('fwd-rate: requests beyond the burst never reach the app', async (t) => {
  const { app, g } = await setup(t, undefined, { limits: limits({ guestBurst: 5, guestPerSecond: 0.001 }) })
  const results = []
  for (let i = 0; i < 12; i++) results.push(await g.request())
  assert.equal(app.seen.length, 5)
  assert.equal(results.at(-1).error, 'too many requests')
})

test('fwd-concurrency: only so many requests are open at once', async (t) => {
  const { app, g } = await setup(t, () => {})
  for (let i = 0; i < 12; i++) g.begin()
  await pause(300)
  assert.equal(app.seen.length, FORWARD_LIMITS.guestRequests)
})

test('fwd-size: an oversized request or response is cut off', async (t) => {
  const { app, g } = await setup(t, (req, res) => res.end(Buffer.alloc(200000, 97)), { limits: limits({ requestBytes: 1000, responseBytes: 50000 }) })
  assert.equal((await g.request({ method: 'POST', body: 'x'.repeat(2000) })).error, 'the request body is too large')
  assert.equal(app.seen.length, 0)
  const r = await g.request()
  assert.equal(r.error, 'the response is too large')
  assert.ok(r.body.length <= 50000)
})

test('fwd-bytes: the whole share stops at its byte allowance', async (t) => {
  const { g } = await setup(t, (req, res) => res.end(Buffer.alloc(40000, 97)), { limits: limits({ shareBytes: 60000 }) })
  assert.equal((await g.request()).error, undefined)
  assert.equal((await g.request()).error, 'the share has used its byte allowance')
  assert.equal((await g.request()).error, 'the share has used its byte allowance')
})

test('fwd-throughput: a guest cannot draw faster than the rate', async (t) => {
  const { g } = await setup(t, (req, res) => res.end(Buffer.alloc(500000, 97)), { limits: limits({ guestByteBurst: 100000, guestBytesPerSecond: 1000 }) })
  const r = await g.request({}, 600)
  assert.equal(r.done, false)
  assert.ok(r.body.length <= 120000, String(r.body.length))
  g.guest.close('test over')
})

test('fwd-backpressure: nothing is read from the app while the guest channel is full', async (t) => {
  let waiting = 10 * 1024 * 1024
  const { g } = await setup(t, (req, res) => res.end(Buffer.alloc(100000, 97)), { guest: { buffered: () => waiting } })
  const n = g.begin()
  await pause(400)
  assert.equal(g.result(n).body.length, 0)
  waiting = 0
  await pause(500)
  assert.equal(g.result(n).body.length, 100000)
})

test('fwd-timeout: an app that never answers is given up on', async (t) => {
  const { g } = await setup(t, () => {}, { limits: limits({ responseTimeoutMs: 200 }) })
  assert.equal((await g.request()).error, 'the app did not answer in time')
})

test('fwd-stall: a request that never ends gives its slot back', async (t) => {
  const { g, app } = await setup(t, undefined, { limits: limits({ responseTimeoutMs: 200, guestRequests: 1 }) })
  g.send({ t: 'request', id: 500, method: 'POST', path: '/', headers: [], length: 10 })
  await pause(400)
  assert.equal(g.of(500).find((m) => m.t === 'error')?.reason, 'the request body did not arrive in time')
  g.send({ t: 'request', id: 501, method: 'GET', path: '/', headers: [], length: 0 })
  g.send({ t: 'end', id: 501 })
  await pause(300)
  assert.equal(app.seen.length, 1)
})

test('fwd-stream: the app receives a body while the guest is still sending it', async (t) => {
  let early = 0
  const app = http.createServer((req, res) => {
    req.on('data', (c) => { early += c.length })
    req.on('end', () => res.end('got ' + early))
  })
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve))
  t.after(() => { app.closeAllConnections(); app.close() })
  const g = connect(makeShare(app.address().port))
  g.send({ t: 'request', id: 900, method: 'POST', path: '/', headers: [], length: 10 })
  g.send({ t: 'body', id: 900 }, Buffer.from('12345'))
  await pause(300)
  assert.equal(early, 5)
  assert.ok(g.of(900).some((m) => m.t === 'credit' && m.size === 5))
  g.send({ t: 'body', id: 900 }, Buffer.from('67890'))
  g.send({ t: 'end', id: 900 })
  await pause(300)
  assert.equal(g.result(900).body, 'got 10')
})

test('fwd-window: a guest cannot make the host hold more than its share of 32 MiB', async (t) => {
  assert.equal(FORWARD_LIMITS.shareBodyBytes, 32 * 1024 * 1024)
  const raw = await listenRaw((socket) => socket.pause())
  t.after(raw.close)
  const share = makeShare(raw.port, { limits: limits({ shareBodyBytes: 64 * 1024, shareRequests: 4 }) })
  const g = connect(share)
  assert.equal(g.window(), 16 * 1024)
  g.send({ t: 'request', id: 1, method: 'POST', path: '/', headers: [], length: 100000 })
  g.send({ t: 'body', id: 1 }, Buffer.alloc(16384))
  g.send({ t: 'body', id: 1 }, Buffer.alloc(16384))
  assert.deepEqual(g.violations, ['body sent past the window'])
  assert.ok(share.usage().held <= 16 * 1024)
  g.guest.close('test over')
  assert.equal(share.usage().held, 0)
})

test('fwd-credit: when the app stops reading, the guest stops being allowed to send', { timeout: 30000 }, async (t) => {
  const raw = await listenRaw((socket) => socket.pause())
  t.after(raw.close)
  const size = 64 * 1024 * 1024
  const share = makeShare(raw.port, { limits: limits({ requestBytes: size, guestByteBurst: size * 2, shareByteBurst: size * 2 }) })
  const g = connect(share)
  const n = g.begin({ method: 'POST', body: Buffer.alloc(size) })
  await pause(2000)
  const sent = g.uploaded(n)
  await pause(500)
  assert.equal(g.uploaded(n), sent)
  assert.ok(sent < size / 2, String(sent))
  assert.ok(share.usage().held <= FORWARD_LIMITS.shareBodyBytes)
  g.guest.close('test over')
})

test('fwd-large: a body larger than the window arrives whole', async (t) => {
  const { g, app } = await setup(t)
  const r = await g.request({ method: 'POST', body: 'y'.repeat(5 * 1024 * 1024) }, 10000)
  assert.equal(r.status, 200)
  assert.equal(app.seen[0].body.length, 5 * 1024 * 1024)
})

test('fwd-slow-body: a body that trickles is cut off in the end', async (t) => {
  const { g } = await setup(t, undefined, { limits: limits({ responseTimeoutMs: 150, bodyTimeoutMs: 400 }) })
  g.send({ t: 'request', id: 700, method: 'POST', path: '/', headers: [], length: 1000 })
  const drip = setInterval(() => g.send({ t: 'body', id: 700 }, Buffer.from('x')), 50)
  await pause(800)
  clearInterval(drip)
  assert.equal(g.of(700).find((m) => m.t === 'error')?.reason, 'the request body took too long')
})

test('fwd-share-concurrency: all guests together are held to the share limit', async (t) => {
  const { app, share } = await setup(t, () => {}, { limits: limits({ shareRequests: 3 }) })
  const guests = [connect(share), connect(share)]
  for (const g of guests) for (let i = 0; i < 3; i++) g.begin()
  await pause(300)
  assert.equal(app.seen.length, 3)
})

test('fwd-share-rate: all guests together are held to the share rate', async (t) => {
  const { app, share } = await setup(t, undefined, { limits: limits({ shareBurst: 3, sharePerSecond: 0.001 }) })
  for (let i = 0; i < 3; i++) for (const g of [connect(share)]) { await g.request(); await g.request() }
  assert.equal(app.seen.length, 3)
})

test('fwd-upload-rate: a guest cannot send faster than the rate', async (t) => {
  const { g } = await setup(t, undefined, { limits: limits({ guestByteBurst: 10000, guestBytesPerSecond: 1 }) })
  assert.equal((await g.request({ method: 'POST', body: 'x'.repeat(50000) })).error, 'too much traffic')
})

test('fwd-response-headers: only listed response headers reach a guest', async (t) => {
  const { g } = await setup(t, (req, res) => res.writeHead(200, { 'set-cookie': 'a=1', 'x-powered-by': 'x', 'access-control-allow-origin': '*', 'service-worker-allowed': '/', refresh: '0; url=https://evil.example/' }).end())
  assert.deepEqual(Object.keys((await g.request()).headers).sort(), ['content-security-policy', 'content-type', 'x-content-type-options'])
})

test('fwd-extra-header: the host cannot add a framing or proxy header to the allow list', () => {
  for (const name of ['host', 'content-length', 'transfer-encoding', 'cookie', 'proxy-authorization', 'sec-fetch-site', 'a b']) assert.throws(() => extraHeader(name), /cannot be forwarded/, name)
})

async function sockets(t, count, options) {
  const made = await socketApp(t, { websockets: true, ...options })
  const g = connect(made.share)
  for (let id = 1; id <= count; id++) g.send({ t: 'socket-open', id, path: '/ws', protocols: [] })
  await pause(400)
  return { ...made, g }
}

test('fwd-sockets: one guest opens only so many sockets', async (t) => {
  assert.equal((await sockets(t, 7)).opened.length, FORWARD_LIMITS.guestSockets)
})

test('fwd-share-sockets: all guests together open only so many sockets', async (t) => {
  const { opened } = await sockets(t, 4, { limits: limits({ shareSockets: 2 }) })
  assert.equal(opened.length, 2)
})

test('fwd-socket-size: an oversized socket message closes the socket', async (t) => {
  const { g } = await sockets(t, 1, { limits: limits({ socketMessageBytes: 1000 }) })
  g.send({ t: 'socket-data', id: 1, binary: true, more: false }, Buffer.alloc(2000))
  assert.equal(g.of(1).find((m) => m.t === 'socket-close')?.code, 1009)
})

test('fwd-socket-idle: a silent socket is closed', async (t) => {
  const { g } = await sockets(t, 1, { limits: limits({ socketIdleMs: 200 }) })
  assert.equal(g.of(1).find((m) => m.t === 'socket-close')?.reason, 'idle')
})

test('fwd-socket-backlog: an app that stops reading does not fill the host', { timeout: 30000 }, async (t) => {
  const { g, share, app } = await sockets(t, 1, { limits: limits({ guestByteBurst: 1e9, shareByteBurst: 1e9 }) })
  app.stall()
  for (let i = 0; i < 400 && !g.of(1).some((m) => m.t === 'socket-close'); i++) {
    for (let part = 0; part < 16; part++) g.send({ t: 'socket-data', id: 1, binary: true, more: part < 15 }, Buffer.alloc(16384))
  }
  assert.equal(g.of(1).find((m) => m.t === 'socket-close')?.reason, 'the app is not keeping up')
  assert.equal(share.usage().sockets, 0)
})

async function streaming(t) {
  let closed = false
  const made = await setup(t, (req, res) => {
    res.writeHead(200)
    const timer = setInterval(() => res.write('tick'), 20)
    res.on('close', () => { closed = true; clearInterval(timer) })
  })
  return { ...made, closed: () => closed }
}

test('fwd-kill: ending a guest cuts a streaming response off at the app', async (t) => {
  const { g, closed } = await streaming(t)
  const n = g.begin()
  await pause(200)
  assert.ok(g.result(n).body.length > 0)
  g.guest.close('panic')
  await pause(200)
  assert.equal(closed(), true)
})

test('fwd-downgrade: losing full access aborts a write in flight', async (t) => {
  const { g, closed } = await streaming(t)
  const n = g.begin({ method: 'POST' })
  await pause(200)
  g.guest.setScope('read')
  await pause(200)
  assert.equal(g.result(n).error, 'your access changed')
  assert.equal(closed(), true)
})

test('fwd-nosniff: every response forbids sniffing, carries the added policy and has a type', async (t) => {
  const { g } = await setup(t, (req, res) => res.writeHead(200, { 'content-security-policy': "default-src *; frame-ancestors *", 'cache-control': 'public, max-age=999', 'x-powered-by': 'x' }).end('alert(1)'))
  const { headers } = await g.request()
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['content-type'], 'application/octet-stream')
  assert.equal(headers['cache-control'], 'no-store')
  assert.equal(headers['x-powered-by'], undefined)
})

test('fwd-policy: the added content policy confines the page and the app cannot widen who frames it', async (t) => {
  const app = await listen((req, res) => res.writeHead(200, { 'content-security-policy': "default-src *; frame-ancestors *" }).end())
  t.after(app.close)
  const g = connect(makeShare(app.port, { frameAncestor: "'self' https://z.example" }))
  const n = g.begin()
  await pause(200)
  const policies = g.of(n).find((m) => m.t === 'response').headers.filter(([name]) => name === 'content-security-policy').map(([, v]) => v)
  assert.equal(policies[0], 'default-src *')
  assert.match(policies[1], /connect-src 'self'.*frame-ancestors 'self' https:\/\/z\.example/)
})

test('fwd-audit: requests and refusals are recorded without query strings or bodies', async (t) => {
  const { g, entries } = await setup(t)
  await g.request({ method: 'POST', path: '/p?token=hunter2', body: 'secretbody' })
  await g.request({ method: 'TRACE', path: '/t?token=hunter2' })
  assert.deepEqual(entries.map((e) => [e.method, e.path, e.status]), [['POST', '/p', 200], ['TRACE', '/t', 'refused']])
  assert.doesNotMatch(JSON.stringify(entries), /hunter2|secretbody/)
})

test('fwd-strict: unknown messages, fields and reused ids end the connection', async (t) => {
  const { share, app } = await setup(t)
  const ends = (header, reason) => {
    const g = connect(share)
    g.send(header)
    g.begin()
    assert.deepEqual(g.violations, [reason])
  }
  ends({ t: 'connect', id: 1 }, 'unreadable message')
  ends({ t: 'request', id: 2, method: 'GET', path: '/', headers: [], length: 0, host: 'evil.example' }, 'unreadable message')
  const g = connect(share)
  await g.request()
  g.send({ t: 'request', id: 1, method: 'GET', path: '/', headers: [], length: 0 })
  assert.deepEqual(g.violations, ['reused request id'])
  await pause(200)
  assert.equal(app.seen.length, 1)
})

test('fwd-confirm: the pairing confirmation says what a grant gives and names a sensitive port', () => {
  const text = pairingSummary({ cap: 'forward', npub: 'npub1x', name: 'n', scopes: ['read'], port: 9229 })
  assert.match(text, /what the app gives someone on this computer/)
  assert.match(text, /9229 is usually Node debugger/)
})
