import dgram from 'node:dgram'
import os from 'node:os'
import { createRequire } from 'node:module'

const ndc = createRequire(import.meta.url)('node-datachannel')
const bind = process.argv[2] || '::1'
const addresses = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((one) => one.family === 'IPv6').map((one) => name + ' ' + one.address + (one.internal ? ' (internal)' : '')))
console.log('IPv6 addresses here: ' + (addresses.join(', ') || 'none'))

const udp = await new Promise((resolve) => {
  const server = dgram.createSocket('udp6')
  const client = dgram.createSocket('udp6')
  let done = false
  const finish = (result) => { if (done) return; done = true; server.close(); client.close(); resolve(result) }
  server.on('message', (message, from) => server.send('pong', from.port, from.address))
  client.on('message', () => finish('works'))
  setTimeout(() => finish('no reply'), 3000).unref()
  server.bind(0, '::1', () => client.bind(0, '::1', () => client.send('ping', server.address().port, '::1')))
})
console.log('UDP over ::1: ' + udp)

const a = new ndc.PeerConnection('probe-a', { iceServers: [], bindAddress: bind })
const b = new ndc.PeerConnection('probe-b', { iceServers: [], bindAddress: bind })
const queue = { a: [], b: [] }
const ready = { a: false, b: false }
const seen = { a: [], b: [] }
const states = { a: 'new', b: 'new' }
const feed = (side, pc) => (candidate, mid) => { seen[side].push(candidate.split(' ')[4] + ' ' + (candidate.match(/typ (\w+)/)?.[1] ?? '?')); if (ready[side]) pc.addRemoteCandidate(candidate, mid); else queue[side].push([candidate, mid]) }
const open = (side, pc) => { ready[side] = true; for (const [candidate, mid] of queue[side].splice(0)) pc.addRemoteCandidate(candidate, mid) }
a.onStateChange((s) => { states.a = s })
b.onStateChange((s) => { states.b = s })
a.onLocalCandidate(feed('b', b))
b.onLocalCandidate(feed('a', a))
a.onLocalDescription((sdp, type) => { b.setRemoteDescription(sdp, type); open('b', b) })
b.onLocalDescription((sdp, type) => { a.setRemoteDescription(sdp, type); open('a', a) })
a.createDataChannel('probe')
await new Promise((resolve) => setTimeout(resolve, 10000))
console.log('ICE with bindAddress ' + bind + ': a ' + states.a + ', b ' + states.b)
console.log('candidates a: ' + (seen.a.join(', ') || 'none') + '; b: ' + (seen.b.join(', ') || 'none'))
try { a.close(); b.close() } catch {}
setTimeout(() => { ndc.cleanup(); process.exit(0) }, 500)
