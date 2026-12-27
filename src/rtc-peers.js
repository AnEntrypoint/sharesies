import { LIMITS, TokenBucket } from './limits.js'

const MAX_REMEMBERED = 10000

export function boundedSet(max = MAX_REMEMBERED) {
  const set = new Set()
  return {
    has: (value) => set.has(value),
    add(value) {
      set.add(value)
      if (set.size > max) set.delete(set.values().next().value)
    }
  }
}

export function boundedMap(max = MAX_REMEMBERED) {
  const map = new Map()
  return {
    get: (key) => map.get(key),
    set(key, value) {
      map.set(key, value)
      if (map.size > max) map.delete(map.keys().next().value)
    }
  }
}

function opening(session, allow) {
  const met = boundedSet()
  const fresh = new TokenBucket(LIMITS.newSealersPerSecond, LIMITS.newSealerBurst, Date.now)
  return (peerKey) => {
    if (session.peers?.has(peerKey)) return true
    if (!allow(peerKey)) return false
    if (met.has(peerKey)) return true
    if (!fresh.take(1)) return false
    met.add(peerKey)
    return true
  }
}

export function restrictPeers(session, allow, onConnecting) {
  if (typeof session._maybeConnect !== 'function' || typeof session._closePeer !== 'function') {
    throw new Error('this wireweave version cannot restrict peers')
  }
  if (session.seal) session.seal.admits = opening(session, allow)
  const connect = session._maybeConnect.bind(session)
  session._maybeConnect = (peerKey) => {
    if (!allow(peerKey)) return
    const held = session.peers?.has(peerKey)
    connect(peerKey)
    if (!held && session.peers?.has(peerKey)) onConnecting?.(peerKey)
  }
}

const parsed = (content) => {
  try {
    return JSON.parse(content)
  } catch {
    return null
  }
}

export function readPresence(session, read) {
  if (typeof session._onPresence !== 'function') throw new Error('this wireweave version does not let presence be read first')
  const act = session._onPresence.bind(session)
  session._onPresence = (event) => {
    read(event.pubkey, parsed(event.content))
    return act(event)
  }
}

export function connectToHostOnly(session, hostKey, admitted = new Set()) {
  restrictPeers(session, (peerKey) => peerKey === hostKey || admitted.has(peerKey))
  const pool = session.pool
  const subscribe = pool.subscribe.bind(pool)
  pool.subscribe = (id, filters, ...rest) => subscribe(id, id.startsWith('data-presence-') ? filters.map((filter) => ({ ...filter, authors: [hostKey] })) : filters, ...rest)
}

export function leaveUnannounced(session) {
  if (typeof session._publishPresence !== 'function') {
    throw new Error('this wireweave version cannot leave without announcing it')
  }
  const publish = session._publishPresence.bind(session)
  session._publishPresence = async (action) => (action === 'leave' ? undefined : publish(action))
}

const attributeOf = (description, name) => new RegExp('^a=' + name + ':([^\\r\\n]+)', 'm').exec(description?.sdp ?? '')?.[1].toLowerCase()

function madeAnew(before, offered, restarts) {
  if (!before?.sdp) return false
  const changed = (name) => attributeOf(before, name) !== attributeOf(offered, name)
  return changed('fingerprint') || (!restarts && changed('ice-ufrag'))
}

export function redialOnNewConnection(session, { restarts }) {
  if (typeof session._applySignal !== 'function' || typeof session._closePeer !== 'function') {
    throw new Error('this wireweave version cannot answer a new connection of a known peer')
  }
  const apply = session._applySignal.bind(session)
  const newest = boundedMap()
  const current = (from, { since, n, peerSince }) => {
    if (peerSince && peerSince !== session.sessionStart) return false
    const last = newest.get(from)
    if (last && last.since === since && n < last.n) return false
    newest.set(from, { since, n })
    return true
  }
  session._applySignal = (from, data) => {
    if (data?.type === 'offer' && current(from, data) && madeAnew(session.peers.get(from)?.pc?.remoteDescription, data.data, restarts)) session._closePeer(from)
    return apply(from, data)
  }
}

export function dropPeer(session, peerKey) {
  session._closePeer?.(peerKey)
}
