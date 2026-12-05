import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import { parseArgs } from '../sharesies.mjs'
import { runServer } from './server.js'
import { startRelays } from './zellous/fixtures.mjs'

async function shared(t, words, extra = {}) {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-flags-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const said = []
  const log = t.mock.method(console, 'log', (line) => said.push(String(line)))
  const start = async (more) => {
    const { connect, positionals, app, shell, help, version, ...options } = parseArgs([...words(dir), ...more, '--audit-log', path.join(dir, 'audit.log')])
    const named = app ? app.split(/\s+/) : positionals
    const host = await runServer({ ...options, command: named[0], args: named.slice(1), localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], ...extra })
    t.after(() => host.stop())
    return host
  }
  return { start, dir, said, log }
}

test('flag-identity: the file named on the command line holds the host key, and a second share has the same one', { skip: process.platform === 'win32', timeout: 40000 }, async (t) => {
  const { start, dir, said, log } = await shared(t, (folder) => ['--identity', path.join(folder, 'kept.json')])
  const first = await start(['cat'])
  await first.stop()
  const second = await start(['cat'])
  await second.stop()
  log.mock.restore()
  assert.ok(fs.existsSync(path.join(dir, 'kept.json')))
  const keys = said.filter((line) => line.startsWith('Host key:'))
  assert.equal(keys.length, 2)
  assert.equal(keys[0], keys[1])
})

test('flag-app: an app named with the flag is run with its own words', { skip: process.platform === 'win32', timeout: 40000 }, async (t) => {
  const { start, said, log } = await shared(t, () => [])
  const host = await start(['--app', 'cat -u'])
  await host.stop()
  log.mock.restore()
  assert.ok(said.includes('App:       cat -u'), said.join('\n'))
})

test('flag-web-base: browser links are printed under the address given on the command line', { skip: process.platform === 'win32', timeout: 40000 }, async (t) => {
  const net = await startRelays(1)
  t.after(() => net.close())
  const { start, said, log } = await shared(t, () => ['--web', '--web-base', 'https://mine.example/join/'], { relays: net.urls })
  const host = await start(['cat'])
  await host.stop()
  log.mock.restore()
  const links = said.filter((line) => line.trim().startsWith('https://'))
  assert.ok(links.length, said.join('\n'))
  for (const link of links) assert.match(link.trim(), /^https:\/\/mine\.example\/join\/#/)
})
