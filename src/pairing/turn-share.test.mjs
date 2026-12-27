import { test } from 'node:test'
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import { blockPath } from '../carry-fixtures.mjs'
import { isRelayCandidate } from 'wireweave/direct'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { listen } from '../forward/fixtures.mjs'
import { startTurn } from '../turn-fixture.mjs'
import { paired } from './cli-fixtures.mjs'
import { until } from './live-fixtures.mjs'

const posix = { skip: process.platform === 'win32', timeout: 320000 }
const RELAY_MS = 130000
const THROUGH_MS = 150000
const USER = 'sharer@home'
const PASSWORD = 'Hush:/ %?#@secret'
const leaks = (text) => [USER, PASSWORD, 'Hush'].some((part) => text.includes(part))
const written = (dir) => fs.readdirSync(dir).filter((name) => name !== 'turn.json').map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).join('')

const PATH_EVENTS = ['peer-path', 'peer-open', 'peer-closed', 'peer-error']

const relayOnly = (w, trail = []) => {
  const began = Date.now()
  let secret = generateSecretKey()
  while (getPublicKey(secret) > w.host) secret = generateSecretKey()
  return {
    signalingSeed: Buffer.from(secret).toString('hex'),
    arrange: (session) => {
      blockPath(session, () => w.host, isRelayCandidate)
      for (const type of PATH_EVENTS) session.addEventListener(type, ({ detail }) => trail.push([Date.now() - began, type, detail.path ?? detail.stage ?? '', detail.why ?? detail.message ?? '']))
    }
  }
}

async function turnServer(t, options) {
  const turn = await startTurn({ username: USER, password: PASSWORD, ...options })
  t.after(() => turn.close())
  return turn
}

test('turn-share: a paired terminal share with no direct path signs in to the sharer\'s TURN server, warns loudly and tells nobody the password', posix, async (t) => {
  const turn = await turnServer(t, { hidesPeers: true })
  const { w, dir, sharer, term, shows, keys, join } = await paired(t, {
    args: ['--input', '--danger-shell', '--turn', turn.url, '--pass-env', 'SHARESIES_TURN_PASSWORD', '--shell'],
    environment: { SHARESIES_TURN_USERNAME: USER, SHARESIES_TURN_PASSWORD: PASSWORD }
  })
  await shows(/Ctrl\+\]/)
  sharer.grant(w.guest, 'view')
  const trail = []
  const guest = await join(w.guest, relayOnly(w, trail))
  await until(() => turn.seen.granted > 0, 'a relay for the share', RELAY_MS)
  await until(() => guest.seen.roles.length, 'the guest to get in through the relay', THROUGH_MS).catch((err) => {
    throw new Error(err.message + ' ' + JSON.stringify({ trail, granted: turn.seen.granted, relayedBytes: turn.seen.relayedBytes, share: term.out.slice(-1500) }))
  })
  await shows(/TRAFFIC IS GOING THROUGH A TURN RELAY[\s\S]*Why: /, 20000)
  await keys('echo "GOT[$SHARESIES_TURN_PASSWORD]$((40+2))"\r')
  await shows(/GOT\[\]42/, 10000)
  await until(() => /GOT\[\]42/.test(guest.seen.output), 'the guest to see it')
  await keys('exit\r')
  await until(() => term.exited, 'the host to leave with its shell')
  assert.ok(term.out.includes('your own server ' + turn.url.slice(5) + ' (from --turn)'))
  assert.ok(!leaks(term.out + guest.seen.output + written(dir)), 'the TURN sign in was written somewhere')
})

test('turn-share-forward: a paired port share uses the default settings file and survives a wrong password', posix, async (t) => {
  const turn = await turnServer(t)
  const app = await listen((req, res) => res.end('page'))
  t.after(app.close)
  const { w, dir, sharer, term, shows, keys, join } = await paired(t, {
    world: { cap: 'forward', port: app.port },
    args: ['--forward', String(app.port)],
    prepare: (home) => fs.writeFileSync(path.join(home, 'turn.json'), JSON.stringify({ url: turn.url, username: USER, password: PASSWORD + 'x' }), { mode: 0o600 })
  })
  await shows(/Ctrl\+C stops/)
  sharer.grant(w.guest, 'read')
  await join(w.guest, relayOnly(w))
  await until(() => turn.seen.refused > 0, 'the sign in to be refused', RELAY_MS)
  assert.ok(turn.seen.usernames.includes(USER))
  await keys('\x03')
  await until(() => term.exited, 'the host to stop on Ctrl+C', 20000)
  assert.equal(term.code, 0)
  assert.ok(term.out.includes('your own server ' + turn.url.slice(5)))
  assert.ok(!leaks(term.out + written(dir)))
})
