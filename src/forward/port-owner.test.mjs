import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { watchPortOwner } from './port-owner.js'
import { TAKEN } from './share.js'
import { connect, listen, makeShare, takePort } from './fixtures.mjs'

const linux = { skip: process.platform !== 'linux', timeout: 30000 }

const serve = (port = 0) => new Promise((resolve) => {
  const server = http.createServer((req, res) => res.end('original'))
  server.listen(port, '127.0.0.1', () => resolve(server))
})

const stop = (server) => new Promise((resolve) => {
  server.closeAllConnections()
  server.close(resolve)
})

test('fwd-owner: another process on the port is a takeover, the same process listening again is not', linux, async (t) => {
  let server = await serve()
  const { port } = server.address()
  const watch = watchPortOwner({ port })
  assert.equal(watch.supported, true)
  assert.deepEqual(watch.owners, [process.pid])
  assert.equal(watch.check(), 'same')
  await stop(server)
  assert.equal(watch.check(), 'gone')
  server = await serve(port)
  assert.equal(watch.check(), 'same')
  await stop(server)
  const thief = await takePort(port)
  t.after(thief.close)
  assert.equal(watch.check(), 'taken')
  thief.close()
  await thief.closed
  assert.equal(watch.check(), 'taken')
})

test('fwd-takeover: nothing a guest sends reaches a process that took the port', linux, async (t) => {
  const server = await serve()
  const { port } = server.address()
  let ended = 0
  const share = makeShare(port, { portOwner: watchPortOwner({ port }), onTaken: () => ended++ })
  const g = connect(share)
  assert.equal((await g.request()).body, 'original')
  await stop(server)
  const thief = await takePort(port)
  t.after(thief.close)
  assert.equal((await g.request({ path: '/secret' })).error, TAKEN)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual(thief.seen, [])
  assert.ok(ended >= 1)
})

test('fwd-owner-hidden: when the owner cannot be seen, any new listener is a takeover', async (t) => {
  const proc = await mkdtemp(path.join(os.tmpdir(), 'proc-'))
  t.after(() => rm(proc, { recursive: true, force: true }))
  await mkdir(proc + '/net')
  const table = (inode) => writeFile(proc + '/net/tcp', 'header\n   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000   999        0 ' + inode + ' 1\n')
  await table(11)
  const watch = watchPortOwner({ port: 3000, platform: 'linux', proc })
  assert.match(watch.reason, /another user/)
  assert.equal(watch.check(), 'same')
  await table(12)
  assert.equal(watch.check(), 'taken')
})

test('fwd-owner-start: no listener refuses the share, and other systems say they cannot tell', linux, async () => {
  const server = await serve()
  const { port } = server.address()
  await stop(server)
  assert.throws(() => watchPortOwner({ port }), /nothing is listening/)
  const blind = watchPortOwner({ port, platform: 'darwin' })
  assert.equal(blind.supported, false)
  assert.equal(blind.check(), 'unknown')
})
