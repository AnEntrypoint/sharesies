import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import { verifyEvent } from 'nostr-tools'
import { WebSocketServer } from 'ws'
import { EphemeralRelay } from 'wireweave/ephemeral-relay'
import { runServer } from './server.js'
import { aboutShare, announcedOn, asGuest, fromLinks, fromOutside, readInvite, runCheck, shareInLog } from './check.js'
import { parseInvite } from './invite.js'
import { VERSION } from './version.js'

test('check-links: the check says how its own connection to the share ended, by candidate kind only', () => {
  const blocked = { pairs: { tried: 1, direct: 0, none: 1 }, attempts: { started: 1, direct: {}, none: 1, abandoned: 0 }, noPath: { 'here host, there srflx': 1 } }
  const [warned] = fromLinks(blocked)
  assert.equal(warned.level, 'warn')
  assert.match(warned.detail, /here host, there srflx/)
  assert.doesNotMatch(warned.detail, /\d+\.\d+\.\d+\.\d+|::/)
  const [connected] = fromLinks({ pairs: { tried: 1, direct: 1, none: 0 }, attempts: { started: 1, direct: { host: 1 }, none: 0, abandoned: 0 }, noPath: {} })
  assert.equal(connected.level, 'ok')
  assert.match(connected.detail, /host 1/)
  const [gave] = fromLinks({ pairs: { tried: 1, direct: 0, none: 0 }, attempts: { started: 1, direct: {}, none: 0, abandoned: 1 }, noPath: {} })
  assert.equal(gave.level, 'warn')
  assert.match(gave.detail, /given up early/)
  assert.deepEqual(fromLinks(null), [])
  assert.deepEqual(fromLinks({ pairs: { tried: 0, direct: 0, none: 0 }, attempts: { started: 0, direct: {}, none: 0, abandoned: 0 }, noPath: {} }), [])
})

const posix = { skip: process.platform === 'win32', timeout: 90000 }
const fine = async () => ({ level: 'ok', title: 'direct WebRTC', detail: 'outgoing UDP works' })
const noTurn = async () => [{ level: 'warn', title: 'TURN', detail: 'no TURN server is configured' }]
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-check-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'audit.log')
}

async function share(t, options) {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const auditLog = scratch(t)
  const host = await runServer({ command: 'sh', localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], auditLog, ...options })
  t.after(() => host.stop())
  const said = []
  const check = (invite, more = {}) => runCheck(invite, { auditLog, bootstrap: testnet.bootstrap, iceServers: [], direct: fine, turnCheck: noTurn, print: (line) => said.push(line), ...more })
  return { host, auditLog, said, check }
}

const line = (outcome, title) => outcome.results.find((entry) => entry.title === title)
const records = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((one) => JSON.parse(one))
const secretFree = (said, invite) => {
  const { seed } = parseInvite(invite)
  assert.ok(!said.join('\n').includes(seed), 'the check printed the secret of the invite')
}

test('check-watch: on a share for watching, the check gets in as a guest and says what a guest gets, without printing the invite or the screen', posix, async (t) => {
  const { host, auditLog, said, check } = await share(t, {})
  host.session.write('echo SEEN_$((20+3))\n')
  await pause(300)
  const [{ invite }] = host.invites
  const outcome = await check(invite, { direct: async () => ({ level: 'ok', title: 'direct WebRTC', detail: 'an error that quotes ' + parseInvite(invite).seed }) })
  assert.equal(outcome.failed, 0, said.join('\n'))
  assert.equal(line(outcome, 'your network').detail, 'an error that quotes (hidden)')
  assert.match(line(outcome, 'a guest').detail, /got in from this computer.*can only watch/)
  assert.equal(line(outcome, 'their screen').level, 'ok')
  assert.match(line(outcome, 'your share').detail, /^sh, started /)
  assert.match(line(outcome, 'end').detail, /sharing stops by itself at .*, in 3 h 59 min|in 4 h 0 min/)
  assert.equal(line(outcome, 'invites').detail, 'view (watch only)')
  assert.deepEqual([line(outcome, 'sandbox').level, line(outcome, 'confirmation').detail], ['ok', 'nothing to confirm: no invite lets anyone type'])
  assert.equal(line(outcome, 'HyperDHT').level, 'ok')
  assert.match(line(outcome, 'from outside').detail, /cannot show that someone elsewhere gets in/)
  assert.ok(said.some((one) => one.startsWith('this check now joins your share as a guest')))
  secretFree(said, invite)
  assert.doesNotMatch(said.join('\n'), /SEEN_23/)
  assert.ok(records(auditLog).some((record) => record.event === 'join' && record.invite === 'view'))
})

test('check-typing: with an invite that can type and no sandbox, the check says so, types nothing and leaves the size of the terminal alone', posix, async (t) => {
  const { host, auditLog, said, check } = await share(t, { input: true, dangerShell: true })
  const before = [host.session.width, host.session.height]
  const invite = host.invites.find((one) => one.name === 'input').invite
  const resized = []
  const ask = host.session.requestResize.bind(host.session)
  host.session.requestResize = (client, width, height) => { resized.push([width, height]); return ask(client, width, height) }
  const outcome = await check(invite)
  assert.equal(outcome.failed, 0, said.join('\n'))
  assert.match(line(outcome, 'a guest').detail, /CAN TYPE.*this check typed nothing/)
  assert.equal(line(outcome, 'sandbox').level, 'warn')
  assert.match(line(outcome, 'sandbox').detail, /^NONE\. Whoever holds input acts as you/)
  assert.match(line(outcome, 'confirmation').detail, /you are NOT asked/)
  await pause(500)
  assert.deepEqual([resized, [host.session.width, host.session.height]], [[], before])
  const left = records(auditLog).find((record) => record.event === 'leave' && record.invite === 'input')
  assert.deepEqual([left.inputs, left.inputBytes], [0, 0])
  secretFree(said, invite)
})

test('check-gone: a cancelled invite, a share that has stopped and text that is no invite each fail with what to do', posix, async (t) => {
  const { host, said, check } = await share(t, {})
  const [{ invite }] = host.invites
  host.revoke('view')
  const cancelled = await check(invite, { timeoutMs: 8000 })
  assert.equal(line(cancelled, 'a guest').level, 'fail', said.join('\n'))
  assert.match(line(cancelled, 'a guest').detail, /could not get in: .*ask for a fresh invite|turned away/)
  assert.equal(line(cancelled, 'end').level, 'ok')
  await host.stop()
  const stopped = await check(invite, { timeoutMs: 8000 })
  assert.equal(line(stopped, 'a guest').level, 'fail')
  assert.match(line(stopped, 'end').detail, /the log says this share stopped at .*start again/)
  assert.ok(cancelled.failed && stopped.failed)
  secretFree(said, invite)
  const nonsense = []
  const outcome = await runCheck('not-an-invite-' + 'ab'.repeat(20), { print: (one) => nonsense.push(one) })
  assert.equal(outcome.failed, 1)
  assert.match(nonsense[0], /^fail invite: this is not a sharesies invite or link\. Copy the whole line/)
  assert.doesNotMatch(nonsense.join('\n'), /abababab/)
})

test('check-link: for a browser link the check finds the share on the relays, gets in as a browser guest would, and says when the share is no longer announced', posix, async (t) => {
  const relay = new EphemeralRelay({ WebSocketServer, verifyEvent })
  t.after(() => relay.close())
  while (!relay.port) await pause(25)
  const relays = [relay.url]
  const { host, said, check } = await share(t, { web: true, relays })
  host.session.write('echo hello\n')
  const link = host.invites[0].webUrl
  const outcome = await check(link, { relays })
  assert.equal(outcome.failed, 0, said.join('\n'))
  assert.equal(line(outcome, 'invite').detail, 'a browser link')
  assert.equal(line(outcome, 'relays').detail, '1 of 1 answer')
  assert.deepEqual([line(outcome, 'the link').level, /on 1 of 1 relays/.test(line(outcome, 'the link').detail)], ['ok', true])
  assert.match(line(outcome, 'a guest').detail, /can only watch/)
  assert.equal(line(outcome, 'TURN').level, 'warn')
  assert.equal(await announcedOn(relays, parseInvite(link.split('#')[1]).hostKey, { now: () => Date.now() + 600000, timeoutMs: 2000 }), 0)
  assert.equal(await announcedOn(relays, 'ab'.repeat(32), { timeoutMs: 2000 }), 0)
  secretFree(said, link.split('#')[1])
  const bare = await check(link.split('#')[1], { relays })
  assert.equal(line(bare, 'invite').detail, 'a browser link', 'a pasted link without its address is still known from the log')
})

test('check-log: what the check says of a share comes from its own record, and it says when there is none, when time ran out and what its sandbox does today', (t) => {
  const file = scratch(t)
  const key = 'cd'.repeat(32)
  const record = { at: '2026-01-01T00:00:00.000Z', event: 'session-start', version: '2.0.0', sandbox: 'bubblewrap', app: 'bash', host: key, webHost: null, invites: [{ name: 'input', role: 'input' }], expiresAt: '2026-01-01T04:00:00.000Z' }
  fs.writeFileSync(file, JSON.stringify(record) + '\nnot json ' + key + '\n' + JSON.stringify({ event: 'join', host: key }) + '\n')
  const found = shareInLog(file, key)
  const leaky = () => [{ level: 'warn', title: 'sandbox bubblewrap', detail: 'starts but DOES NOT ISOLATE: it shares your network' }]
  const said = aboutShare(found, file, { now: Date.parse('2026-01-01T05:00:00.000Z'), sandboxes: leaky })
  const by = (title) => said.find((entry) => entry.title === title)
  assert.match(by('your share').detail, new RegExp('by sharesies 2\\.0\\.0 \\(this check is ' + VERSION.replaceAll('.', '\\.') + '\\)'))
  assert.deepEqual([by('end').level, by('sandbox').level], ['fail', 'warn'])
  assert.match(by('sandbox').detail, /inside bubblewrap.*DOES NOT ISOLATE/)
  for (const [none, why] of [[shareInLog(file, 'ef'.repeat(32)), /holds no share with this invite/], [shareInLog(file + '.gone', key), /could not be read \(ENOENT\)/]]) {
    const [only, ...rest] = aboutShare(none, file)
    assert.deepEqual([only.level, rest.length], ['warn', 0])
    assert.match(only.detail, why)
    assert.match(only.detail, /--audit-log or SHARESIES_HOME/)
  }
})

test('check-words: what a refused guest and a hard network are told fits the kind of invite', () => {
  const [turned] = asGuest({ notice: 'session full: try again' })
  assert.deepEqual([turned.level, turned.detail], ['fail', 'was turned away: session full: try again'])
  assert.match(asGuest({ role: null })[0].detail, /got no answer from your share: see that it still runs/)
  assert.equal(asGuest({ role: 'view', bytes: 0, ms: 1000 })[1].level, 'warn')
  const blocked = { level: 'warn' }
  assert.match(fromOutside(blocked, false).detail, /no middle server to fall back on/)
  assert.match(fromOutside(blocked, true).detail, /only as a late fallback, a TURN server of yours/)
  assert.equal(fromOutside({ level: 'ok' }, true).level, 'ok')
  const key = 'ab'.repeat(32)
  assert.deepEqual([readInvite('https://example.test/page/#' + key + '.' + key).link, readInvite(key + '.' + key).link, readInvite('https://example.test/')], [true, false, null])
})

test('check-command: the command checks an invite, answers with a failing status when a guest could not get in, and a wrong use names the right one', posix, (t) => {
  const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
  const home = path.dirname(scratch(t))
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 20000, env: { ...process.env, SHARESIES_HOME: home } })
  const nonsense = run('check', 'hello')
  assert.equal(nonsense.status, 1, nonsense.stdout + nonsense.stderr)
  assert.match(nonsense.stdout, /this is not a sharesies invite/)
  const bare = run('check')
  assert.equal(bare.status, 1)
  assert.match(bare.stderr, /check takes one invite or link.*--app check/)
})
