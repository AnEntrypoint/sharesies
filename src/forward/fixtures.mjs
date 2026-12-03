import http from 'node:http'
import net from 'node:net'
import { createForwardShare } from './share.js'
import { encodeMessage, readMessage } from './messages.js'

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
  const guest = share.guest({
    subject, scope, buffered,
    send: (payload) => {
      const { header, bytes } = readMessage(payload)
      messages.push({ ...header, bytes: Buffer.from(bytes) })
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
    for (let at = 0; at < bytes.length; at += 16384) send({ t: 'body', id: n }, bytes.subarray(at, at + 16384))
    send({ t: 'end', id: n })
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
  return { guest, messages, violations, send, begin, result, request, of }
}

export const makeShare = (port, options = {}) => createForwardShare({ port, label: 'test', ...options })
