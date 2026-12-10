import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRtcTransport } from './rtc-node.js'
import { createRtcTransport as createBrowserTransport } from '../web/src/rtc-browser.js'
import { STUN_SERVERS } from './stun.js'
import { startRelays } from './pairing/fixtures.mjs'

const companies = (servers) => new Set(servers.flatMap((server) => [].concat(server.urls)).map((url) => url.split(':')[1].split('.').slice(-2).join('.')))

test('stun-host: a host asks two STUN servers of two companies and no others', async (t) => {
  const net = await startRelays(1)
  t.after(() => net.close())
  const { session, relayPool } = await createRtcTransport({ relays: net.urls })
  t.after(() => relayPool.disconnect())
  assert.deepEqual(session.iceServers, STUN_SERVERS)
  assert.deepEqual([...companies(session.iceServers)].sort(), ['cloudflare.com', 'google.com'])
})

test('stun-web: the browser client asks the same two', (t) => {
  const real = globalThis.WebSocket
  globalThis.WebSocket = class { readyState = 0; send() {} close() {} }
  t.after(() => { globalThis.WebSocket = real })
  const { session, relayPool } = createBrowserTransport()
  t.after(() => relayPool.disconnect())
  assert.deepEqual(session.iceServers, STUN_SERVERS)
})
