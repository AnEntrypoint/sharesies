import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { makeNativePeerConnectionFactory } from './rtc-node.js'

test('rtc-close-order: a channel closed just before its connection is closed natively first', async () => {
  const closed = []
  class Connection {
    channel = { close: () => setImmediate(() => closed.push('channel')) }
    close() { closed.push('connection') }
  }
  const pc = makeNativePeerConnectionFactory({ PeerConnection: class {}, PolyfillRTCPeerConnection: Connection })({})
  pc.channel.close()
  pc.close()
  await new Promise((resolve) => setImmediate(() => setImmediate(resolve)))
  assert.deepEqual(closed, ['channel', 'connection'])
})

test('rtc-close-exit: a program that dropped many peers ends by itself', { timeout: 55000 }, () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./rtc-close.mjs', import.meta.url)), '240', '48'], { encoding: 'utf8', timeout: 45000, killSignal: 'SIGKILL' })
  assert.match(run.stdout, /closed 240/, run.stderr.slice(-500))
  assert.equal(run.status, 0, 'the program was still alive after its last close')
})
