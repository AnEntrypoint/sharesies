import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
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

const root = fileURLToPath(new URL('..', import.meta.url))

const shipped = (entry) => entry.endsWith('/*.js')
  ? readdirSync(path.join(root, path.dirname(entry))).filter((name) => name.endsWith('.js')).map((name) => path.dirname(entry) + '/' + name)
  : [entry]

test('rtc-never-cleanup: nothing shipped that loads the WebRTC library calls its cleanup()', () => {
  const { files } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  const loading = files.flatMap(shipped).filter((name) => /\.m?js$/.test(name))
    .filter((name) => /['"]node-datachannel(\/[\w-]+)?['"]/.test(readFileSync(path.join(root, name), 'utf8')))
  assert.ok(loading.includes('src/rtc-node.js') && loading.includes('src/doctor.js'), loading.join(' '))
  for (const name of loading) assert.doesNotMatch(readFileSync(path.join(root, name), 'utf8'), /\bcleanup\b(?=\s*(\(|\}|,))/, name)
})

test('rtc-turn-exit: after a relayed connection is closed the program ends by itself, without cleanup()', { timeout: 55000 }, () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./rtc-turn-close.mjs', import.meta.url))], { encoding: 'utf8', timeout: 45000, killSignal: 'SIGKILL' })
  assert.match(run.stdout, /relayed true/, run.stderr.slice(-500))
  assert.equal(run.status, 0, 'the program was still alive after its last close')
})
