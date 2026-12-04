import { installRtcGlobals, nativeIceServers } from './rtc-node.js'
import { startTurn } from './turn-fixture.mjs'
import { turnServer, turnSetting } from './turn.js'

const turn = await startTurn({ username: 'sharer@home', password: 'Hush:/ %?#@secret' })
await installRtcGlobals()
const ndc = await import('node-datachannel')
const own = turnSetting({ turn: [turn.url], env: { SHARESIES_TURN_USERNAME: 'sharer@home', SHARESIES_TURN_PASSWORD: 'Hush:/ %?#@secret' } })
const host = new ndc.PeerConnection('host', { iceServers: nativeIceServers([turnServer(own)]), iceTransportPolicy: 'relay' })
const guest = new ndc.PeerConnection('guest', { iceServers: [] })
const offered = []
for (const [from, to] of [[host, guest], [guest, host]]) {
  from.onLocalDescription((sdp, type) => to.setRemoteDescription(sdp, type))
  from.onLocalCandidate((candidate, mid) => {
    if (from !== host) return
    offered.push(candidate)
    to.addRemoteCandidate(candidate, mid)
  })
}
const finish = (heard) => process.stdout.write(JSON.stringify({ heard, offered, seen: turn.seen }), () => process.exit(0))
setTimeout(() => finish(null), 20000)
guest.onDataChannel((channel) => channel.onMessage(finish))
const channel = host.createDataChannel('x')
channel.onOpen(() => channel.sendMessage('through the relay'))
