import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { ensureNodeDatachannelBinary, NODE_DATACHANNEL, packageDirectory, platformKey } from './native.js'
import { installRtcGlobals } from './rtc-node.js'

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const ADDON = 'build/Release/node_datachannel.node'
const genuine = Buffer.from('the genuine binding')

function archiveOf(contents) {
  const header = Buffer.alloc(512)
  header.write(ADDON, 0)
  header.write(contents.length.toString(8).padStart(11, '0'), 124)
  const body = Buffer.alloc(Math.ceil(contents.length / 512) * 512)
  contents.copy(body)
  return gzipSync(Buffer.concat([header, body, Buffer.alloc(1024)]))
}

function setup(t, { binary, served = archiveOf(genuine), archive = hash(archiveOf(genuine)), version = '9.9.9' } = {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'sharesies-native-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version }))
  if (binary) {
    mkdirSync(path.join(directory, 'build/Release'), { recursive: true })
    writeFileSync(path.join(directory, ADDON), binary)
  }
  const requests = []
  const pins = { version: '9.9.9', releases: 'https://example.invalid', platforms: { 'test-cpu': { archive, binary: hash(genuine) } } }
  const run = (platform = 'test-cpu') => ensureNodeDatachannelBinary({ directory, platform, pins, fetchImpl: async (url) => { requests.push(url); return new Response(served) } })
  const left = () => existsSync(path.join(directory, 'build/Release')) ? readdirSync(path.join(directory, 'build/Release')) : []
  return { directory, requests, run, left }
}

test('native-fetch: the pinned archive installs the pinned binary', async (t) => {
  const s = setup(t)
  await s.run()
  assert.deepEqual(readFileSync(path.join(s.directory, ADDON)), genuine)
  assert.deepEqual(s.left(), ['node_datachannel.node'])
  assert.deepEqual(s.requests, ['https://example.invalid/v9.9.9/node-datachannel-v9.9.9-napi-v8-test-cpu.tar.gz'])
})

test('native-archive: another archive is refused and nothing is written', async (t) => {
  const other = gzipSync(Buffer.alloc(1024))
  const s = setup(t, { served: Buffer.concat([archiveOf(genuine), other]) })
  await assert.rejects(s.run(), /archive .* does not match/)
  assert.deepEqual(s.left(), [])
})

test('native-binary: a pinned archive holding another binary is refused', async (t) => {
  const served = archiveOf(Buffer.from('something else'))
  const s = setup(t, { served, archive: hash(served) })
  await assert.rejects(s.run(), /binary in .* does not match/)
  assert.deepEqual(s.left(), [])
})

test('native-present: a binary already on disk is loaded only if it matches', async (t) => {
  const bad = setup(t, { binary: Buffer.from('planted') })
  await assert.rejects(bad.run(), /was not loaded/)
  assert.deepEqual(bad.requests, [])
  const good = setup(t, { binary: genuine })
  await good.run()
  assert.deepEqual(good.requests, [])
})

test('native-version: an unpinned version is refused', async (t) => {
  const s = setup(t, { binary: genuine, version: '9.9.10' })
  await assert.rejects(s.run(), /pinned checksums/)
})

test('native-platform: a platform without a pin is refused', async (t) => {
  const s = setup(t)
  await assert.rejects(s.run('plan9-mips'), /no pinned node-datachannel binary/)
  assert.deepEqual(s.requests, [])
})

test('native-installed: the pins match what is installed here', async (t) => {
  assert.equal(JSON.parse(readFileSync(path.join(packageDirectory(), 'package.json'), 'utf8')).version, NODE_DATACHANNEL.version)
  assert.ok(NODE_DATACHANNEL.platforms[platformKey()])
  if (!existsSync(path.join(packageDirectory(), ADDON))) return t.skip('no binary installed yet')
  await ensureNodeDatachannelBinary({ fetchImpl: () => { throw new Error('unexpected download') } })
})

test('native-platform-key: platform names follow the release assets', () => {
  assert.equal(platformKey('linux', 'x64', true), 'linuxmusl-x64')
  assert.equal(platformKey('linux', 'arm64', false), 'linux-arm64')
  assert.equal(platformKey('win32', 'ia32', false), 'win32-x86')
})

test('native-before-load: WebRTC is not loaded before the check passes', async () => {
  await assert.rejects(installRtcGlobals({ platform: 'plan9-mips' }), /no pinned node-datachannel binary/)
})
