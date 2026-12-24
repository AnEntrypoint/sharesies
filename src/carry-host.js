import { boundedSet } from './rtc-peers.js'
import { CARRY_LIMITS, carriedPeer, carryCipher, carryControl, carryFrame, interceptSignals, throwaway } from './carry.js'

export function createCarryHost({ session, clients, hostKey, limits = CARRY_LIMITS, onCarried = () => {}, onNone = () => {} }) {
  const able = new Set()
  const links = new Map()
  const uncarried = boundedSet()

  const post = (peerKey, frame) => session.send(peerKey, frame)
  const carrying = (carrier) => [...links.values()].filter((link) => link.carrier === carrier).length

  const carrierFor = (tried) => [...able].find((key) => clients.has(key) && !session.peers.get(key)?.carried && !tried.has(key) && carrying(key) < limits.guestsPerCarrier)

  const giveUp = (guest) => {
    const link = links.get(guest)
    if (!link) return
    const why = [...able].some((key) => clients.has(key)) ? 'no-carrier' : 'alone'
    links.delete(guest)
    uncarried.add(guest)
    session._publishSignal(guest, 'carry-none', { why })
    onNone(guest, why)
  }

  const abandon = (guest, link) => {
    clearTimeout(link.timer)
    if (link.carrier) post(link.carrier, carryControl({ op: 'drop', guest }))
    link.carrier = null
  }

  const attempt = async (guest) => {
    const link = links.get(guest)
    if (!link) return
    const carrier = carrierFor(link.tried)
    if (!carrier) return giveUp(guest)
    link.tried.add(carrier)
    link.carrier = carrier
    link.reached = false
    link.theirs = null
    link.mine = null
    link.timer = setTimeout(() => {
      abandon(guest, link)
      attempt(guest)
    }, limits.attemptMs)
    link.timer.unref?.()
    const mine = await throwaway()
    if (links.get(guest) !== link || link.carrier !== carrier) return
    link.mine = mine
    post(carrier, carryControl({ op: 'reach', guest }))
    session._publishSignal(guest, 'carry-open', { carrier, key: mine.key })
  }

  const open = async (guest) => {
    const link = links.get(guest)
    if (!link?.reached || !link.theirs || link.opening) return
    link.opening = true
    const { carrier, mine, theirs } = link
    const cipher = await carryCipher({ mine, theirs, room: session.roomId, hostKey, guestKey: guest, side: 'host' }).catch(() => null)
    link.opening = false
    if (links.get(guest) !== link || link.carrier !== carrier) return
    if (!cipher) return
    clearTimeout(link.timer)
    link.end = carriedPeer(session, guest, {
      cipher,
      post: (box) => post(carrier, carryFrame(guest, box)),
      backlog: () => session.peers.get(carrier)?.dc?.bufferedAmount ?? 0,
      closed: () => {
        if (links.get(guest) === link) links.delete(guest)
        post(carrier, carryControl({ op: 'drop', guest }))
      }
    })
    link.end.send(new Uint8Array(0))
    link.end.install()
    onCarried(guest, carrier)
  }

  const signal = (from, type, data) => {
    const link = links.get(from)
    if (type !== 'carry-key' || !link?.mine || link.end || data.to !== link.mine.key || typeof data.key !== 'string') return
    link.theirs = data.key
    post(link.carrier, carryControl({ op: 'dial', guest: from }))
    open(from)
  }

  interceptSignals(session, { holds: (peerKey) => links.has(peerKey), signal })

  return {
    holds: (peerKey) => links.has(peerKey),
    carrierOf: (guest) => (links.get(guest)?.end ? links.get(guest).carrier : null),
    rescue(guest, last = true) {
      if (!session.sealers?.has(guest) || links.has(guest)) return false
      if (!last && (uncarried.has(guest) || !carrierFor(new Set()))) return false
      links.set(guest, { tried: new Set() })
      session._cancelReconnect?.(guest)
      session._closePeer(guest)
      attempt(guest)
      return true
    },
    control(carrier, message) {
      if (message.op === 'able') return able.add(carrier)
      if (message.op === 'unable') {
        able.delete(carrier)
        return this.lost(carrier)
      }
      const link = links.get(message.guest)
      if (link?.carrier !== carrier) return
      if (message.op === 'reached' && !link.end) {
        link.reached = true
        open(message.guest)
      } else if (message.op === 'lost') {
        if (link.end) return link.end.close()
        abandon(message.guest, link)
        attempt(message.guest)
      }
    },
    frame(carrier, { other, box }) {
      const link = links.get(other)
      if (link?.carrier === carrier) link.end?.receive(box)
    },
    lost(carrier) {
      for (const [guest, link] of [...links]) {
        if (link.carrier !== carrier) continue
        if (link.end) link.end.close()
        else {
          clearTimeout(link.timer)
          link.carrier = null
          attempt(guest)
        }
      }
    },
    gone(peerKey) {
      able.delete(peerKey)
      this.lost(peerKey)
    },
    flush: () => Promise.all([...links.values()].map((link) => link.end?.sent())),
    stop() {
      for (const [guest, link] of [...links]) {
        abandon(guest, link)
        links.delete(guest)
      }
      able.clear()
    }
  }
}
