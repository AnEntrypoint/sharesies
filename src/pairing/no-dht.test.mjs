import { test } from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import DHT from 'hyperdht'
import { runServer } from '../server.js'
import { browser, pause, until } from './live-fixtures.mjs'
import { connections, createWorld, startRelays } from './fixtures.mjs'

async function listeningPost(t) {
  const socket = dgram.createSocket('udp4')
  const post = { heard: 0, bootstrap: null }
  socket.on('message', () => { post.heard += 1 })
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve))
  post.bootstrap = [{ host: '127.0.0.1', port: socket.address().port }]
  t.after(() => socket.close())
  return post
}

test('pair-no-dht: a paired terminal share sends nothing to HyperDHT, where no guest of it could join', { skip: process.platform === 'win32', timeout: 40000 }, async (t) => {
  const control = await listeningPost(t)
  const node = new DHT({ bootstrap: control.bootstrap })
  await until(() => control.heard > 0, 'a HyperDHT node to call its bootstrap', 10000)
  await node.destroy()

  const post = await listeningPost(t)
  const net = await startRelays()
  t.after(() => net.close())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-no-dht-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const said = []
  const log = t.mock.method(console, 'log', (line) => said.push(String(line)))
  const starting = runServer({ command: 'cat', pair: page.code, confirmPairing: async () => true, localTTY: false, bootstrap: post.bootstrap, iceServers: [], auditLog: path.join(dir, 'audit.log') })
  await page.sharer()
  const host = await Promise.race([starting, pause(20000).then(() => null)])
  log.mock.restore()
  try {
    await pause(1000)
    assert.equal(post.heard, 0, 'datagrams sent to the HyperDHT bootstrap')
    assert.ok(host, 'the share started')
    assert.equal(host.node, null)
    assert.doesNotMatch(said.join('\n'), /HyperDHT|Host key/)
  } finally {
    await host?.stop()
  }
})

test('pair-one-line: a paired terminal share reads its grants and signals over one connection to each relay', { skip: process.platform === 'win32', timeout: 40000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-one-line-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  await pause(500)
  const before = connections(net)
  t.mock.method(console, 'log', () => {})
  const starting = runServer({ command: 'cat', pair: page.code, confirmPairing: async () => true, localTTY: false, iceServers: [], auditLog: path.join(dir, 'audit.log') })
  await page.sharer()
  const host = await starting
  try {
    await pause(1500)
    assert.deepEqual(connections(net), before.map((n) => n + 1))
  } finally {
    await host.stop()
  }
})
