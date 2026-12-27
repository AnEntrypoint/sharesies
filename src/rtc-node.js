import { ensureNodeDatachannelBinary } from './native.js'
import { STUN_SERVERS } from './stun.js'
import { redialOnNewConnection } from './rtc-peers.js'

const NO_PROXY = '--rtc-proxy (SDK: rtcProxy) is refused: the WebRTC library sends nothing to a proxy and would connect directly'

export function refuseProxy(proxy) {
  if (proxy !== undefined && proxy !== null) throw new Error(NO_PROXY)
}

let installed = false

export async function installRtcGlobals(verification) {
  if (installed) return
  await ensureNodeDatachannelBinary(verification)
  const { RTCPeerConnection, RTCSessionDescription, RTCIceCandidate } =
    (await import('node-datachannel/polyfill'))
  if (typeof globalThis.RTCPeerConnection === 'undefined') globalThis.RTCPeerConnection = RTCPeerConnection
  if (typeof globalThis.RTCSessionDescription === 'undefined') globalThis.RTCSessionDescription = RTCSessionDescription
  if (typeof globalThis.RTCIceCandidate === 'undefined') globalThis.RTCIceCandidate = RTCIceCandidate
  installed = true
}

export function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, v) },
    removeItem: (k) => { map.delete(k) }
  }
}

export function nativeIceServers(servers = []) {
  return servers.flatMap(({ urls, username, credential }) => [].concat(urls).map((url) => {
    if (!username || !/^turns?:/.test(url)) return url
    return url.replace(/^(turns?:)(\/\/)?/, (_, scheme) => scheme + encodeURIComponent(username) + ':' + encodeURIComponent(credential ?? '') + '@')
  }))
}

export function makeNativePeerConnectionFactory({ portRangeBegin, portRangeEnd, udpMux = false, PeerConnection, PolyfillRTCPeerConnection }) {
  return (config) => {
    const nativeConfig = {
      iceServers: nativeIceServers(config.iceServers)
    }
    if (udpMux) nativeConfig.enableIceUdpMux = true
    if (portRangeBegin != null) nativeConfig.portRangeBegin = portRangeBegin
    if (portRangeEnd != null) nativeConfig.portRangeEnd = portRangeEnd
    let nativePc
    try {
      nativePc = new PeerConnection('sharesies-peer-' + Math.random().toString(36).slice(2), nativeConfig)
    } catch {
      throw new Error('the WebRTC library refused the connection settings; check the TURN settings')
    }
    return closingAfterItsChannels(new PolyfillRTCPeerConnection({ peerConnection: nativePc }))
  }
}

const CHANNEL_CLOSE_LIMIT_MS = 1000

function closingAfterItsChannels(pc) {
  const close = pc.close
  const reported = []
  const watch = (channel) => {
    reported.push(new Promise((resolve) => channel.addEventListener('close', resolve, { once: true })))
    return channel
  }
  const create = pc.createDataChannel
  pc.createDataChannel = (...args) => watch(create.apply(pc, args))
  pc.addEventListener?.('datachannel', ({ channel }) => watch(channel))
  pc.close = () => {
    let late
    const given = new Promise((resolve) => { late = setTimeout(resolve, CHANNEL_CLOSE_LIMIT_MS) })
    Promise.race([Promise.all(reported), given]).then(() => {
      clearTimeout(late)
      setImmediate(() => close.call(pc))
    })
  }
  return pc
}

export function describeSelectedCandidatePair(pc) {
  try {
    const pair = pc.selectedCandidatePair?.()
    if (!pair) return null
    return {
      localType: pair.local?.type || 'unknown',
      remoteType: pair.remote?.type || 'unknown',
      relayed: pair.local?.type === 'relay' || pair.remote?.type === 'relay'
    }
  } catch {
    return null
  }
}

const TURN_RULE = '!'.repeat(72)

export const turnBanner = ({ peerPubkey, why }) => [
  '',
  TURN_RULE,
  'sharesies: WARNING: TRAFFIC IS GOING THROUGH A TURN RELAY',
  'Peer ' + peerPubkey.slice(0, 12) + ': no direct connection could be made.',
  'Why: ' + (why || 'the other side found no direct path and asked for the relay'),
  'The relay sees who connects and how much is sent, not what is sent.',
  TURN_RULE,
  ''
].join('\n')

export function warnOnRelay(session, print = (text) => console.warn(text)) {
  session.addEventListener('peer-path', ({ detail }) => {
    if (detail.path === 'turn') print(turnBanner(detail))
  })
}

export async function createRtcTransport({ namespace = 'sharesies', portRangeBegin, portRangeEnd, udpMux = false, signalingSeed, relays, iceServers = STUN_SERVERS, sockets, sealing = true } = {}) {
  await installRtcGlobals()
  const [
    { RelayPool, NostrAuth, createDataSession, createFSM, sessionSeal },
    NostrTools,
    XState,
    { WebSocket },
    ndc,
    { RTCPeerConnection: PolyfillRTCPeerConnection }
  ] = await Promise.all([
    import('wireweave'),
    import('nostr-tools'),
    import('xstate'),
    import('ws'),
    import('node-datachannel'),
    import('node-datachannel/polyfill')
  ])

  const storage = createMemoryStorage()
  const auth = new NostrAuth({ nostrTools: NostrTools, storage, extension: null })
  if (signalingSeed) auth.importKey(signalingSeed)
  else auth.generateKey()

  const relayPool = new RelayPool({ verifyEvent: NostrTools.verifyEvent, WebSocketImpl: sockets ?? WebSocket, ...(relays ? { relays, fallbackRelays: [], autoRotate: false } : {}) })
  relayPool.connect()

  const fsm = createFSM(XState)
  const createPeerConnection = makeNativePeerConnectionFactory({
    portRangeBegin, portRangeEnd, udpMux,
    PeerConnection: ndc.PeerConnection,
    PolyfillRTCPeerConnection
  })
  const seal = sealing ? sessionSeal({ nostrTools: NostrTools, secretKey: auth.privkey, admits: () => true }) : null
  const session = createDataSession({ fsm, xstate: XState, relayPool, auth, namespace, createPeerConnection, iceServers, maxReassemblyBytes: 0, seal })
  warnOnRelay(session)
  redialOnNewConnection(session, { restarts: false })

  return { session, relayPool, auth }
}
