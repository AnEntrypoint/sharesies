import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import { parseArgs } from '../sharesies.mjs'
import { runServer } from './server.js'
import { startRelays } from './pairing/fixtures.mjs'
import { until } from './pairing/live-fixtures.mjs'
import { runForward } from './forward/serve.js'
import { createRtcTransport } from './rtc-node.js'
import { restrictPeers } from './rtc-peers.js'
import { parseInvite, roomForHost } from './invite.js'
import { createHostLink } from '../web/src/host-link.js'
import { LIMITS } from './limits.js'
import { joinGuest } from './carry-fixtures.mjs'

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

test('flag-proxy: a proxy is refused however sharesies is started, since nothing would go through it', async () => {
  const given = ['--rtc-proxy', 'socks5://someone:hidden-word@127.0.0.1:1']
  const { connect, positionals, app, shell, help, version, ...options } = parseArgs(given)
  await assert.rejects(runServer({ ...options, command: 'cat', web: true }), /is refused/)
  await assert.rejects(runForward({ ...options, forward: '3000', pair: 'zpair1x' }), /is refused/)
  const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
  for (const words of [['cat'], ['bot'], ['--connect', 'a'.repeat(64)]]) {
    const run = spawnSync(process.execPath, [entry, ...given, ...words], { encoding: 'utf8', timeout: 20000 })
    assert.equal(run.status === 0, false, words.join(' '))
    assert.match(run.stderr, /is refused/, words.join(' '))
    assert.doesNotMatch(run.stderr + run.stdout, /hidden-word/)
  }
})

async function candidatePorts(t, words, guests) {
  const net = await startRelays(1)
  t.after(() => net.close())
  const { start, log } = await shared(t, () => ['--web', ...words], { relays: net.urls })
  const host = await start(['cat'])
  const { seed, hostKey } = parseInvite(host.invites[0].webUrl.split('#')[1])
  const ports = []
  for (let n = 0; n < guests; n += 1) {
    const { session, relayPool, auth } = await createRtcTransport({ relays: net.urls, iceServers: [] })
    t.after(() => {
      session.disconnect()
      relayPool.disconnect()
    })
    restrictPeers(session, (peer) => peer === hostKey)
    const apply = session._applySignal.bind(session)
    session._applySignal = (from, data) => {
      if (from === hostKey) ports.push(...[...JSON.stringify(data).matchAll(/ (\d+) typ host/g)].map((match) => Number(match[1])))
      return apply(from, data)
    }
    const roles = []
    createHostLink({ session, invite: { seed, hostKey }, guestKey: auth.pubkey, onOutput() {}, onRole: (role) => roles.push(role), onResize() {}, onExit() {}, onNotice() {} })
    await session.connect(await roomForHost(hostKey), { displayName: 'guest' })
    await until(() => roles.length, 'guest ' + (n + 1) + ' admitted', 30000)
  }
  log.mock.restore()
  return ports
}

async function carried(t, words) {
  const net = await startRelays(1)
  t.after(() => net.close())
  const { start, log } = await shared(t, () => ['--web', '--input', ...words], { relays: net.urls, limits: { ...LIMITS, rtcConnectTimeoutMs: 2000 } })
  const host = await start(['cat'])
  const seed = (name) => parseInvite(host.invites.find((i) => i.name === name).invite).seed
  const join = async (name, blocked) => {
    const guest = await joinGuest({ relays: net.urls, hostKey: host.webHostKey, seed: seed(name), blocked })
    t.after(() => guest.leave())
    return guest
  }
  const carrier = await join('view', false)
  await until(() => carrier.role)
  const guest = await join('input', true)
  await new Promise((resolve) => setTimeout(resolve, 8000))
  log.mock.restore()
  return guest.role
}

test('flag-no-carry: a guest with no direct path is passed on by another unless the share was started with the flag', { skip: process.platform === 'win32', timeout: 60000 }, async (t) => {
  assert.equal(await carried(t, []), 'input')
  assert.equal(await carried(t, ['--no-carry']), null)
})

test('flag-port-range: the ports a browser is offered lie in the range given on the command line', { skip: process.platform === 'win32', timeout: 60000 }, async (t) => {
  const ports = await candidatePorts(t, ['--rtc-port-range', '41830-41837'], 2)
  assert.ok(ports.length >= 2, 'ports ' + ports)
  for (const port of ports) assert.ok(port >= 41830 && port <= 41837, 'port ' + port)
})

test('flag-udp-mux: with the flag every browser is offered the same port', { skip: process.platform === 'win32', timeout: 60000 }, async (t) => {
  const ports = await candidatePorts(t, ['--rtc-udp-mux', '--rtc-port-range', '41840-41847'], 3)
  assert.ok(ports.length >= 3, 'ports ' + ports)
  assert.equal(new Set(ports).size, 1, 'ports ' + ports)
})
