import { createRtcTransport, describeSelectedCandidatePair } from './rtc-node.js'
import { FRAME, encodeFrame, decodeFrame, decodeText } from './rtc-protocol.js'
import { proofInName, roomForHost } from './invite.js'
import { boundedMap, boundedSet, dropPeer, leaveUnannounced, readPresence, restrictPeers } from './rtc-peers.js'
import { LIMITS, TokenBucket } from './limits.js'
import { silentAudit } from './audit.js'
import { createTerminalSurface } from './pairing/terminal-surface.js'
import { createCarryHost } from './carry-host.js'
import { readCarry, readControl } from './carry.js'
import { forGuest } from './notices.js'

const NOTICE_FLUSH_MS = 200
const PAIR_SETTLE_MS = 1000

export function makeRtcClient(peerPubkey, session) {
  const sends = (type) => ({ send: (payload) => session.send(peerPubkey, encodeFrame(type, payload)) })
  return {
    peerPubkey,
    backlog: () => session.peers?.get(peerPubkey)?.dc?.bufferedAmount ?? 0,
    channel: {
      messages: [
        { send: () => {} },
        sends(FRAME.STDOUT),
        sends(FRAME.STDERR),
        sends(FRAME.EXIT),
        sends(FRAME.RESIZE),
        sends(FRAME.ROLE),
        sends(FRAME.NOTICE)
      ],
      close() {}
    }
  }
}

export function wireRtcTransport(sharedSession, session, { access, hostKey, gate = null, audit = silentAudit, limits = LIMITS, onPeerOpen, carrying = null } = {}) {
  if (!gate && (!access || !hostKey)) throw new Error('wireRtcTransport requires access and hostKey, or a gate')
  const clients = new Map()
  const pending = new Map()
  const banned = boundedSet()
  const stalls = boundedMap()
  const marks = boundedMap()
  const openings = new TokenBucket(limits.claimsPerSecond, limits.claimBurst, Date.now)
  const open = () => (session.peers?.size ?? 0) < limits.maxRtcPeers

  const invited = (peerKey, name) => {
    const proof = proofInName(name)
    const invite = proof && access.matchPresence(proof, hostKey, peerKey)
    return invite && { holder: invite, most: limits.maxProvenWaiting, live: () => !invite.revoked, told: { invite: invite.name } }
  }

  const claiming = (peerKey, claim) => {
    if (typeof claim?.box !== 'string' || open() || marks.get(peerKey) || session.peers?.has(peerKey) || !openings.take(1)) return null
    const by = gate.claimed(peerKey, claim)
    return by && { holder: by.subject, most: limits.maxClaimWaitingPerSigner, live: by.live, told: { subject: by.subject } }
  }

  const announced = (peerKey, content) => {
    const mark = gate ? claiming(peerKey, content?.claim) : invited(peerKey, content?.name)
    if (mark) marks.set(peerKey, mark)
  }

  const markOf = (peerKey) => {
    const mark = marks.get(peerKey)
    return mark?.live() ? mark : null
  }

  const held = (peerKey) => {
    const mine = markOf(peerKey)
    if (!mine) return false
    const waiting = [...(session.peers?.keys() ?? [])].filter((other) => !clients.has(other)).map(markOf).filter(Boolean)
    return waiting.length < limits.maxProvenWaiting && waiting.filter((other) => other.holder === mine.holder).length < mine.most
  }

  const forget = (peerKey) => {
    clearTimeout(pending.get(peerKey)?.timer)
    pending.delete(peerKey)
    const client = clients.get(peerKey)
    clients.delete(peerKey)
    return client
  }

  const stalled = (peerKey) => {
    const count = (stalls.get(peerKey)?.count || 0) + 1
    stalls.set(peerKey, { count, until: Date.now() + limits.rtcCooldownMs })
    audit.rejected({ transport: 'webrtc', remote: peerKey.slice(0, 12), reason: 'did not connect in time', ...markOf(peerKey)?.told })
    if (count >= limits.rtcStallsBeforeBan && !(carry && markOf(peerKey))) banned.add(peerKey)
  }

  const carry = carrying?.({ clients, onNone: (peerKey) => stalled(peerKey) }) ?? null

  const drop = (peerKey) => {
    banned.add(peerKey)
    forget(peerKey)
    setTimeout(() => dropPeer(session, peerKey), NOTICE_FLUSH_MS).unref?.()
  }

  const reject = (peerKey, reason) => {
    audit.rejected({ transport: 'webrtc', remote: peerKey.slice(0, 12), reason })
    session.send(peerKey, encodeFrame(FRAME.NOTICE, forGuest(reason)))
    drop(peerKey)
  }

  const deadline = (entry, ms, expire) => {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(expire, ms)
    entry.timer.unref?.()
    return entry
  }

  const awaitChannel = (peerKey, entry) => {
    entry.waited += limits.rtcConnectTimeoutMs
    return deadline(entry, limits.rtcConnectTimeoutMs, () => stall(peerKey))
  }

  const stall = (peerKey) => {
    const entry = pending.get(peerKey)
    const last = entry.waited >= limits.rtcTurnWaitMs
    if (markOf(peerKey) && carry?.rescue(peerKey, last)) return forget(peerKey)
    if (!last) return awaitChannel(peerKey, entry)
    forget(peerKey)
    stalled(peerKey)
    dropPeer(session, peerKey)
  }

  const allows = (peerKey) =>
    !banned.has(peerKey) && (!!carry?.holds(peerKey) || (!(stalls.get(peerKey)?.until > Date.now()) && (open() || held(peerKey))))

  const connecting = (peerKey) => {
    if (clients.has(peerKey) || pending.has(peerKey)) return
    pending.set(peerKey, awaitChannel(peerKey, { frames: 0, open: false, waited: 0 }))
  }

  const awaitProof = (peerKey) => {
    const entry = pending.get(peerKey) || { frames: 0, open: false }
    if (entry.open) return entry
    entry.open = true
    pending.set(peerKey, entry)
    return deadline(entry, limits.rtcAuthTimeoutMs, () => reject(peerKey, 'no invite proof'))
  }

  const admit = (peerKey, invite) => {
    forget(peerKey)
    const client = makeRtcClient(peerKey, session)
    client.disconnect = () => {
      drop(peerKey)
      gate?.gone(peerKey)
    }
    clients.set(peerKey, client)
    const carrier = carry?.carrierOf(peerKey)
    const transport = carrier ? 'webrtc, passed on by ' + carrier.slice(0, 12) : 'webrtc'
    const added = sharedSession.addClient(client, { role: invite.role, invite: invite.name, transport, remote: peerKey.slice(0, 12), reserved: invite.reserved })
    if (added === false) {
      drop(peerKey)
      return false
    }
    onPeerOpen?.(peerKey, session.peers?.get(peerKey)?.pc)
    return true
  }

  const greet = (peerKey) => {
    const entry = awaitProof(peerKey)
    if (entry.greeted) return
    entry.greeted = true
    session.send(peerKey, encodeFrame(FRAME.CHALLENGE, JSON.stringify(gate.challenge(peerKey))))
  }

  session.addEventListener('peer-open', (e) => {
    const { peerPubkey, unreliable } = e.detail
    if (unreliable || clients.has(peerPubkey)) return
    if (banned.has(peerPubkey)) return drop(peerPubkey)
    if (gate) return greet(peerPubkey)
    awaitProof(peerPubkey)
  })

  const closed = (e) => {
    if (e.detail.unreliable) return
    if (e.type === 'peer-closed' && pending.get(e.detail.peerPubkey)?.open === false) return
    const client = forget(e.detail.peerPubkey)
    gate?.gone(e.detail.peerPubkey)
    carry?.gone(e.detail.peerPubkey)
    if (client) sharedSession.removeClient(client)
  }
  session.addEventListener('peer-close', closed)
  session.addEventListener('peer-closed', closed)

  session.addEventListener('data', (e) => {
    const { peerPubkey, unreliable, data } = e.detail
    if (unreliable || banned.has(peerPubkey)) return
    const frame = decodeFrame(data)
    if (!frame) return
    const client = clients.get(peerPubkey)
    if (!client) {
      const entry = awaitProof(peerPubkey)
      if (frame.type !== FRAME.AUTH) {
        if (++entry.frames > limits.rtcAuthFrames) reject(peerPubkey, 'no invite proof')
        return
      }
      if (gate) {
        const answered = gate.authenticate(peerPubkey, decodeText(frame.payload))
        return answered.ok ? undefined : reject(peerPubkey, answered.reason)
      }
      const invite = access.matchProof(decodeText(frame.payload), hostKey, peerPubkey)
      return invite ? admit(peerPubkey, invite) : reject(peerPubkey, 'invite not accepted')
    }
    if (gate && !gate.permits(peerPubkey, { strong: frame.type !== FRAME.FORWARD })) return
    if (frame.type === FRAME.CARRY_CONTROL) {
      const message = readControl(frame.payload)
      return message ? carry?.control(peerPubkey, message) : undefined
    }
    if (frame.type === FRAME.CARRY) {
      const passed = readCarry(frame.payload)
      return passed ? carry?.frame(peerPubkey, passed) : undefined
    }
    if (frame.type === FRAME.FORWARD) return sharedSession.forward?.(client, frame.payload)
    if (frame.type === FRAME.STDIN) sharedSession.input(client, Buffer.from(frame.payload))
    else if (frame.type === FRAME.RESIZE) sharedSession.requestResize(client, frame.payload.width, frame.payload.height)
  })

  return {
    clients,
    banned,
    allows,
    announced,
    connecting,
    admit,
    drop,
    carry,
    stop() {
      carry?.stop()
      for (const peerKey of [...pending.keys()]) forget(peerKey)
      for (const client of [...clients.values()]) sharedSession.removeClient(client)
      clients.clear()
    }
  }
}

export async function attachRtcTransport(sharedSession, { access, identity, zellous = null, audit, limits = LIMITS, namespace = 'sharesies', portRangeBegin, portRangeEnd, udpMux, relays, iceServers, onPeerConnected, carry = true, carryLimits, onCarried } = {}) {
  const signalingSeed = zellous ? Buffer.from(zellous.sessionKey).toString('hex') : identity.signalingSeed
  const { session, relayPool, auth } = await createRtcTransport({ namespace, portRangeBegin, portRangeEnd, udpMux, relays, iceServers, signalingSeed, sockets: zellous?.sockets })
  const hostKey = auth.pubkey
  let host = null
  const gate = zellous && {
    challenge: (peerKey) => host.challenge(peerKey),
    authenticate: (peerKey, text) => host.answer(peerKey, text),
    permits: (peerKey, needs) => host.permits(peerKey, needs),
    claimed: (peerKey, claim) => host?.claimed(peerKey, claim),
    gone: (peerKey) => host.gone(peerKey)
  }
  const wired = wireRtcTransport(sharedSession, session, {
    access,
    hostKey,
    gate,
    audit,
    limits,
    carrying: carry
      ? ({ clients, onNone }) => createCarryHost({ session, clients, hostKey, limits: carryLimits, onCarried, onNone })
      : null,
    onPeerOpen: (peerKey, pc) => {
      if (!pc) return
      setTimeout(() => {
        const desc = describeSelectedCandidatePair(pc)
        if (desc) onPeerConnected?.(peerKey, desc)
      }, PAIR_SETTLE_MS)
    }
  })
  restrictPeers(session, wired.allows, wired.connecting)
  readPresence(session, wired.announced)
  leaveUnannounced(session)
  if (zellous) {
    const createSurface = zellous.createSurface ?? createTerminalSurface
    host = zellous.createHost(createSurface({ shared: sharedSession, dataSession: session, wired }))
    await host.start()
  }
  const roomId = await roomForHost(hostKey)
  await session.connect(roomId, { displayName: 'host' })

  return {
    roomId,
    hostKey,
    host,
    wired,
    session,
    async close() {
      await wired.carry?.flush()
      wired.stop()
      await session.disconnect().catch(() => {})
      relayPool.disconnect()
    }
  }
}
