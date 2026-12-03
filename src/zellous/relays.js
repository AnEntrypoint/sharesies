import { WebSocket } from 'ws'
import { verifyEvent } from 'nostr-tools'

const RECONNECT_MS = 3000
const MAX_EVENTS = 5000
const MAX_MESSAGE_BYTES = 256 * 1024

export function createRelaySet(urls, { onEvent = () => {}, WebSocketImpl = WebSocket } = {}) {
  const events = new Map()
  let closed = false
  let counter = 0
  const listeners = new Set([onEvent])

  const keep = (event) => {
    if (!event?.id || events.has(event.id)) return
    let ok = false
    try {
      ok = verifyEvent(structuredClone(event))
    } catch {}
    if (!ok) return
    events.set(event.id, event)
    if (events.size > MAX_EVENTS) events.delete(events.keys().next().value)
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
      if (type === 'EVENT' && sub) keep(body)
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

  let live = null

  function probe(filters, timeoutMs = 5000) {
    const id = 'p' + ++counter
    const previous = live
    live = id
    const answers = relays.map((relay) => new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      timer.unref?.()
      relay.subs.set(id, { filters, done: () => { clearTimeout(timer); resolve(true) } })
      send(relay, ['REQ', id, ...filters])
    }))
    return Promise.all(answers).then((results) => {
      if (previous) {
        for (const relay of relays) if (relay.subs.delete(previous)) send(relay, ['CLOSE', previous])
      }
      return results.filter(Boolean).length
    })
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
