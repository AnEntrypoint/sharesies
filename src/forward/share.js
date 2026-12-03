import http from 'node:http'
import { WebSocket } from 'ws'
import { TokenBucket } from '../limits.js'
import { FORWARD_LIMITS } from './limits.js'
import { checkAddress, methodAllowed, requestHeaders, responseHeaders, rewriteLocation, validPath, READ_METHODS } from './rules.js'
import { createCookieJar } from './cookies.js'
import { CHUNK_BYTES, encodeMessage, parseGuestMessage } from './messages.js'

const FRESH = Object.freeze({ agent: false, connection: 'close' })
const EMPTY = Buffer.alloc(0)
const METHOD_NAME = /^[A-Z]{1,16}$/
export const TAKEN = 'the forwarded port was taken over by another process'
const SUBPROTOCOL = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/

export function createForwardShare({ port, address = '127.0.0.1', label = '', headers = [], websockets = false, frameAncestor = "'none'", limits = FORWARD_LIMITS, now = Date.now, audit = () => {}, portOwner = null, onTaken = () => {} }) {
  checkAddress(address)
  const bucket = (rate, burst) => new TokenBucket(rate, burst, now)
  const share = {
    requests: bucket(limits.sharePerSecond, limits.shareBurst),
    bytes: bucket(limits.shareBytesPerSecond, limits.shareByteBurst),
    used: 0,
    active: 0,
    held: 0,
    sockets: 0
  }
  const hostname = address === '::1' ? '[::1]' : address
  const authority = 'localhost:' + port
  const window = Math.min(limits.bodyWindowBytes, Math.floor(limits.shareBodyBytes / limits.shareRequests))
  const takenOver = () => {
    if (portOwner?.check() !== 'taken') return false
    onTaken()
    return true
  }

  function guest({ subject, scope: initial, send, buffered = () => 0, violation = () => {} }) {
    const requests = new Map()
    const sockets = new Map()
    const jar = createCookieJar({ now })
    const rate = bucket(limits.guestPerSecond, limits.guestBurst)
    const flow = bucket(limits.guestBytesPerSecond, limits.guestByteBurst)
    const frames = bucket(limits.guestFramesPerSecond, limits.guestFrameBurst)
    const refusals = bucket(limits.guestRefusalsPerSecond, limits.guestRefusalBurst)
    const counts = { requests: 0, bytesIn: 0, bytesOut: 0 }
    let dropped = false
    let scope = initial
    let lastId = 0
    let closed = false

    const post = (header, bytes) => {
      if (!closed) send(encodeMessage(header, bytes))
    }
    const log = (entry) => audit({ subject, ...entry })

    const spend = (amount, direction) => {
      counts[direction] += amount
      share.used += amount
      return share.used <= limits.shareBytes
    }

    const refused = (answer, reason, entry = {}) => {
      if (!refusals.take(1)) return broken('too many refused requests')
      post({ ...answer, reason })
      log({ ...entry, status: 'refused', reason })
    }

    const fail = (id, reason, entry) => refused({ t: 'error', id }, reason, entry)

    function finish(id, outcome) {
      const r = requests.get(id)
      if (!r) return
      requests.delete(id)
      share.active -= 1
      share.held -= r.held
      clearTimeout(r.deadline)
      clearTimeout(r.stall)
      clearTimeout(r.timer)
      clearTimeout(r.wait)
      r.upstream?.destroy()
      log({ method: r.method, path: r.path.split('?')[0], status: outcome ?? r.status, bytesIn: r.received, bytesOut: r.sent })
    }

    const abort = (id, reason) => {
      if (!requests.has(id)) return
      post({ t: 'error', id, reason })
      finish(id, reason)
    }

    function pump(id, r, response) {
      if (!requests.has(id)) return
      if (buffered() > limits.bufferedBytes) {
        r.wait = setTimeout(() => pump(id, r, response), limits.drainMs)
        return
      }
      if (!r.pending?.length) {
        const chunk = response.read()
        if (chunk === null) {
          if (response.readableEnded) {
            post({ t: 'end', id })
            return finish(id)
          }
          response.once(response.complete ? 'end' : 'readable', () => pump(id, r, response))
          return
        }
        r.pending = chunk
      }
      const part = r.pending.subarray(0, CHUNK_BYTES)
      if (!flow.take(part.length) || !share.bytes.take(part.length)) {
        r.wait = setTimeout(() => pump(id, r, response), limits.drainMs)
        return
      }
      r.pending = r.pending.subarray(part.length)
      r.sent += part.length
      if (r.sent > limits.responseBytes) return abort(id, 'the response is too large')
      if (!spend(part.length, 'bytesOut')) return abort(id, 'the share has used its byte allowance')
      post({ t: 'body', id }, part)
      r.wait = setImmediate(() => pump(id, r, response))
    }

    const settleBody = (r) => {
      clearTimeout(r.stall)
      clearTimeout(r.deadline)
    }

    function respond(id, r, response) {
      if (takenOver()) return abort(id, TAKEN)
      if (response.statusCode < 200 || response.statusCode > 599) return abort(id, 'the app answered with an impossible status')
      clearTimeout(r.timer)
      settleBody(r)
      r.status = response.statusCode
      jar.store(response.headers['set-cookie'])
      const out = responseHeaders(response.headers, { frameAncestor })
      const location = response.headers.location
      if (location !== undefined) {
        const rewritten = rewriteLocation(location, port)
        if (rewritten === null) {
          log({ method: r.method, path: r.path.split('?')[0], status: 'redirect blocked' })
          return abort(id, 'the app redirected outside the shared port: ' + String(location).split('?')[0].slice(0, 200))
        }
        out.push(['location', rewritten])
      }
      post({ t: 'response', id, status: response.statusCode, headers: out })
      response.on('error', () => abort(id, 'the app closed the response'))
      response.on('aborted', () => abort(id, 'the app closed the response'))
      pump(id, r, response)
    }

    const awaitBody = (id, r) => {
      clearTimeout(r.stall)
      r.stall = setTimeout(() => abort(id, 'the request body did not arrive in time'), limits.responseTimeoutMs)
    }

    function connectApp(id, r, headers) {
      const outgoing = { ...headers, host: authority, connection: FRESH.connection, 'accept-encoding': 'identity' }
      const cookie = jar.header(r.path)
      if (cookie) outgoing.cookie = cookie
      if (!READ_METHODS.includes(r.method)) outgoing.origin = 'http://' + authority
      if (r.length || !READ_METHODS.includes(r.method)) outgoing['content-length'] = String(r.length)
      try {
        r.upstream = http.request({ host: address, port, method: r.method, path: r.path, headers: outgoing, agent: FRESH.agent, setHost: false, insecureHTTPParser: false })
      } catch {
        return abort(id, 'the request could not be written')
      }
      r.upstream.on('response', (response) => respond(id, r, response))
      r.upstream.on('upgrade', (_, socket) => {
        socket.destroy()
        abort(id, 'the app tried to upgrade the connection')
      })
      r.upstream.on('error', () => abort(id, 'the app is not answering'))
      r.deadline = setTimeout(() => abort(id, 'the request body took too long'), limits.bodyTimeoutMs)
      awaitBody(id, r)
    }

    function takeBody(id, r, bytes) {
      if (!bytes.length) return broken('empty body frame')
      r.received += bytes.length
      if (r.received > r.length) return broken('body longer than announced')
      if (r.held + bytes.length > window) return broken('body sent past the window')
      if (!flow.take(bytes.length) || !share.bytes.take(bytes.length)) return abort(id, 'too much traffic')
      if (!spend(bytes.length, 'bytesIn')) return abort(id, 'the share has used its byte allowance')
      r.held += bytes.length
      share.held += bytes.length
      awaitBody(id, r)
      gather(r, bytes)
      flush(id, r)
    }

    function gather(r, bytes) {
      const need = r.fill + bytes.length
      if (need > r.store.length) {
        const grown = Buffer.allocUnsafe(Math.min(window - (r.held - need), Math.max(need, r.store.length * 2)))
        r.store.copy(grown, 0, 0, r.fill)
        r.store = grown
      }
      bytes.copy(r.store, r.fill)
      r.fill = need
    }

    function gathered(r) {
      const chunk = r.fill === r.store.length ? r.store : Buffer.from(r.store.subarray(0, r.fill))
      r.store = EMPTY
      r.fill = 0
      return chunk
    }

    function flush(id, r) {
      if (r.writing || !r.fill || r.ended) return
      const chunk = gathered(r)
      r.writing = true
      r.upstream.write(chunk, () => {
        r.writing = false
        release(id, r, chunk.length)
        if (requests.get(id) === r) flush(id, r)
      })
    }

    function release(id, r, amount) {
      if (requests.get(id) !== r) return
      r.held -= amount
      share.held -= amount
      if (r.ended) return
      awaitBody(id, r)
      post({ t: 'credit', id, size: amount })
    }

    function endBody(id, r) {
      if (r.received !== r.length) return broken('body shorter than announced')
      if (r.fill) r.upstream.write(gathered(r))
      r.ended = true
      settleBody(r)
      if (r.status === null) r.timer = setTimeout(() => abort(id, 'the app did not answer in time'), limits.responseTimeoutMs)
      r.upstream.end()
    }

    function open(id, header) {
      const entry = { method: METHOD_NAME.test(header.method) ? header.method : 'other', path: typeof header.path === 'string' ? header.path.split('?')[0].slice(0, 200) : '' }
      if (!methodAllowed(header.method, scope)) return fail(id, 'this method is not allowed for you', entry)
      if (!validPath(header.path)) return fail(id, 'this path is not allowed', entry)
      const clean = requestHeaders(header.headers, headers)
      if (!clean) return fail(id, 'these headers are not allowed', entry)
      if (!Number.isSafeInteger(header.length) || header.length < 0 || header.length > limits.requestBytes) return fail(id, 'the request body is too large', entry)
      if (requests.size >= limits.guestRequests) return fail(id, 'too many requests at once', entry)
      if (share.active >= limits.shareRequests) return fail(id, 'the share is busy', entry)
      if (!share.requests.take(1)) return fail(id, 'too many requests to this share', entry)
      if (share.used >= limits.shareBytes) return fail(id, 'the share has used its byte allowance', entry)
      if (takenOver()) return fail(id, TAKEN, entry)
      counts.requests += 1
      share.active += 1
      const r = { method: header.method, path: header.path, length: header.length, received: 0, held: 0, sent: 0, status: null, ended: false, writing: false, store: EMPTY, fill: 0 }
      requests.set(id, r)
      connectApp(id, r, clean)
    }

    function closeSocket(id, code, reason) {
      const s = sockets.get(id)
      if (!s) return
      sockets.delete(id)
      share.sockets -= 1
      clearTimeout(s.idle)
      s.socket.terminate()
      post({ t: 'socket-close', id, code, reason })
      log({ method: 'WEBSOCKET', path: s.path, status: reason })
    }

    function openSocket(id, header) {
      const refuse = (reason) => refused({ t: 'socket-close', id, code: 1008 }, reason, { method: 'WEBSOCKET', path: '' })
      if (!rate.take(1)) return refuse('too many requests')
      if (!websockets) return refuse('web sockets are not shared')
      if (scope !== 'full') return refuse('web sockets need full access')
      if (!validPath(header.path) || header.path.includes('#')) return refuse('this path is not allowed')
      const protocols = Array.isArray(header.protocols) ? header.protocols : []
      if (protocols.length > 8 || !protocols.every((p) => typeof p === 'string' && SUBPROTOCOL.test(p))) return refuse('these protocols are not allowed')
      if (sockets.size >= limits.guestSockets || share.sockets >= limits.shareSockets) return refuse('too many web sockets')
      if (!share.requests.take(1)) return refuse('too many requests to this share')
      if (takenOver()) return refuse(TAKEN)
      const cookie = jar.header(header.path)
      let socket
      try {
        socket = new WebSocket(`ws://${hostname}:${port}${header.path}`, protocols, {
          perMessageDeflate: false, followRedirects: false, maxPayload: limits.socketMessageBytes, handshakeTimeout: limits.responseTimeoutMs,
          headers: { host: authority, origin: 'http://' + authority, ...(cookie ? { cookie } : {}) }
        })
      } catch {
        return refuse('the socket could not be opened')
      }
      const s = { socket, path: header.path.split('?')[0], parts: [], size: 0, fragments: 0, idle: null }
      const touch = () => {
        clearTimeout(s.idle)
        s.idle = setTimeout(() => closeSocket(id, 1001, 'idle'), limits.socketIdleMs)
        s.idle.unref?.()
      }
      s.touch = touch
      sockets.set(id, s)
      share.sockets += 1
      touch()
      socket.on('open', () => post({ t: 'socket-open', id, protocol: socket.protocol }))
      socket.on('error', () => closeSocket(id, 1011, 'the app socket failed'))
      socket.on('close', (code) => closeSocket(id, code === 1005 ? 1000 : code, 'closed by the app'))
      socket.on('message', (data, binary) => {
        touch()
        if (!flow.take(data.length) || !share.bytes.take(data.length)) return closeSocket(id, 1008, 'too much traffic')
        if (buffered() > limits.bufferedBytes * 4) return closeSocket(id, 1008, 'you are not keeping up')
        if (!spend(data.length, 'bytesOut')) return closeSocket(id, 1008, 'the share has used its byte allowance')
        for (let at = 0; at === 0 || at < data.length; at += CHUNK_BYTES) post({ t: 'socket-data', id, binary, more: at + CHUNK_BYTES < data.length }, data.subarray(at, at + CHUNK_BYTES))
      })
    }

    function socketData(id, header, bytes) {
      const s = sockets.get(id)
      if (!s) return
      s.touch()
      s.size += bytes.length
      s.fragments += 1
      if (s.fragments > limits.socketFragments) return closeSocket(id, 1009, 'too many fragments')
      if (s.size > limits.socketMessageBytes) return closeSocket(id, 1009, 'the message is too large')
      if (!flow.take(bytes.length) || !share.bytes.take(bytes.length)) return closeSocket(id, 1008, 'too much traffic')
      if (!spend(bytes.length, 'bytesIn')) return closeSocket(id, 1008, 'the share has used its byte allowance')
      if (bytes.length) s.parts.push(bytes)
      if (header.more) return
      if (s.socket.bufferedAmount > limits.socketBacklogBytes) return closeSocket(id, 1008, 'the app is not keeping up')
      if (s.socket.readyState === 1) s.socket.send(Buffer.concat(s.parts), { binary: header.binary === true })
      s.parts = []
      s.size = 0
      s.fragments = 0
    }

    const broken = (reason) => {
      dropped = true
      log({ method: '', path: '', status: 'refused', reason })
      violation(reason)
    }

    post({ t: 'share', label, scope, limits: { window, requestBytes: limits.requestBytes, responseBytes: limits.responseBytes, requests: limits.guestRequests }, websockets })

    return {
      counts: () => ({ ...counts }),
      receive(payload) {
        if (closed || dropped) return
        if (!frames.take(1)) return broken('too many messages')
        const message = parseGuestMessage(payload)
        if (!message) return broken('unreadable message')
        const { header, bytes } = message
        const { t, id } = header
        if (t === 'request' || t === 'socket-open') {
          if (id <= lastId) return broken('reused request id')
          lastId = id
          if (t === 'socket-open') return openSocket(id, header)
          if (!rate.take(1)) return fail(id, 'too many requests')
          return open(id, header)
        }
        if (t === 'socket-data') return socketData(id, header, bytes)
        if (t === 'socket-close') return closeSocket(id, 1000, 'closed by the guest')
        const r = requests.get(id)
        if (!r) return
        if (t === 'abort') return finish(id, 'aborted by the guest')
        if (r.ended) return broken('body after end')
        if (t === 'body') return takeBody(id, r, bytes)
        endBody(id, r)
      },
      setScope(next) {
        if (next === scope) return
        scope = next
        for (const [id, r] of requests) if (!methodAllowed(r.method, scope)) abort(id, 'your access changed')
        if (scope !== 'full') for (const id of [...sockets.keys()]) closeSocket(id, 1008, 'your access changed')
        post({ t: 'share', label, scope, websockets })
      },
      close(reason) {
        for (const id of [...requests.keys()]) abort(id, reason)
        for (const id of [...sockets.keys()]) closeSocket(id, 1001, reason)
        post({ t: 'notice', reason })
        closed = true
        return counts
      }
    }
  }

  return { guest, usage: () => ({ bytes: share.used, requests: share.active, held: share.held, sockets: share.sockets }) }
}
