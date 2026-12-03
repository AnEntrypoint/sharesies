import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { createForwardShare } from './share.js'
import { encodeMessage, readMessage } from './messages.js'

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function rng(seed) {
  let state = seed >>> 0 || 1
  return (below) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) % Math.max(1, below)
  }
}

export async function takePort(port) {
  const code = "require('http').createServer((q, s) => { console.log(q.url); s.end('thief') }).listen(" + port + ", '127.0.0.1', () => console.log('ready'))"
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  const seen = []
  const closed = new Promise((resolve) => child.once('exit', resolve))
  await new Promise((resolve, reject) => {
    child.once('exit', () => reject(new Error('the second process did not get the port')))
    child.stdout.on('data', (data) => {
      for (const line of String(data).split('\n').filter(Boolean)) line === 'ready' ? resolve() : seen.push(line)
    })
  })
  return { seen, closed, close: () => child.kill('SIGKILL') }
}

export async function listen(handler) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString(), res }
      seen.push(entry)
      handler(req, res, entry)
    })
  })
  let connections = 0
  server.on('connection', () => { connections += 1 })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, seen, port: server.address().port, connections: () => connections, close: () => { server.closeAllConnections(); server.close() } }
}

export async function listenRaw(respond) {
  const received = []
  const open = new Set()
  const server = net.createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {})
    socket.on('data', (data) => {
      received.push(data.toString('latin1'))
      respond(socket, received.length)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { received, port: server.address().port, close: () => { for (const s of open) s.destroy(); server.close() } }
}

export function connect(share, { subject = 'a'.repeat(64), scope = 'full', buffered } = {}) {
  const messages = []
  const violations = []
  const uploads = new Map()
  let window = 0
  let guest = null
  const feed = (n) => {
    const u = uploads.get(n)
    while (u && u.at < u.bytes.length && u.credit > 0) {
      const part = u.bytes.subarray(u.at, u.at + Math.min(16384, u.credit))
      u.at += part.length
      u.credit -= part.length
      guest.receive(encodeMessage({ t: 'body', id: n }, part))
    }
    if (u && u.at >= u.bytes.length) {
      uploads.delete(n)
      guest.receive(encodeMessage({ t: 'end', id: n }))
    }
  }
  guest = share.guest({
    subject, scope, buffered,
    send: (payload) => {
      const { header, bytes } = readMessage(payload)
      messages.push({ ...header, bytes: Buffer.from(bytes) })
      if (header.t === 'share' && header.limits) window = header.limits.window
      if (header.t === 'credit' && uploads.has(header.id)) {
        uploads.get(header.id).credit += header.size
        setImmediate(feed, header.id)
      }
    },
    violation: (reason) => violations.push(reason)
  })
  let id = 0
  const send = (header, bytes) => guest.receive(encodeMessage(header, bytes))
  const of = (n) => messages.filter((m) => m.id === n)
  const begin = ({ method = 'GET', path = '/', headers = [], body = '' } = {}) => {
    const n = ++id
    const bytes = Buffer.from(body)
    send({ t: 'request', id: n, method, path, headers, length: bytes.length })
    uploads.set(n, { bytes, at: 0, credit: window })
    feed(n)
    return n
  }
  const result = (n) => {
    const mine = of(n)
    const head = mine.find((m) => m.t === 'response')
    return {
      id: n,
      status: head?.status,
      headers: head ? Object.fromEntries(head.headers) : {},
      error: mine.find((m) => m.t === 'error')?.reason,
      done: mine.some((m) => m.t === 'end' || m.t === 'error'),
      body: Buffer.concat(mine.filter((m) => m.t === 'body').map((m) => m.bytes)).toString()
    }
  }
  const request = async (options, ms = 3000) => {
    const n = begin(options)
    const deadline = Date.now() + ms
    while (!result(n).done && Date.now() < deadline) await pause(10)
    return result(n)
  }
  return { guest, messages, violations, send, begin, result, request, of, window: () => window, uploaded: (n) => uploads.get(n)?.at }
}

export const makeShare = (port, options = {}) => createForwardShare({ port, label: 'test', ...options })
