import { WebSocket } from 'ws'
import { verifyEvent } from 'nostr-tools'
import { newer, tagOf } from './events.js'

const RECONNECT_MS = 3000
const MAX_EVENTS = 20000
const MAX_MESSAGE_BYTES = 256 * 1024
const PAGE_LIMIT = 500
export const FULL_PAGE = 100
const MAX_PAGES = 40

const addressOf = (event) => (event.kind === 0 || (event.kind >= 30000 && event.kind < 40000)
  ? [event.kind, event.pubkey, tagOf(event, 'd') ?? ''].join(' ')
  : event.id)

export function matches(filter, event) {
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false
  if (filter.authors && !filter.authors.includes(event.pubkey)) return false
  return Object.entries(filter).every(([key, wanted]) => key[0] !== '#' || (event.tags || []).some((t) => t[0] === key.slice(1) && wanted.includes(t[1])))
}

export function createRelaySet(urls, { onEvent = () => {}, WebSocketImpl = WebSocket, maxEvents = MAX_EVENTS, maxPages = MAX_PAGES } = {}) {
  const events = new Map()
  let overflowed = false
  let closed = false
  let counter = 0
  const listeners = new Set([onEvent])

  const keep = (event) => {
    if (!event?.id || !Array.isArray(event.tags)) return
    const address = addressOf(event)
    const held = events.get(address)
    if (held && !newer(event, held)) return
    let ok = false
    try {
      ok = verifyEvent(structuredClone(event))
    } catch {}
    if (!ok) return
    if (!held && events.size >= maxEvents) {
      overflowed = true
      return
    }
    events.set(address, event)
    for (const listener of listeners) listener(event)
  }

  const relays = [...new Set(urls)].map((url) => ({ url, socket: null, subs: new Map(), outbox: [], timer: null }))

  const send = (relay, message) => {
    if (relay.socket?.readyState !== 1) return false
    relay.socket.send(JSON.stringify(message))
    return true
  }

  const connect = (relay) => {
    if (closed) return
    const socket = new WebSocketImpl(relay.url, { maxPayload: MAX_MESSAGE_BYTES })
    relay.socket = socket
    socket.on('open', () => {
      for (const [id, sub] of relay.subs) send(relay, ['REQ', id, ...sub.filters])
      for (const event of relay.outbox.splice(0)) send(relay, ['EVENT', event])
    })
    socket.on('message', (raw) => {
      let message
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }
      const [type, id, body] = Array.isArray(message) ? message : []
      const sub = relay.subs.get(id)
      if (type === 'EVENT' && sub && body?.id) {
        sub.stored?.push(body)
        keep(body)
      }
      if (type === 'EOSE' && sub) sub.done()
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      if (closed) return
      relay.timer = setTimeout(() => connect(relay), RECONNECT_MS)
      relay.timer.unref?.()
    })
  }

  for (const relay of relays) connect(relay)

  function request(relay, id, filters, timeoutMs) {
    return new Promise((resolve) => {
      const sub = { filters, stored: [], done: null }
      const timer = setTimeout(() => resolve(null), timeoutMs)
      timer.unref?.()
      sub.done = () => {
        clearTimeout(timer)
        const stored = sub.stored
        sub.stored = null
        if (stored) resolve(stored)
      }
      relay.subs.set(id, sub)
      send(relay, ['REQ', id, ...filters])
    })
  }

  const drop = (relay, id) => {
    if (relay.subs.delete(id)) send(relay, ['CLOSE', id])
  }

  async function older(relay, filter, first, timeoutMs) {
    const seen = new Set(first.map((e) => e.id))
    let until = Math.min(...first.map((e) => e.created_at))
    for (let page = 0; page < maxPages; page++) {
      const id = 'g' + ++counter
      const stored = await request(relay, id, [{ ...filter, until, limit: PAGE_LIMIT }], timeoutMs)
      drop(relay, id)
      if (!stored) return false
      if (stored.length < FULL_PAGE) return true
      const fresh = stored.filter((e) => !seen.has(e.id))
      for (const e of fresh) seen.add(e.id)
      until = fresh.length ? Math.min(until, ...fresh.map((e) => e.created_at)) : until - 1
    }
    return false
  }

  async function read(relay, id, filters, timeoutMs) {
    const stored = await request(relay, id, filters, timeoutMs)
    if (!stored) return false
    for (const filter of filters) {
      const page = stored.filter((e) => matches(filter, e))
      if (page.length >= FULL_PAGE && !(await older(relay, filter, page, timeoutMs))) return false
    }
    return true
  }

  let live = null

  async function probe(filters, timeoutMs = 5000) {
    const id = 'p' + ++counter
    const previous = live
    live = id
    const results = await Promise.all(relays.map((relay) => read(relay, id, filters, timeoutMs)))
    if (previous) for (const relay of relays) drop(relay, previous)
    return overflowed ? 0 : results.filter(Boolean).length
  }

  return {
    size: relays.length,
    events: () => [...events.values()],
    add: keep,
    listen(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    probe,
    publish(event) {
      for (const relay of relays) {
        if (send(relay, ['EVENT', event])) continue
        relay.outbox.push(event)
        if (relay.outbox.length > 200) relay.outbox.shift()
      }
    },
    close() {
      closed = true
      for (const relay of relays) {
        clearTimeout(relay.timer)
        relay.socket?.close()
      }
    }
  }
}
