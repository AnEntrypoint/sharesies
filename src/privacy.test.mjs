import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import DHT from 'hyperdht'
import createTestnet from 'hyperdht/testnet.js'
import { runServer } from './server.js'
import { AUDIT_KIND } from './pairing/events.js'
import { createWorld, startRelays } from './pairing/fixtures.mjs'
import { browser, pause, until, zellousGuest } from './pairing/live-fixtures.mjs'
import { localAddress } from './turn-fixture.mjs'
import { FRAME } from './rtc-protocol.js'

const posix = { skip: process.platform === 'win32', timeout: 60000 }
const SCRIPT = 'echo SHOWN-$((6000+7))-ON-SCREEN; echo "ENV:$USER:$TZ:${PROBE_NOT_PASSED-withheld}:END"; read typed; sleep 30'

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-privacy-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function withEnvironment(t, values) {
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]))
  Object.assign(process.env, values)
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
}

async function paired(t, { guests = ['guest'], options = {}, sealing = true } = {}) {
  withEnvironment(t, { PROBE_NOT_PASSED: 'secret-of-the-sharer', USER: 'sharer-login', TZ: 'Pacific/Chatham' })
  const net = await startRelays()
  t.after(() => net.close())
  const dir = folder(t)
  const cwd = path.join(dir, 'private-project-name')
  fs.mkdirSync(cwd)
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  t.mock.method(console, 'log', () => {})
  const auditLog = path.join(dir, 'audit.log')
  const starting = runServer({ command: 'sh', args: ['-c', SCRIPT, 'argument-for-the-app'], cwd, input: true, dangerShell: true, pair: page.code, confirmPairing: async () => true, confirmInput: async () => true, localTTY: false, iceServers: [], auditLog, zellousTiming: { evaluateMs: 200, probeMs: 1000 }, ...options })
  const sharer = await page.sharer()
  const host = await starting
  t.after(() => host.stop())
  const joined = {}
  for (const name of guests) {
    sharer.grant(w[name], name === 'guest' ? 'input' : 'view')
    joined[name] = await zellousGuest(w, w[name], net.urls, { sealing })
    t.after(() => joined[name].close())
  }
  const events = () => [...new Map(net.relays.flatMap((relay) => relay.events).map((event) => [event.id, event])).values()]
  return { w, net, host, joined, events, auditLog, cwd }
}

const typedAndSeen = async (share) => {
  const guest = share.joined.guest
  await until(() => guest.seen.roles.at(-1) === 'input' && guest.seen.output.includes('SHOWN-6007-ON-SCREEN'), 'the guest to see the screen and type', 30000)
  guest.send(FRAME.STDIN, 'keystrokes-of-the-guest\n')
  await pause(1000)
}

const content = (event) => {
  try {
    return JSON.parse(event.content)
  } catch {
    return {}
  }
}

test('priv-relay-private: no relay is given the screen, keystrokes, app arguments, working directory or environment', posix, async (t) => {
  const share = await paired(t)
  await typedAndSeen(share)
  const everything = JSON.stringify(share.events())
  for (const secret of ['SHOWN-6007', 'keystrokes-of-the-guest', 'argument-for-the-app', 'private-project-name', 'secret-of-the-sharer', 'sharer-login']) assert.ok(!everything.includes(secret), 'a relay holds ' + secret)
})

const answerOf = (share) => share.events().map(content).find((c) => c.mac !== undefined)
const signedShareOf = (share) => share.events().map(content).find((c) => c.server && c.pair)
const signalsOf = (share) => share.events().filter((e) => e.tags.some((tag) => tag[0] === 'd' && tag[1].startsWith('wireweave-data-rtc:')))

test('priv-relay-clear: anyone reading the relays learns the program name and who may watch or type, and not how it is contained', posix, async (t) => {
  const share = await paired(t)
  await typedAndSeen(share)
  assert.equal(signedShareOf(share).label, 'sh')
  assert.deepEqual(['label', 'sandbox'].filter((key) => key in answerOf(share)), [])
  assert.ok(!JSON.stringify(share.events()).includes('dangerConfirmed'), 'a relay holds the containment report')
  assert.ok(share.events().map(content).some((c) => c.target?.user === share.w.guest.pubkey && c.scope === 'input'))
})

test('priv-relay-addresses: between a host and a guest that both seal, no relay holds a network address, a connection password or what kind a signal is', posix, async (t) => {
  const share = await paired(t)
  await typedAndSeen(share)
  const signals = signalsOf(share)
  assert.ok(new Set(signals.map((e) => e.pubkey)).size >= 2, 'signals of both ends')
  for (const signal of signals) {
    assert.deepEqual(Object.keys(content(signal)).sort(), ['box', 'enc', 'v'])
    assert.ok(!/:(offer|answer|ice):/.test(signal.tags.find((tag) => tag[0] === 'd')[1]))
  }
  const everything = JSON.stringify(share.events())
  for (const secret of [localAddress(), 'candidate:', 'ice-pwd', 'fingerprint:']) assert.ok(!everything.includes(secret), 'a relay holds ' + secret)
})

test('priv-relay-addresses-unsealed: with a guest that does not seal as sharesies does, still no relay holds a network address', posix, async (t) => {
  const share = await paired(t, { sealing: false })
  await typedAndSeen(share)
  assert.ok(new Set(signalsOf(share).map((e) => e.pubkey)).size >= 2, 'signals of both ends')
  const everything = JSON.stringify(share.events())
  for (const secret of [localAddress(), 'candidate:', 'ice-pwd', 'fingerprint:']) assert.ok(!everything.includes(secret), 'a relay holds ' + secret)
})

test('priv-relay-audit: audit records can be read by the owner and admins only, though who they are for and when is public', posix, async (t) => {
  const share = await paired(t)
  await typedAndSeen(share)
  const records = share.events().filter((e) => e.kind === AUDIT_KIND)
  assert.ok(records.length)
  for (const record of records) {
    assert.deepEqual(Object.keys(content(record)).sort(), ['to', 'v', 'zellous'])
    assert.deepEqual(Object.keys(content(record).to).sort(), [share.w.owner.pubkey, share.w.admin.pubkey].sort())
    assert.ok(!record.content.includes(share.w.guest.pubkey) && !/"(type|subject|scope)"/.test(record.content), record.content.slice(0, 200))
  }
})

test('priv-guest-sees: a guest learns the key and access of everyone else watching, and how the program is contained', posix, async (t) => {
  const share = await paired(t, { guests: ['guest', 'other'] })
  const view = () => share.joined.other.seen.views.at(-1)
  await until(() => view()?.watchers.length === 2, 'both to be listed', 30000)
  assert.deepEqual(view().watchers.map((one) => one.pubkey).sort(), [share.w.guest.pubkey, share.w.other.pubkey].sort())
  assert.equal(view().sandbox.active, false)
})

test('priv-program: the shared program is told the user name and time zone of the sharer and nothing they did not pass', posix, async (t) => {
  const share = await paired(t)
  await until(() => share.joined.guest.seen.output.includes(':END'), 'the program to print what it was given', 30000)
  assert.match(share.joined.guest.seen.output, /ENV:sharer-login:Pacific\/Chatham:withheld:END/)
})

test('priv-local-log: the audit log on this machine names guests and keeps no screen, keystrokes or network address, and only its owner reads it', posix, async (t) => {
  const share = await paired(t)
  await typedAndSeen(share)
  await share.host.stop()
  const log = fs.readFileSync(share.auditLog, 'utf8')
  assert.ok(log.includes(share.w.guest.pubkey))
  for (const absent of ['SHOWN-6007', 'keystrokes-of-the-guest', 'secret-of-the-sharer', localAddress()]) assert.ok(!log.includes(absent), 'the log holds ' + absent)
  assert.equal(fs.statSync(share.auditLog).mode & 0o077, 0)
})

test('priv-dht-empty: two paired shares with one kept identity publish no DHT key and nothing else of their own that ties them together', posix, async (t) => {
  const identity = path.join(folder(t), 'identity')
  const published = []
  for (let n = 0; n < 2; n += 1) {
    const share = await paired(t, { guests: [], options: { identity } })
    const answer = answerOf(share)
    const delegation = signedShareOf(share)
    assert.deepEqual([answer.dht, delegation.dht], ['', ''])
    await share.host.stop()
    published.push(new Set(JSON.stringify(share.events()).match(/[0-9a-f]{64}/g)))
  }
  assert.deepEqual([...published[0]].filter((value) => published[1].has(value)), [])
})

test('priv-dht-lookup: whoever holds the key of a HyperDHT share, with no invite, can find that it is up', posix, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  t.mock.method(console, 'log', () => {})
  const host = await runServer({ command: 'cat', localTTY: false, bootstrap: testnet.bootstrap, auditLog: path.join(folder(t), 'audit.log') })
  t.after(() => host.stop())
  const stranger = new DHT({ bootstrap: testnet.bootstrap })
  t.after(() => stranger.destroy())
  const found = []
  for await (const answer of stranger.findPeer(Buffer.from(host.hostKey, 'hex'))) found.push(answer)
  assert.ok(found.some((answer) => answer.peer?.publicKey?.toString('hex') === host.hostKey), 'nothing was found: ' + found.length)
  await host.stop()
})
