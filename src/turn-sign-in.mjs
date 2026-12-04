import { installRtcGlobals, makeNativePeerConnectionFactory } from './rtc-node.js'

await installRtcGlobals()
const ndc = await import('node-datachannel')
const { RTCPeerConnection } = await import('node-datachannel/polyfill')
const connect = makeNativePeerConnectionFactory({ PeerConnection: ndc.PeerConnection, PolyfillRTCPeerConnection: RTCPeerConnection })
const pc = connect({ iceServers: [{ urls: 'turn:127.0.0.1:' + process.argv[2], username: 'sharer@home', credential: 'p:a/s s' }] })
pc.createDataChannel('probe')
await pc.setLocalDescription()
setTimeout(() => process.exit(1), 20000)
