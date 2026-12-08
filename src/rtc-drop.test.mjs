import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRtcTransport } from './rtc-node.js'

for (const state of ['failed', 'disconnected']) {
  test('rtc-drop-' + state + ': a host that made the offer dials again when its guest is ' + state + ', and does not throw', { timeout: 30000 }, async (t) => {
    const { session, relayPool, auth } = await createRtcTransport({ relays: ['ws://127.0.0.1:1'], iceServers: [] })
    t.after(async () => {
      await session.disconnect().catch(() => {})
      relayPool.disconnect()
    })
    assert.equal(typeof session._doIceRestart, 'function')
    assert.equal(typeof session._scheduleReconnect, 'function')
    await session.connect('drop-' + state, { namespace: 'sharesies' })
    const guest = '0'.repeat(63) + '1'
    assert.ok(auth.pubkey > guest)
    session._maybeConnect(guest)
    const { pc } = session.peers.get(guest)
    Object.defineProperty(pc, 'connectionState', { configurable: true, get: () => state })
    pc.onconnectionstatechange(new Event('connectionstatechange'))
    const deadline = Date.now() + 20000
    while (session.peers.has(guest) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(session.peers.has(guest), false)
    assert.ok(session.retrySchedule[guest], 'no new attempt is waiting')
  })
}
