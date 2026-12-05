import { createRtcTransport, describeSelectedCandidatePair } from './rtc-node.js'
import { FRAME, encodeFrame, decodeFrame, decodeText } from './rtc-protocol.js'
import { proofInName, roomForHost } from './invite.js'
import { boundedMap, boundedSet, dropPeer, leaveUnannounced, readNames, restrictPeers } from './rtc-peers.js'
import { LIMITS } from './limits.js'
import { silentAudit } from './audit.js'
import { createTerminalSurface } from './zellous/terminal-surface.js'
import { forGuest } from './notices.js'

const NOTICE_FLUSH_MS = 200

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

export function wireRtcTransport(sharedSession, session, { access, hostKey, gate = null, audit = silentAudit, limits = LIMITS, onPeerOpen } = {}) {
  if (!gate && (!access || !hostKey)) throw new Error('wireRtcTransport requires access and hostKey, or a gate')
  const clients = new Map()
  const pending = new Map()
  const banned = boundedSet()
  const stalls = boundedMap()
  const proofs = boundedMap()

  const announced = (peerKey, name) => {
    const proof = proofInName(name)
    const invite = proof && access.matchPresence(proof, hostKey, peerKey)
    if (invite) proofs.set(peerKey, invite)
  }

  const provenBy = (peerKey) => {
    const invite = proofs.get(peerKey)
    return invite && !invite.revoked ? invite : null
  }

  const provenWaiting = () => [...(session.peers?.keys() ?? [])].filter((peerKey) => provenBy(peerKey) && !clients.has(peerKey)).length

  const forget = (peerKey) => {
    clearTimeout(pending.get(peerKey)?.timer)
    pending.delete(peerKey)
    const client = clients.get(peerKey)
    clients.delete(peerKey)
    return client
  }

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

  const stall = (peerKey) => {
    const count = (stalls.get(peerKey)?.count || 0) + 1
    stalls.set(peerKey, { count, until: Date.now() + limits.rtcCooldownMs })
    const invite = provenBy(peerKey)?.name
    audit.rejected({ transport: 'webrtc', remote: peerKey.slice(0, 12), reason: 'did not connect in time', ...(invite ? { invite } : {}) })
    if (count >= limits.rtcStallsBeforeBan) banned.add(peerKey)
    forget(peerKey)
    dropPeer(session, peerKey)
  }

  const room = (peerKey) =>
    (session.peers?.size ?? 0) < limits.maxRtcPeers || (!!provenBy(peerKey) && provenWaiting() < limits.maxProvenWaiting)

  const allows = (peerKey) =>
    !banned.has(peerKey) && !(stalls.get(peerKey)?.until > Date.now()) && room(peerKey)

  const connecting = (peerKey) => {
    if (clients.has(peerKey) || pending.has(peerKey)) return
    pending.set(peerKey, deadline({ frames: 0, open: false }, limits.rtcConnectTimeoutMs, () => stall(peerKey)))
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
    const added = sharedSession.addClient(client, { role: invite.role, invite: invite.name, transport: 'webrtc', remote: peerKey.slice(0, 12), reserved: invite.reserved })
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
    const client = forget(e.detail.peerPubkey)
    gate?.gone(e.detail.peerPubkey)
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
    stop() {
      for (const peerKey of [...pending.keys()]) forget(peerKey)
      for (const client of [...clients.values()]) sharedSession.removeClient(client)
      clients.clear()
    }
  }
}

export async function attachRtcTransport(sharedSession, { access, identity, zellous = null, audit, limits = LIMITS, namespace = 'sharesies', portRangeBegin, portRangeEnd, udpMux, relays, iceServers, onPeerConnected } = {}) {
  const signalingSeed = zellous ? Buffer.from(zellous.sessionKey).toString('hex') : identity.signalingSeed
  const { session, relayPool, auth } = await createRtcTransport({ namespace, portRangeBegin, portRangeEnd, udpMux, relays, iceServers, signalingSeed, sockets: zellous?.sockets })
  const hostKey = auth.pubkey
  let host = null
  const gate = zellous && {
    challenge: (peerKey) => host.challenge(peerKey),
    authenticate: (peerKey, text) => host.answer(peerKey, text),
    permits: (peerKey, needs) => host.permits(peerKey, needs),
    gone: (peerKey) => host.gone(peerKey)
  }
  const wired = wireRtcTransport(sharedSession, session, {
    access,
    hostKey,
    gate,
    audit,
    limits,
    onPeerOpen: (peerKey, pc) => {
      if (!pc) return
      // ICE takes a moment after peer-open to settle on its final pair; a
      // short delay gives selectedCandidatePair() something real to report
      // instead of racing it.
      setTimeout(() => {
        const desc = describeSelectedCandidatePair(pc)
        if (desc) onPeerConnected?.(peerKey, desc)
      }, 1000)
    }
  })
  restrictPeers(session, wired.allows, wired.connecting)
  if (!gate) readNames(session, wired.announced)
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
    async close() {
      wired.stop()
      await session.disconnect().catch(() => {})
      relayPool.disconnect()
    }
  }
}
