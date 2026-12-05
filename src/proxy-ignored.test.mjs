import { test } from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import net from 'node:net'
import { installRtcGlobals } from './rtc-node.js'

async function listeningProxy(t) {
  const heard = { tcp: 0, udp: 0 }
  const server = net.createServer((socket) => {
    heard.tcp += 1
    socket.destroy()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const datagrams = dgram.createSocket('udp4')
  datagrams.on('message', () => { heard.udp += 1 })
  await new Promise((resolve) => datagrams.bind(port, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    datagrams.close()
  })
  return { port, heard }
}

test('proxy-ignored: given a proxy, the WebRTC library sends it nothing and connects directly, which is why a proxy is refused', { timeout: 30000 }, async (t) => {
  await installRtcGlobals()
  const ndc = await import('node-datachannel')
  const proxy = await listeningProxy(t)
  for (const type of ['Socks5', 'Http']) {
    const through = new ndc.PeerConnection('through', { iceServers: [], proxyServer: { type, ip: '127.0.0.1', port: proxy.port } })
    const other = new ndc.PeerConnection('other', { iceServers: [] })
    for (const [from, to] of [[through, other], [other, through]]) {
      from.onLocalDescription((sdp, kind) => to.setRemoteDescription(sdp, kind))
      from.onLocalCandidate((candidate, mid) => to.addRemoteCandidate(candidate, mid))
    }
    let heard = null
    let kept = null
    other.onDataChannel((channel) => {
      kept = channel
      channel.onMessage((message) => { heard = message })
    })
    const channel = through.createDataChannel('x')
    channel.onOpen(() => channel.sendMessage('direct'))
    const deadline = Date.now() + 10000
    while (heard === null && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(heard, 'direct', type)
    const closed = [channel, kept].map((end) => new Promise((resolve) => end.onClosed(resolve)))
    channel.close()
    await Promise.all(closed)
    through.close()
    other.close()
  }
  ndc.cleanup()
  assert.deepEqual(proxy.heard, { tcp: 0, udp: 0 })
})
