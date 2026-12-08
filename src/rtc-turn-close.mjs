import { installRtcGlobals, makeNativePeerConnectionFactory } from './rtc-node.js'
import { startTurn } from './turn-fixture.mjs'

await installRtcGlobals()
const { PeerConnection } = await import('node-datachannel')
const { RTCPeerConnection } = await import('node-datachannel/polyfill')
const connect = makeNativePeerConnectionFactory({ PeerConnection, PolyfillRTCPeerConnection: RTCPeerConnection })
const turn = await startTurn({ username: 'sharer', password: 'secret' })
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const host = connect({ iceServers: [{ urls: turn.url, username: 'sharer', credential: 'secret' }] })
const guest = connect({ iceServers: [] })
const early = new Map([[host, []], [guest, []]])
for (const [from, to] of [[host, guest], [guest, host]]) {
  from.onicecandidate = ({ candidate }) => {
    if (!candidate || (from === host && !/ typ relay/.test(candidate.candidate))) return
    if (to.remoteDescription) to.addIceCandidate(candidate).catch(() => {})
    else early.get(to).push(candidate)
  }
}
const describe = async (from, to, description) => {
  await from.setLocalDescription(description)
  await to.setRemoteDescription(description)
  for (const candidate of early.get(to).splice(0)) await to.addIceCandidate(candidate).catch(() => {})
}
let kept
let heard
const arrived = new Promise((resolve) => { heard = resolve })
guest.ondatachannel = ({ channel }) => {
  kept = channel
  channel.onmessage = () => heard(true)
}
const channel = host.createDataChannel('data')
channel.onopen = () => channel.send('through the relay')
await describe(host, guest, await host.createOffer())
await describe(guest, host, await guest.createAnswer())
let late
const through = await Promise.race([arrived, new Promise((resolve) => { late = setTimeout(resolve, 15000, false) })])
clearTimeout(late)
console.log('relayed ' + through)
channel.close()
host.close()
kept?.close()
guest.close()
await pause(1000)
turn.close()
