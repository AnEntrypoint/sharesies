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

export function restrictPeers(session, allow) {
  if (typeof session._maybeConnect !== 'function' || typeof session._closePeer !== 'function') {
    throw new Error('this wireweave version cannot restrict peers')
  }
  const connect = session._maybeConnect.bind(session)
  session._maybeConnect = (peerKey) => {
    if (allow(peerKey)) connect(peerKey)
  }
}

export function dropPeer(session, peerKey) {
  session._closePeer?.(peerKey)
}
