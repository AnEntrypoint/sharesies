import { installRtcGlobals, makeNativePeerConnectionFactory } from './rtc-node.js'

await installRtcGlobals()
const { PeerConnection } = await import('node-datachannel')
const { RTCPeerConnection } = await import('node-datachannel/polyfill')
const connect = makeNativePeerConnectionFactory({ PeerConnection, PolyfillRTCPeerConnection: RTCPeerConnection })
const rounds = Number(process.argv[2] ?? 240)
const together = Number(process.argv[3] ?? 8)
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function round() {
  const a = connect({ iceServers: [] })
  const b = connect({ iceServers: [] })
  const early = new Map([[a, []], [b, []]])
  for (const [from, to] of [[a, b], [b, a]]) {
    from.onicecandidate = ({ candidate }) => {
      if (!candidate) return
      if (to.remoteDescription) to.addIceCandidate(candidate).catch(() => {})
      else early.get(to).push(candidate)
    }
  }
  const describe = async (from, to, description) => {
    await from.setLocalDescription(description)
    await to.setRemoteDescription(description)
    for (const candidate of early.get(to).splice(0)) await to.addIceCandidate(candidate).catch(() => {})
  }
  const dropped = new Promise((resolve) => {
    b.ondatachannel = async ({ channel }) => {
      channel.close()
      b.close()
      resolve()
    }
  })
  a.createDataChannel('data')
  await describe(a, b, await a.createOffer())
  await describe(b, a, await b.createAnswer())
  await Promise.race([dropped, pause(10000)])
  await pause(300)
  a.close()
}

for (let done = 0; done < rounds; done += together) await Promise.all(Array.from({ length: Math.min(together, rounds - done) }, round))
console.log('closed ' + rounds)
