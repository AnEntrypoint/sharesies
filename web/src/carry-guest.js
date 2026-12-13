import { CARRY_LIMITS, carriedPeer, carryCipher, carryControl, carryFrame, interceptSignals, readCarry, readControl, throwaway } from '../../src/carry.js'
import { FRAME, decodeFrame } from '../../src/rtc-protocol.js'
import { TokenBucket } from '../../src/limits.js'

const LINGER_MS = 1000

export function createCarryGuest({ session, hostKey, admitted, enabled = true, limits = CARRY_LIMITS, onCarried = () => {}, onNone = () => {}, onCarrying = () => {} }) {
  const carried = new Map()
  let passing = enabled
  let welcomed = false
  let through = null

  const send = (peerKey, frame) => session.send(peerKey, frame)
  const announce = () => {
    if (welcomed) send(hostKey, carryControl({ op: passing ? 'able' : 'unable' }))
  }

  const admit = (peerKey) => {
    admitted.add(peerKey)
    session.sealers.add(peerKey)
  }

  const forget = (peerKey) => {
    admitted.delete(peerKey)
    session._cancelReconnect(peerKey)
    session._closePeer(peerKey)
  }

  const leaveCarrier = () => {
    const link = through
    if (!link) return
    through = null
    link.end?.close()
    forget(link.carrier)
  }

  const stopCarrying = (guest) => {
    const slot = carried.get(guest)
    if (!slot || !carried.delete(guest)) return
    clearTimeout(slot.timer)
    for (const { to, frame } of slot.queue.splice(0)) if (session.peers.get(to)) send(to, frame)
    setTimeout(() => {
      if (!carried.has(guest)) forget(guest)
    }, LINGER_MS)
    onCarrying(carried.size)
  }

  const open = async ({ carrier, key }) => {
    if (typeof carrier !== 'string' || typeof key !== 'string' || carrier === hostKey || carried.has(carrier)) return
    leaveCarrier()
    const link = { carrier, end: null }
    through = link
    const mine = await throwaway()
    const cipher = await carryCipher({ mine, theirs: key, room: session.roomId, hostKey, guestKey: session.auth.pubkey, side: 'guest' }).catch(() => null)
    if (through !== link || !cipher) return
    let announced = false
    link.end = carriedPeer(session, hostKey, {
      cipher,
      post: (box) => send(carrier, carryFrame(hostKey, box)),
      backlog: () => session.peers.get(carrier)?.dc?.bufferedAmount ?? 0,
      closed: () => {}
    })
    link.arrived = () => {
      if (announced) return
      announced = true
      onCarried(carrier)
    }
    admit(carrier)
    session._maybeConnect(carrier)
    session._publishSignal(hostKey, 'carry-key', { key: mine.key, to: key })
  }

  interceptSignals(session, {
    holds: (peerKey) => peerKey === hostKey && !!session.peers.get(hostKey)?.carried,
    signal(from, type, data) {
      if (from !== hostKey) return
      if (type === 'carry-open') open(data).catch(() => {})
      else if (type === 'carry-none') onNone(data.why === 'alone' ? 'alone' : 'no-carrier')
    }
  })

  const fromHost = (frame) => {
    if (frame.type === FRAME.ROLE && !welcomed) {
      welcomed = true
      announce()
    }
    if (frame.type === FRAME.CARRY_CONTROL) {
      const message = readControl(frame.payload)
      if (message?.op === 'drop') return stopCarrying(message.guest)
      if (message?.op === 'dial') return carried.has(message.guest) ? session._maybeConnect(message.guest) : undefined
      if (message?.op !== 'reach' || !passing || typeof message.guest !== 'string' || message.guest === hostKey || through?.carrier === message.guest) return
      if (carried.size >= limits.guestsPerCarrier || session.peers.get(hostKey)?.carried) return
      carried.set(message.guest, { bucket: new TokenBucket(limits.bytesPerSecond, limits.burstBytes, Date.now), queue: [], queued: 0, timer: null })
      admit(message.guest)
      onCarrying(carried.size)
    } else if (frame.type === FRAME.CARRY) {
      const passed = readCarry(frame.payload)
      if (passed && carried.has(passed.other)) forward(passed.other, passed.other, carryFrame(hostKey, passed.box))
    }
  }

  const overflow = (guest) => {
    const slot = carried.get(guest)
    if (slot) slot.queue.length = 0
    send(hostKey, carryControl({ op: 'lost', guest }))
    stopCarrying(guest)
  }

  const drain = (guest) => {
    const slot = carried.get(guest)
    if (!slot) return
    clearTimeout(slot.timer)
    slot.timer = null
    while (slot.queue.length) {
      const { to, frame } = slot.queue[0]
      const peer = session.peers.get(to)
      if (peer?.dc?.readyState !== 'open' || (peer.dc.bufferedAmount ?? 0) > limits.bufferedBytes) return overflow(guest)
      if (!slot.bucket.take(frame.length)) {
        const wait = Math.ceil(((frame.length - slot.bucket.tokens) / limits.bytesPerSecond) * 1000) + 1
        slot.timer = setTimeout(() => drain(guest), wait)
        return
      }
      slot.queue.shift()
      slot.queued -= frame.length
      send(to, frame)
    }
  }

  const forward = (guest, to, frame) => {
    const slot = carried.get(guest)
    if (!slot) return
    if (frame.length > limits.burstBytes || slot.queued + frame.length > limits.queueBytes) return overflow(guest)
    slot.queue.push({ to, frame })
    slot.queued += frame.length
    drain(guest)
  }

  session.addEventListener('data', (e) => {
    const { peerPubkey, unreliable, data } = e.detail
    if (unreliable) return
    const frame = decodeFrame(data)
    if (!frame) return
    if (peerPubkey === hostKey) return fromHost(frame)
    if (frame.type !== FRAME.CARRY) return
    const passed = readCarry(frame.payload)
    if (passed?.other !== hostKey) return
    if (carried.has(peerPubkey)) forward(peerPubkey, hostKey, carryFrame(peerPubkey, passed.box))
    else if (through?.carrier === peerPubkey && through.end) {
      through.arrived()
      through.end.receive(passed.box)
    }
  })

  session.addEventListener('peer-open', (e) => {
    const { peerPubkey, unreliable } = e.detail
    if (unreliable) return
    if (carried.has(peerPubkey)) send(hostKey, carryControl({ op: 'reached', guest: peerPubkey }))
    else if (peerPubkey === hostKey && through && session.peers.get(hostKey)?.carried) through.up = true
  })

  const closed = (e) => {
    const { peerPubkey, unreliable } = e.detail
    if (unreliable) return
    if (peerPubkey === hostKey) {
      if (session.peers.get(hostKey)) return
      welcomed = false
      for (const guest of [...carried.keys()]) stopCarrying(guest)
      if (through?.up) leaveCarrier()
    } else if (carried.has(peerPubkey)) {
      send(hostKey, carryControl({ op: 'lost', guest: peerPubkey }))
      stopCarrying(peerPubkey)
    } else if (through?.carrier === peerPubkey && through.up) {
      const link = through
      link.end.received().then(() => { if (through === link) leaveCarrier() })
    }
  }
  session.addEventListener('peer-close', closed)
  session.addEventListener('peer-closed', closed)

  return {
    get carrying() {
      return carried.size
    },
    get through() {
      return through?.carrier ?? null
    },
    pass(value) {
      passing = !!value
      if (!passing) for (const guest of [...carried.keys()]) stopCarrying(guest)
      announce()
    }
  }
}
