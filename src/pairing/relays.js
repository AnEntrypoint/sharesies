import { WebSocket } from 'ws'
import { verifyEvent } from 'nostr-tools'
import { newer, tagOf } from './events.js'

const RECONNECT_MS = 3000
const MAX_EVENTS = 20000
const MAX_MESSAGE_BYTES = 256 * 1024
const PAGE_LIMIT = 500
const MAX_PAGES = 200
const MAX_ANSWER = 5000
const RENEW_MS = 300000

const shaped = (event) => typeof event?.id === 'string' && typeof event.sig === 'string' && Array.isArray(event.tags) && event.tags.every(Array.isArray)

const fits = (filter, event) => {
  if (filter.ids && !filter.ids.includes(event.id)) return false
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false
  if (filter.authors && !filter.authors.includes(event.pubkey)) return false
  return Object.entries(filter).every(([key, wanted]) => key[0] !== '#' || event.tags.some((t) => t[0] === key.slice(1) && wanted.includes(t[1])))
}

const addressOf = (event) => (event.kind === 0 || (event.kind >= 30000 && event.kind < 40000)
  ? [event.kind, event.pubkey, tagOf(event, 'd') ?? ''].join(' ')
  : event.id)

export function createRelaySet(urls, { onEvent = () => {}, WebSocketImpl = WebSocket, maxEvents = MAX_EVENTS, maxPages = MAX_PAGES, renewMs = RENEW_MS, now = Date.now } = {}) {
  const events = new Map()
  let overflowed = false
  let closed = false
  let counter = 0
  const listeners = new Set([onEvent])

  const keep = (event) => {
    if (!shaped(event)) return null
    const address = addressOf(event)
    const held = events.get(address)
    if (held?.id === event.id && held.sig === event.sig) return held
    let ok = false
    try {
      ok = verifyEvent(structuredClone(event))
    } catch {}
    if (!ok) return null
    if (held && !newer(event, held)) return event
    if (!held && events.size >= maxEvents) {
      overflowed = true
      return event
    }
    events.set(address, event)
    for (const listener of listeners) listener(event)
    return event
  }

  const relays = [...new Set(urls)].map((url) => ({ url, socket: null, subs: new Map(), pagers: [], watch: null, outbox: [], timer: null }))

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
      if (type === 'EVENT' && sub && shaped(body) && sub.filters.some((filter) => fits(filter, body))) {
        const event = keep(body)
        if (event) sub.collect(event)
      }
      if (type === 'EOSE' && sub) sub.done()
      if (type === 'CLOSED' && relay.watch && id === relay.watch.id) relay.watch.lost = true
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
      let stored = []
      const settle = (answer) => {
        clearTimeout(timer)
        stored = null
        resolve(answer)
      }
      const timer = setTimeout(() => settle(null), timeoutMs)
      timer.unref?.()
      relay.subs.set(id, {
        filters,
        collect(event) {
          if (stored && stored.push(event) > MAX_ANSWER) settle(null)
        },
        done() {
          if (stored) settle(stored)
        }
      })
      send(relay, ['REQ', id, ...filters])
    })
  }

  const drop = (relay, id) => {
    if (relay.subs.delete(id)) send(relay, ['CLOSE', id])
  }

  async function exhaust(relay, pager, filter, timeoutMs) {
    const seen = new Set()
    let until = null
    let stepped = false
    for (let page = 0; page < maxPages; page++) {
      const stored = await request(relay, pager.id, [{ ...filter, ...(until === null ? {} : { until }), limit: PAGE_LIMIT }], timeoutMs)
      if (!stored) {
        drop(relay, pager.id)
        pager.id = null
        return false
      }
      relay.subs.delete(pager.id)
      const fresh = stored.filter((e) => !seen.has(e.id) && (until === null || e.created_at <= until))
      if (fresh.length) {
        for (const e of fresh) seen.add(e.id)
        until = Math.min(...fresh.map((e) => e.created_at))
        stepped = false
      } else if (until === null) {
        return true
      } else if (!stepped) {
        until -= 1
        stepped = true
      } else {
        return !stored.length
      }
    }
    return false
  }

  async function readPages(relay, filters, timeoutMs) {
    const pager = { id: relay.pagers.pop() ?? 'g' + ++counter }
    try {
      for (const filter of filters) if (!(await exhaust(relay, pager, filter, timeoutMs))) return false
      return true
    } finally {
      if (pager.id) relay.pagers.push(pager.id)
    }
  }

  const stillWatching = (watch, asked) => !!watch && watch.asked === asked && !watch.lost && now() - watch.since < renewMs

  async function keepWatching(relay, filters, timeoutMs) {
    const asked = JSON.stringify(filters)
    if (stillWatching(relay.watch, asked)) return true
    const watch = { id: 'p' + ++counter, asked, since: now(), lost: false }
    const previous = relay.watch
    relay.watch = watch
    const answered = !!(await request(relay, watch.id, filters, timeoutMs))
    if (!answered) watch.lost = true
    if (previous) drop(relay, previous.id)
    return answered
  }

  async function readAll(read) {
    const results = await Promise.all(relays.map(read))
    return overflowed ? 0 : results.filter(Boolean).length
  }

  const probe = (filters, timeoutMs = 5000) =>
    readAll(async (relay) => (await keepWatching(relay, filters, timeoutMs)) && readPages(relay, filters, timeoutMs))

  async function lookup(filters, timeoutMs = 5000) {
    const id = 'l' + ++counter
    const answered = await readAll(async (relay) => !!(await request(relay, id, filters, timeoutMs)) && readPages(relay, filters, timeoutMs))
    for (const relay of relays) drop(relay, id)
    return answered
  }

  return {
    size: relays.length,
    events: () => [...events.values()],
    add: (event) => { keep(event) },
    listen(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    probe,
    lookup,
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
