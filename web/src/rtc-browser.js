// Browser-side wireweave bootstrap — the mirror of src/rtc-node.js but for a
// real browser, which already has RTCPeerConnection/localStorage/WebSocket
// natively so no polyfills are needed. Uses an in-memory (not localStorage)
// identity: a guest joining someone's shared terminal has no reason to keep a
// persistent nostr identity across visits.

import { RelayPool, NostrAuth, createDataSession, createFSM, sessionSeal } from 'wireweave'
import * as NostrTools from 'nostr-tools'
import * as XState from 'xstate'
import { restrictPeers } from '../../src/rtc-peers.js'
import { STUN_SERVERS } from '../../src/stun.js'

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, v) },
    removeItem: (k) => { map.delete(k) }
  }
}

export function createRtcTransport({ namespace = 'sharesies' } = {}) {
  const storage = createMemoryStorage()
  const auth = new NostrAuth({ nostrTools: NostrTools, storage, extension: null })
  auth.generateKey()

  const relayPool = new RelayPool({ verifyEvent: NostrTools.verifyEvent })
  relayPool.connect()

  const fsm = createFSM(XState)
  const seal = sessionSeal({ nostrTools: NostrTools, secretKey: auth.privkey, admits: () => true })
  const session = createDataSession({ fsm, xstate: XState, relayPool, auth, namespace, iceServers: STUN_SERVERS, maxReassemblyBytes: 0, seal })

  return { session, relayPool, auth }
}

export function connectToHostOnly(session, hostKey) {
  restrictPeers(session, (peerKey) => peerKey === hostKey)
}

// Browser mirror of src/rtc-node.js's describeSelectedCandidatePair — real
// RTCPeerConnection has no synchronous accessor for this (that's a
// node-datachannel-specific extension), so it goes through the standard
// async getStats() API and cross-references the succeeded candidate pair
// against its local/remote candidate records.
export async function describeSelectedCandidatePair(pc) {
  try {
    const stats = await pc.getStats()
    let pair = null
    for (const report of stats.values()) {
      if (report.type === 'candidate-pair' && report.state === 'succeeded' && (report.selected || report.nominated)) { pair = report; break }
    }
    if (!pair) return null
    const local = stats.get(pair.localCandidateId)
    const remote = stats.get(pair.remoteCandidateId)
    const localType = local?.candidateType || 'unknown'
    const remoteType = remote?.candidateType || 'unknown'
    return { localType, remoteType, relayed: localType === 'relay' || remoteType === 'relay' }
  } catch {
    return null
  }
}
