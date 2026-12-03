import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import v8 from 'node:v8'
import vm from 'node:vm'
import { WebSocketServer } from 'ws'
import { connect, listen, listenRaw, makeShare, pause, rng } from './fixtures.mjs'
import { FORWARD_LIMITS } from './limits.js'
import { encodeMessage } from './messages.js'

const limits = (change) => ({ ...FORWARD_LIMITS, ...change })
const roomy = limits({ guestPerSecond: 1e6, guestBurst: 1e6, sharePerSecond: 1e6, shareBurst: 1e6, guestFramesPerSecond: 1e9, guestFrameBurst: 1e9, guestRefusalBurst: 1e9 })
const OK = 'HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok'

async function raw(t, answer = OK, options = {}) {
  const app = await listenRaw((socket) => socket.end(answer))
  t.after(app.close)
  const entries = []
  const share = makeShare(app.port, { limits: roomy, audit: (e) => entries.push(e), ...options })
  return { app, share, entries, g: connect(share) }
}

function oneRequest(text, port) {
  const end = text.indexOf('\r\n\r\n')
  assert.ok(end > 0, text)
  const [line, ...fields] = text.slice(0, end).split('\r\n')
  assert.match(line, /^(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE) \/[\x21-\x7e]* HTTP\/1\.1$/)
  const names = fields.map((f) => f.slice(0, f.indexOf(':')).toLowerCase())
  for (const f of fields) assert.match(f, /^[!#$%&'*+.^_`|~0-9A-Za-z-]+: [\t\x20-\x7e\x80-\xff]*$/)
  assert.equal(names.filter((n) => n === 'host').length, 1)
  assert.equal(fields[names.indexOf('host')], 'host: localhost:' + port)
  assert.ok(names.filter((n) => n === 'content-length').length <= 1)
  for (const banned of ['transfer-encoding', 'upgrade', 'expect', 'te', 'trailer', 'forwarded', 'x-forwarded-host', 'x-forwarded-for']) assert.ok(!names.includes(banned), banned)
  assert.equal(fields[names.indexOf('connection')], 'connection: close')
  const length = names.includes('content-length') ? Number(fields[names.indexOf('content-length')].split(': ')[1]) : 0
  assert.equal(text.length - end - 4, length, 'bytes after the announced body: ' + text)
  return { line, fields }
}

test('atk-request: no path, method or header a guest sends yields anything but one well formed request', { timeout: 60000 }, async (t) => {
  const { app, g } = await raw(t)
  const paths = ['/\r\nHost: evil', '/ HTTP/1.1\r\nX: y', '/a\tb', '/a\u0000', '/\u00e9', '/\u202e', '/\u010d\u010a', '/%0d%0aX:%20y', '/%2e%2e%2f%2e%2e/etc/passwd', '/..%5c..%5c', '/\\evil.example/', '/%00', '/;/..;/admin', '/@evil.example/', '/?u=http://evil.example', '/' + 'a'.repeat(8191), '/' + 'a'.repeat(8192), '/#x', '', null, 7, ['/'], { toString: 'x' }]
  const methods = ['CONNECT', 'TRACE', 'get', 'GET ', 'GET / HTTP/1.1\r\n\r\nGET', 'PRI', '__proto__', 'constructor', '', null, 1, ['GET'], 'M-SEARCH', 'UPGRADE']
  const headers = [
    [['Host', 'evil.example']], [['host', 'a'], ['HOST', 'b']], [['content-length', '100']], [['Content-Length ', '4']], [['transfer-encoding', 'chunked']],
    [['transfer-encoding ', 'chunked']], [['te', 'trailers']], [['upgrade', 'h2c']], [['connection', 'keep-alive']], [['expect', '100-continue']],
    [['accept', 'a\r\nTransfer-Encoding: chunked']], [['accept', 'a\nX: y']], [['accept', 'a\r b']], [['accept', 'a\u0000b']], [['accept', 'a\r\n folded']],
    [['accept\r\n', 'a']], [['accept:', 'a']], [['acc ept', 'a']], [[' accept', 'a']], [['', 'a']], [['x-forwarded-host', 'evil']], [['x-forwarded-for', '127.0.0.1']],
    [['forwarded', 'host=evil']], [['origin', 'http://evil']], [['cookie', 'a=b']], [['accept', '\u0100']], [['accept', 'a'.repeat(33000)]],
    [['accept', 'a'], ['accept', 'b']], [['__proto__', 'x']], [['constructor', 'x']], Array.from({ length: 101 }, () => ['accept', 'a']), [['accept']], [[1, 2]], 'accept: a', null
  ]
  let id = 0
  const send = async (header, body) => {
    id += 1
    g.send({ t: 'request', id, method: 'GET', path: '/', headers: [], length: 0, ...header })
    if (body) g.send({ t: 'body', id }, Buffer.from(body))
    g.send({ t: 'end', id })
    for (let i = 0; i < 200 && !g.result(id).done; i++) await pause(5)
    return g.result(id)
  }
  for (const path of paths) await send({ path })
  for (const method of methods) assert.equal((await send({ method })).error, 'this method is not allowed for you', String(method))
  for (const list of headers) await send({ headers: list })
  const smuggled = 'GET /smuggled HTTP/1.1\r\nHost: x\r\n\r\n'
  await send({ method: 'POST', length: smuggled.length }, smuggled)
  await send({ method: 'POST', headers: [['content-type', 'text/plain']], length: 5 }, '0\r\n\r\n')
  await send({ length: smuggled.length }, smuggled)
  assert.deepEqual(g.violations, [])
  await pause(200)
  assert.ok(app.received.length > 20, String(app.received.length))
  for (const text of app.received) {
    const { fields } = oneRequest(text, app.port)
    assert.ok(!fields.some((f) => /evil/.test(f)), text)
  }
})

test('atk-response: a hostile app cannot split, smuggle or widen what the guest is given', { timeout: 60000 }, async (t) => {
  const second = 'HTTP/1.1 200 OK\r\nx-second: 1\r\ncontent-length: 6\r\n\r\nSECOND'
  const corpus = {
    'two responses': OK + second,
    'length and chunked': 'HTTP/1.1 200 OK\r\ncontent-length: 4\r\ntransfer-encoding: chunked\r\n\r\n0\r\n\r\n' + second,
    'two lengths': 'HTTP/1.1 200 OK\r\ncontent-length: 2\r\ncontent-length: 40\r\n\r\nok' + second,
    'folded header': 'HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\n  set-cookie: a=1\r\ncontent-length: 2\r\n\r\nok',
    'bare line feeds': 'HTTP/1.1 200 OK\ncontent-length: 2\n\nok',
    'bare carriage return': 'HTTP/1.1 200 OK\r\ncontent-type: a\rx-evil: 1\r\ncontent-length: 2\r\n\r\nok',
    'null in header': 'HTTP/1.1 200 OK\r\ncontent-type: a\u0000b\r\ncontent-length: 2\r\n\r\nok',
    'space before colon': 'HTTP/1.1 200 OK\r\ncontent-length : 2\r\n\r\nok',
    'bad chunk size': 'HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\nzz\r\nok\r\n0\r\n\r\n',
    'short body': 'HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nok',
    'huge header': 'HTTP/1.1 200 OK\r\ncontent-type: ' + 'a'.repeat(100000) + '\r\ncontent-length: 2\r\n\r\nok',
    'many headers': 'HTTP/1.1 200 OK\r\n' + 'x: y\r\n'.repeat(5000) + 'content-length: 2\r\n\r\nok',
    'status 000': 'HTTP/1.1 000 No\r\ncontent-length: 2\r\n\r\nok',
    'status 101': 'HTTP/1.1 101 Switching\r\ncontent-length: 2\r\n\r\nok',
    'status 199': 'HTTP/1.1 199 Odd\r\ncontent-length: 2\r\n\r\nok',
    'status 999': 'HTTP/1.1 999 Odd\r\ncontent-length: 2\r\n\r\nok',
    'upgrade': 'HTTP/1.1 101 Switching\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\nraw',
    'endless continue': 'HTTP/1.1 100 Continue\r\n\r\n'.repeat(50),
    'not http': 'SSH-2.0-OpenSSH\r\n',
    'nothing': '',
    'reporting policy': 'HTTP/1.1 200 OK\r\ncontent-security-policy: default-src *; report-uri https://evil.example/r; report-to g, script-src *; REPORT-URI //evil.example\r\ncontent-security-policy: report-uri https://evil.example/2\r\ncontent-length: 2\r\n\r\nok',
    'other headers': 'HTTP/1.1 200 OK\r\nrefresh: 0;url=http://127.0.0.1:1/\r\nlink: <http://evil.example/>; rel=preconnect\r\nreport-to: {}\r\nnel: {}\r\nreporting-endpoints: a="https://evil.example"\r\ncontent-security-policy-report-only: default-src *; report-uri https://evil.example\r\naccess-control-allow-origin: *\r\nset-cookie: s=1\r\nclear-site-data: "*"\r\ncontent-length: 2\r\n\r\nok'
  }
  for (const [name, answer] of Object.entries(corpus)) {
    const { g, share } = await raw(t, answer)
    const r = await g.request({}, 3000)
    assert.ok(r.done, name)
    assert.doesNotMatch(r.body, /SECOND|x-second/, name)
    assert.equal(g.messages.filter((m) => m.t === 'response').length <= 1, true, name)
    if (r.status !== undefined) {
      assert.ok(r.status >= 200 && r.status <= 599, name + ' ' + r.status)
      const sent = JSON.stringify(g.messages.filter((m) => m.t === 'response').map((m) => m.headers))
      assert.doesNotMatch(sent, /evil\.example|set-cookie|x-evil|x-second|refresh|clear-site|allow-origin|report/i, name)
    }
    assert.equal(share.usage().requests, 0, name)
  }
})

test('atk-redirect: every hop of a loop is a request of its own, and no other local port is ever named', async (t) => {
  const other = await listen((req, res) => res.end('secret'))
  t.after(other.close)
  let to = '/'
  const app = await listen((req, res) => res.writeHead(307, { location: to }).end())
  t.after(app.close)
  const g = connect(makeShare(app.port, { limits: limits({ guestBurst: 20, guestPerSecond: 0.001 }) }))
  for (let i = 0; i < 40; i++) await g.request()
  assert.equal(app.seen.length, 20)
  const g2 = connect(makeShare(app.port, { limits: roomy }))
  for (to of ['http://localhost:' + other.port + '/', 'http://127.0.0.1.:' + other.port + '/', 'http://[::ffff:127.0.0.1]:' + app.port + '/', 'http://2130706433:' + other.port + '/', 'http://localhost:' + app.port + '@evil.example/', 'http://localhost:' + app.port + '/..//evil.example', 'HTTP://LOCALHOST:' + app.port + '\\\\evil.example', '\\\\evil.example', ' //evil.example', 'file:///etc/passwd', 'data:text/html,x', 'ws://localhost:' + app.port + '/']) {
    const r = await g2.request()
    const location = r.headers.location
    assert.ok(location === undefined || (location.startsWith('/') && !location.startsWith('//')), to + ' -> ' + location)
  }
  assert.equal(other.seen.length, 0)
})

test('atk-neighbours: one guest never sees another guest cookie, header or response', async (t) => {
  const app = await listen((req, res) => {
    const who = req.headers.authorization || req.headers.cookie || 'nobody'
    res.writeHead(200, { 'set-cookie': 'seen=' + (req.headers.authorization || 'x') + '; Path=/', etag: '"1"' })
    res.end(who)
  })
  t.after(app.close)
  const share = makeShare(app.port, { limits: roomy })
  const a = connect(share, { subject: 'a'.repeat(64) })
  const b = connect(share, { subject: 'b'.repeat(64) })
  await a.request({ headers: [['authorization', 'alice']] })
  assert.equal((await b.request()).body, 'nobody')
  assert.equal((await a.request()).body, 'seen=alice')
  const again = connect(share, { subject: 'a'.repeat(64) })
  assert.equal((await again.request()).body, 'nobody')
  assert.ok(!b.messages.some((m) => m.bytes.includes('alice')))
})

test('atk-refusals: a guest repeating refused requests cannot fill the audit log', async (t) => {
  const app = await listen((req, res) => res.end('x'))
  t.after(app.close)
  const entries = []
  const share = makeShare(app.port, { audit: (e) => entries.push(e), websockets: false })
  const g = connect(share)
  for (let id = 1; id <= 20000; id += 2) {
    g.send({ t: 'request', id, method: 'X'.repeat(4000), path: '/', headers: [], length: 0 })
    g.send({ t: 'socket-open', id: id + 1, path: '/', protocols: [] })
  }
  assert.ok(entries.length <= FORWARD_LIMITS.guestBurst + 5, String(entries.length))
  assert.ok(JSON.stringify(entries).length < 100000, String(JSON.stringify(entries).length))
  assert.ok(g.messages.length <= 2 * FORWARD_LIMITS.guestBurst + 10, String(g.messages.length))
  assert.equal(g.violations.length, 1)
})

test('atk-frames: a guest cannot send frames without end', async (t) => {
  const app = await listen((req, res) => res.end('x'))
  t.after(app.close)
  const g = connect(makeShare(app.port))
  for (let i = 0; i < 20000 && !g.violations.length; i++) g.send({ t: 'abort', id: 999999 })
  assert.deepEqual(g.violations, ['too many messages'])
})

test('atk-empty-body: empty body frames neither pile up nor keep a request alive', { timeout: 30000 }, async (t) => {
  const app = await listenRaw((socket) => socket.pause())
  t.after(app.close)
  const share = makeShare(app.port, { limits: { ...roomy, responseTimeoutMs: 200 } })
  const g = connect(share)
  g.send({ t: 'request', id: 1, method: 'POST', path: '/', headers: [], length: 10 })
  g.send({ t: 'body', id: 1 })
  assert.deepEqual(g.violations, ['empty body frame'])
})

test('atk-small-body: a body sent a byte at a time costs the host only its bytes', { timeout: 60000 }, async (t) => {
  const app = await listenRaw((socket) => socket.pause())
  t.after(app.close)
  const size = 600000
  const share = makeShare(app.port, { limits: { ...roomy, requestBytes: size * 2, guestByteBurst: 1e9, shareByteBurst: 1e9 } })
  const g = connect(share)
  g.send({ t: 'request', id: 1, method: 'POST', path: '/', headers: [], length: size })
  const frame = encodeMessage({ t: 'body', id: 1 }, Buffer.from('x'))
  v8.setFlagsFromString('--expose-gc')
  const collect = vm.runInNewContext('gc')
  collect()
  const before = process.memoryUsage()
  for (let i = 0; i < size; i++) g.guest.receive(frame)
  collect()
  const after = process.memoryUsage()
  const grown = (after.heapUsed + after.arrayBuffers - before.heapUsed - before.arrayBuffers) / 1048576
  assert.deepEqual(g.violations, [])
  assert.ok(grown < 80, 'grew ' + grown.toFixed(0) + ' MiB')
  g.guest.close('over')
})

test('atk-small-body-whole: a body sent in small pieces arrives whole and in order', async (t) => {
  const app = await listen((req, res, entry) => res.end(entry.body))
  t.after(app.close)
  const g = connect(makeShare(app.port, { limits: roomy }))
  const body = randomBytes(30000).toString('hex')
  g.send({ t: 'request', id: 1, method: 'POST', path: '/', headers: [], length: body.length })
  for (let at = 0, n = 1; at < body.length; at += n, n = (n % 97) + 1) g.send({ t: 'body', id: 1 }, Buffer.from(body.slice(at, at + n)))
  g.send({ t: 'end', id: 1 })
  for (let i = 0; i < 300 && !g.result(1).done; i++) await pause(10)
  assert.equal(g.result(1).body, body)
})

test('atk-fragments: a web socket message cannot be sent as endless fragments', async (t) => {
  const app = await listen((req, res) => res.end('x'))
  const wss = new WebSocketServer({ server: app.server })
  t.after(() => { wss.close(); app.close() })
  const g = connect(makeShare(app.port, { websockets: true, limits: roomy }))
  g.send({ t: 'socket-open', id: 1, path: '/', protocols: [] })
  await pause(200)
  for (let i = 0; i < 100000 && !g.of(1).some((m) => m.t === 'socket-close'); i++) g.send({ t: 'socket-data', id: 1, binary: true, more: true })
  assert.equal(g.of(1).find((m) => m.t === 'socket-close')?.reason, 'too many fragments')
})

test('atk-fuzz: random and broken forwarding frames never throw, leak a slot or reach the app malformed', { timeout: 120000 }, async (t) => {
  const app = await listenRaw((socket) => socket.end(OK))
  t.after(app.close)
  const share = makeShare(app.port, { limits: roomy, websockets: true, headers: ['x-a'] })
  const random = rng(20261203)
  const pick = (list) => list[random(list.length)]
  const values = () => pick([0, 1, -1, 1.5, 2 ** 53, 1e308, null, true, '', '/', 'GET', 'POST', [], {}, [[]], [['accept', 'a']], 'a'.repeat(random(300)), '\r\n', { toString: 1 }, [null], 10485761])
  let id = 0
  for (let round = 0; round < 400; round++) {
    const g = connect(share)
    for (let i = 0; i < 60; i++) {
      if (random(2)) {
        g.send({ t: 'request', id: ++id, method: pick(['GET', 'POST']), path: '/', headers: [], length: random(2) * 3 })
        if (random(2)) g.send({ t: 'body', id }, Buffer.from('abc'.slice(0, 1 + random(3))))
        if (random(2)) g.send({ t: 'end', id })
        if (g.violations.length) break
        continue
      }
      const type = pick(['request', 'body', 'end', 'abort', 'socket-open', 'socket-data', 'socket-close', 'share', 'credit', '__proto__', 7])
      const shapes = { request: ['method', 'path', 'headers', 'length'], body: [], end: [], abort: [], 'socket-open': ['path', 'protocols'], 'socket-data': ['binary', 'more'], 'socket-close': ['code'] }
      const known = Object.hasOwn(shapes, type) ? shapes[type] : ['x']
      const header = { t: type, id: random(4) ? pick([++id, id, id - 1, id + 5]) : values() }
      for (const name of known) header[name] = random(3) ? pick({ method: ['GET', 'POST'], path: ['/', '/a?b'], headers: [[]], length: [0, 3, 10], protocols: [[]], binary: [true], more: [false, true], code: [1000] }[name] ?? [1]) : values()
      if (!random(30)) header.extra = 1
      let frame = encodeMessage(header, random(2) ? randomBytes(random(4) ? random(12) : 0) : null)
      const damage = random(40)
      if (damage === 0) frame = frame.subarray(0, random(frame.length))
      if (damage === 1) frame = randomBytes(random(80))
      if (damage === 2) frame.writeUInt32BE(pick([0xffffffff, 0, frame.length, 49153]), 0)
      if (damage === 3) frame[random(frame.length)] ^= 1 << random(8)
      g.guest.receive(frame)
      if (g.violations.length) break
    }
    await pause(5)
    g.guest.close('over')
  }
  assert.deepEqual([share.usage().requests, share.usage().sockets, share.usage().held], [0, 0, 0])
  await pause(300)
  assert.ok(app.received.length > 100, 'the fuzzer barely reached the app: ' + app.received.length)
  for (const text of app.received.filter((r) => /^[A-Z]+ /.test(r) && !/upgrade: websocket/i.test(r))) assert.match(text, /^(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE) \//)
})

test('atk-socket-request: a web socket opening cannot add headers, move hosts or follow a redirect', { timeout: 60000 }, async (t) => {
  const other = await listen((req, res) => res.end('secret'))
  t.after(other.close)
  const app = await listenRaw((socket) => socket.end('HTTP/1.1 302 Found\r\nlocation: ws://127.0.0.1:' + other.port + '/\r\ncontent-length: 0\r\n\r\n'))
  t.after(app.close)
  const g = connect(makeShare(app.port, { websockets: true, limits: { ...roomy, guestSockets: 1000, shareSockets: 1000 } }))
  const opens = ['/\r\nHost: evil', '/ x', '//127.0.0.1:' + other.port + '/', '/\\\\127.0.0.1:' + other.port + '/', '/@127.0.0.1:' + other.port, '/..//..//x', '/%0d%0aX:y', '/ok'].map((path) => ({ path, protocols: [] }))
    .concat([['a\r\nHost: evil'], ['a, b'], ['a b'], ['a', 'a'], [''], [null], 'a', ['x'.repeat(65)]].map((protocols) => ({ path: '/', protocols })))
  opens.forEach((open, i) => g.send({ t: 'socket-open', id: i + 1, ...open }))
  await pause(600)
  assert.equal(g.messages.filter((m) => m.t === 'socket-close').length, opens.length)
  assert.equal(other.seen.length, 0)
  assert.ok(app.received.length >= 4, String(app.received.length))
  for (const text of app.received) {
    const [line, ...fields] = text.split('\r\n\r\n')[0].toLowerCase().split('\r\n')
    assert.match(line, /^get \/[\x21-\x7e]* http\/1\.1$/)
    assert.deepEqual(fields.filter((f) => /^(host|origin):/i.test(f)).sort(), ['host: localhost:' + app.port, 'origin: http://localhost:' + app.port])
    assert.ok(!text.includes('evil'), text)
  }
})
