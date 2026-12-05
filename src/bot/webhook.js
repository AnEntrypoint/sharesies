import http from 'node:http'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { digestOf } from './store.js'
import { render } from './render.js'

export const MAX_BODY = 16 * 1024
const FAILURES_PER_MINUTE = 5
const MAX_SOURCES = 10000
const REPLAY_MS = 60 * 60 * 1000
const MAX_DELIVERIES = 10000
const HOOK_PATH = /^\/hook\/([0-9a-f]{64})$/

const same = (a, b) => a.length === b.length && timingSafeEqual(a, b)

function findHook(hooks, token) {
  const wanted = digestOf(token)
  let found = null
  for (const [label, hook] of Object.entries(hooks)) {
    if (same(Buffer.from(hook.token, 'hex'), wanted)) found = { label, ...hook }
  }
  return found
}

const signed = (secret, body, header) => same(Buffer.from(String(header ?? '')), Buffer.from('sha256=' + createHmac('sha256', secret).update(body).digest('hex')))

function readBody(req) {
  return new Promise((resolve) => {
    const parts = []
    let size = 0
    req.on('data', (part) => {
      size += part.length
      if (size <= MAX_BODY) parts.push(part)
    })
    req.on('end', () => resolve(size > MAX_BODY ? null : Buffer.concat(parts)))
    req.on('error', () => resolve(null))
  })
}

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/

export function proxyHeaderName(name) {
  if (name === undefined) return null
  if (!HEADER_NAME.test(name)) throw new Error('--trust-proxy-header needs the name of one header, e.g. X-Forwarded-For')
  return name.toLowerCase()
}

export function sourceOf(req, proxyHeader) {
  const peer = req.socket.remoteAddress ?? ''
  if (!proxyHeader) return peer
  const added = String(req.headers[proxyHeader] ?? '').split(',').at(-1).trim()
  return isIP(added) ? added : peer
}

const NEXT = {
  'not granted': 'grant the bot that channel in Zellous, under Bots',
  private: 'a bot does not post in a private channel; give the webhook another channel',
  unreadable: 'the relays have not been read lately; check the network of this computer',
  limited: 'the channel allows no more for now; the sender may try again later',
  'not sent': 'check in Zellous, under Bots, that the bot may still post there',
  'too large': 'the sender must send less in one call',
  'wrong signature': 'set the same secret at the sender as the one shown when the webhook was made'
}

export function createWebhook({ hooks, permit, post, proxyHeader = null, now = Date.now, onRefused = () => {}, log = () => {} }) {
  const failures = new Map()
  const deliveries = new Map()
  const told = new Map()

  const refused = (hook, why) => 'webhook ' + hook.label + ': refused, ' + why + ': ' + NEXT[why]
  function sayOnce(hook, why) {
    if (told.get(hook.label) === why) return
    told.set(hook.label, why)
    log(refused(hook, why))
  }

  const recentFailures = (source) => (failures.get(source) ?? []).filter((at) => now() - at < 60000)

  const answer = (res, status, body = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  function refuse(res, source) {
    failures.set(source, [...recentFailures(source), now()])
    if (failures.size > MAX_SOURCES) failures.delete(failures.keys().next().value)
    onRefused()
    answer(res, 404)
  }

  function delivered(key) {
    const at = deliveries.get(key)
    return at !== undefined && now() - at < REPLAY_MS
  }

  async function handle(req, res) {
    const source = sourceOf(req, proxyHeader)
    if (recentFailures(source).length >= FAILURES_PER_MINUTE) return req.socket.destroy()
    const token = req.method === 'POST' ? HOOK_PATH.exec(req.url)?.[1] : null
    const hook = token ? findHook(hooks(), token) : null
    if (!hook) return refuse(res, source)
    const raw = await readBody(req)
    if (!raw) {
      sayOnce(hook, 'too large')
      return answer(res, 413)
    }
    if (hook.hmac && !signed(hook.hmac, raw, req.headers['x-hub-signature-256'])) {
      sayOnce(hook, 'wrong signature')
      return refuse(res, source)
    }
    const allowed = permit(hook.channel)
    if (allowed !== 'ok') sayOnce(hook, allowed)
    if (allowed === 'unreadable') return answer(res, 503)
    if (allowed !== 'ok') {
      onRefused()
      return answer(res, 404)
    }
    const id = String(req.headers['x-github-delivery'] ?? req.headers['x-delivery-id'] ?? '').slice(0, 200)
    const key = hook.label + ' ' + id
    if (id && delivered(key)) return answer(res, 200, { ok: true, duplicate: true })
    let body
    try {
      body = JSON.parse(raw)
    } catch {
      return answer(res, 400, { error: 'the body is not JSON' })
    }
    const event = String(req.headers['x-github-event'] ?? '')
    if (event === 'ping') return answer(res, 200, { ok: true })
    const text = render(body, event)
    if (!text) return answer(res, 400, { error: 'send {"text": "..."} or a GitHub push or issues payload' })
    if (id) {
      deliveries.set(key, now())
      if (deliveries.size > MAX_DELIVERIES) deliveries.delete(deliveries.keys().next().value)
    }
    const posted = await post(hook.channel, text)
    if (posted !== 'ok') deliveries.delete(key)
    told.delete(hook.label)
    log(posted === 'ok' ? 'webhook ' + hook.label + ': posted' : refused(hook, posted))
    if (posted === 'limited') return answer(res, 429)
    return posted === 'ok' ? answer(res, 200, { ok: true }) : answer(res, 503)
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log('webhook: a request failed (' + (err?.code ?? err?.name ?? 'error') + ')')
      req.socket.destroy()
    })
  })
  server.requestTimeout = 10000
  server.headersTimeout = 5000
  server.maxConnections = 50
  server.on('clientError', (err, socket) => socket.destroy())
  return server
}
