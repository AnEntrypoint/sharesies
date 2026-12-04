import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { botWorld } from './bot/fixtures.mjs'
import { requireTerminal } from './bot/prompts.js'
import { parseListen, runBot } from './bot/run.js'
import { storeWorld } from './store/fixtures.mjs'
import { runStore } from './store/run.js'
import { saveStore } from './store/settings.js'
import { RETRY, STOP } from './exit-status.js'
import { programRoot, serviceCommand, serviceUnit } from './service.js'
import { missingConfinement, requireConfinement } from './confined.js'

const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
const slow = { timeout: 60000 }
const stops = (error) => error.exitStatus === STOP
const retries = (error) => error.exitStatus === RETRY

const plan = (over = {}) => ({
  kind: 'bot',
  node: '/usr/bin/node',
  script: '/home/ann/apps/sharesies/node_modules/sharesies/sharesies.mjs',
  home: '/home/ann',
  state: '/home/ann/.sharesies',
  writable: ['/home/ann/.sharesies'],
  args: ['bot', '--bot-file', '/home/ann/.sharesies/bot.json'],
  ...over
})
const lines = (unit, key) => unit.split('\n').filter((line) => line.startsWith(key + '=')).map((line) => line.slice(key.length + 1))

test('service-home: the service sees an empty home with only its own folders bound into it', () => {
  const unit = serviceUnit(plan())
  assert.deepEqual(lines(unit, 'ProtectHome'), ['tmpfs'])
  assert.deepEqual(lines(unit, 'BindPaths'), ['/home/ann/.sharesies'])
  assert.deepEqual(lines(unit, 'BindReadOnlyPaths'), ['/home/ann/apps/sharesies/node_modules /usr/bin/node'])
  assert.deepEqual(lines(serviceUnit(plan({ writable: ['/home/ann/.sharesies/store-files', '/srv/files'] })), 'BindPaths'), ['/home/ann/.sharesies /srv/files'])
  for (const wide of [{ writable: ['/home/ann'] }, { writable: ['/home'] }, { state: '/', writable: [] }, { script: '/home/ann/node_modules/x/sharesies.mjs', home: '/home/ann/node_modules' }, { script: '/home/ann/sharesies.mjs' }]) {
    assert.throws(() => serviceUnit(plan(wide)), /whole home directory/, JSON.stringify(wide))
  }
  assert.throws(() => serviceUnit(plan({ writable: ['/home/ann/apps'] })), /rewrite its own program/)
  assert.equal(programRoot('/home/ann/src/sharesies/sharesies.mjs'), '/home/ann/src/sharesies')
})

test('service-sandbox: the unit takes away what the program does not need', () => {
  const unit = serviceUnit(plan())
  for (const line of ['PrivateUsers=yes', 'Environment=SHARESIES_CONFINED=1', 'NoNewPrivileges=yes', 'ProtectSystem=strict', 'PrivateTmp=yes', 'PrivateDevices=yes', 'ProtectKernelTunables=yes', 'ProtectKernelModules=yes', 'ProtectKernelLogs=yes', 'ProtectControlGroups=yes', 'RestrictNamespaces=yes', 'RestrictRealtime=yes', 'RestrictSUIDSGID=yes', 'LockPersonality=yes', 'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK', 'SystemCallFilter=@system-service', 'CapabilityBoundingSet=', 'AmbientCapabilities=', 'UMask=0077', 'MemoryMax=512M', 'TasksMax=256']) {
    assert.ok(unit.split('\n').includes(line), line)
  }
  assert.ok(!unit.includes('MemoryDenyWriteExecute'))
})

test('service-path: a path that could write its own directives is refused', () => {
  for (const bad of ['/home/ann/my files', '/home/ann/a\nExecStartPre=/bin/sh', '/home/ann/%h', '/home/ann/$X', '/home/ann/a"b', "/home/ann/a'b", '/home/ann/a:b', '/home/ann/a\\b', '/home/ann/a;b']) {
    for (const over of [{ writable: [bad] }, { state: bad }, { readable: [bad] }, { args: ['bot', '--bot-file', bad] }, { node: bad }]) {
      assert.throws(() => serviceUnit(plan(over)), /cannot carry/, JSON.stringify(over))
    }
  }
})

test('service-npx: a copy in the npx cache is not made into a service', () => {
  assert.throws(() => serviceUnit(plan({ script: '/home/ann/.npm/_npx/0a1b/node_modules/sharesies/sharesies.mjs' })), /npx cache/)
})

test('service-restart: a program that cannot be helped by restarting is left stopped, any other failure is retried slowly', () => {
  const unit = serviceUnit(plan())
  assert.deepEqual(lines(unit, 'Restart'), ['on-failure'])
  assert.deepEqual(lines(unit, 'RestartPreventExitStatus'), [STOP + ' 218 226'])
  assert.deepEqual(lines(unit, 'RestartSec'), ['60'])
  assert.deepEqual(lines(unit, 'RestartMaxDelaySec'), ['900'])
  assert.deepEqual(lines(unit, 'StartLimitIntervalSec'), ['0'])
})

test('service-verify: systemd reads the unit without complaint', { skip: spawnSync('systemd-analyze', ['--version']).status !== 0 }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-unit-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'sharesies-bot.service')
  fs.writeFileSync(file, serviceUnit(plan({ node: process.execPath, script: entry, home: '/home/nobody', state: dir, writable: [], args: ['bot'] })))
  const read = spawnSync('systemd-analyze', ['verify', '--man=no', file], { encoding: 'utf8', timeout: 30000 })
  assert.equal(read.status, 0, read.stderr)
  assert.doesNotMatch(read.stderr, /sharesies-bot\.service:\d/)
})

function installed(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-service-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const home = path.join(dir, 'home')
  const state = path.join(home, '.sharesies')
  const script = path.join(home, 'apps', 'node_modules', 'sharesies', 'sharesies.mjs')
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  fs.mkdirSync(path.dirname(script), { recursive: true })
  fs.writeFileSync(script, '')
  const out = []
  const make = (kind, args = {}, over = {}) => {
    out.length = 0
    serviceCommand(kind, args, { env: { SHARESIES_HOME: state }, platform: 'linux', home, roots: [dir], script, write: (text) => out.push(text), tell: () => {}, ...over })
    return out.join('')
  }
  return { dir, home, state, script, make }
}

const secret = (letter) => letter.repeat(64)

test('service-secret: a unit holds paths and nothing that was in the files', (t) => {
  const at = installed(t)
  fs.writeFileSync(path.join(at.state, 'bot.json'), JSON.stringify({ v: 1, key: secret('a'), admin: secret('b'), hooks: { main: { channel: 'general', token: secret('c'), hmac: secret('d') } } }), { mode: 0o600 })
  const files = path.join(at.state, 'store-files')
  fs.mkdirSync(files)
  saveStore(path.join(at.state, 'store.json'), { v: 1, key: secret('e'), dir: files })
  const turn = path.join(at.state, 'turn.json')
  fs.writeFileSync(turn, JSON.stringify({ url: 'turn:turn.example.org:3478', username: 'turnuser', password: 'turnpass' }), { mode: 0o600 })
  for (const unit of [at.make('bot'), at.make('store', { turnConfig: turn })]) {
    assert.match(unit, /ExecStart=/)
    for (const never of ['a', 'c', 'd', 'e'].map(secret).concat('turnuser', 'turnpass', 'turn.example.org')) assert.ok(!unit.includes(never), never.slice(0, 8))
  }
  for (const [args, why] of [[{ pair: 'zpair1abc' }, /--pair/], [{ hooks: ['other'] }, /--hook/], [{ turn: 'turn:turn.example.org' }, /--turn/], [{ listen: '0.0.0.0:1' }, /--listen/]]) {
    assert.throws(() => at.make('bot', args), why)
  }
})

test('service-token: a bot that would have to show a new token has no service, and without a terminal it stops for good', (t) => {
  const at = installed(t)
  assert.throws(() => at.make('bot'), (error) => stops(error) && /pair and run it once at a terminal/.test(error.message))
  fs.writeFileSync(path.join(at.state, 'bot.json'), JSON.stringify({ v: 1, key: secret('a'), hooks: {} }), { mode: 0o600 })
  assert.throws(() => at.make('bot'), /pair and run it once at a terminal/)
  assert.throws(() => requireTerminal(new PassThrough()), stops)
  const ran = spawnSync(process.execPath, [entry, 'bot'], { encoding: 'utf8', timeout: 30000, env: { ...process.env, SHARESIES_HOME: at.state } })
  assert.equal(ran.status, STOP, ran.stderr)
  assert.match(ran.stderr, /terminal/)
})

test('service-exit-files: what no restart can repair ends with the stop status', slow, async (t) => {
  const at = installed(t)
  await assert.rejects(runBot({ botFile: path.join(at.state, 'none.json') }), stops)
  await assert.rejects(runStore({ storeFile: path.join(at.state, 'none.json') }), stops)
  fs.writeFileSync(path.join(at.state, 'bad.json'), 'nonsense', { mode: 0o600 })
  await assert.rejects(runBot({ botFile: path.join(at.state, 'bad.json') }), stops)
  fs.writeFileSync(path.join(at.state, 'open.json'), '{}', { mode: 0o644 })
  fs.chmodSync(path.join(at.state, 'open.json'), 0o644)
  await assert.rejects(runStore({ storeFile: path.join(at.state, 'open.json') }), stops)
  assert.throws(() => parseListen('nowhere'), stops)
  assert.throws(() => at.make('bot', {}, { platform: 'darwin' }), stops)
})

test('service-exit-revoked: a bot whose grant was taken away stops for good', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  await bot.stop()
  w.revoke(bot.pubkey)
  await assert.rejects(w.restart({ grantWaitMs: 4000 }), stops)
})

test('service-exit-relays: a bot that cannot read the relays asks to be started again', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  await bot.stop()
  w.net.close()
  await assert.rejects(w.restart({ grantWaitMs: 4000 }), retries)
})

test('service-exit-listen: an address in use may free itself, so the bot asks to be started again', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  await assert.rejects(w.restart({ listen: '127.0.0.1:' + bot.port }), retries)
})

async function stored(t) {
  const w = await storeWorld(t)
  const s = await w.open()
  const file = path.join(w.dir, 'store.json')
  saveStore(file, { v: 1, key: Buffer.from(s.key).toString('hex'), name: 'Shelf', admin: w.admin.pubkey, server: w.server, relays: w.net.urls, dir: path.join(w.dir, 'service-files') })
  return { w, s, options: { storeFile: file, auditLog: path.join(w.dir, 'audit.log'), grantWaitMs: 4000, probeMs: 500, print: () => {} } }
}

test('service-exit-store-revoked: a store whose grant was taken away stops for good', slow, async (t) => {
  const { w, s, options } = await stored(t)
  await w.publish(w.admin, w.grantTemplate(s.store, { revoked: true }, Math.floor(Date.now() / 1000) + 1))
  await assert.rejects(runStore(options), stops)
})

test('service-exit-store-relays: a store that cannot read the relays asks to be started again', slow, async (t) => {
  const { w, options } = await stored(t)
  w.net.close()
  await assert.rejects(runStore(options), retries)
})

const mountinfo = (root, home) => '30 1 8:1 / / ' + root + ',relatime shared:1 - ext4 /dev/sda1 rw\n' + (home ? '90 30 0:50 / /home ro,nosuid - ' + home + ' tmpfs ro\n' : '')
const status = (privileges, bound) => 'Name:\tnode\nCapBnd:\t' + bound + '\nNoNewPrivs:\t' + privileges + '\n'

test('service-confined: a service whose sandbox the system did not apply does not run', () => {
  const good = { status: status('1', '0000000000000000'), mountinfo: mountinfo('ro', 'tmpfs'), home: '/home/ann' }
  assert.deepEqual(missingConfinement(good), [])
  for (const [over, why] of [[{ mountinfo: mountinfo('rw', 'tmpfs') }, /written to/], [{ mountinfo: mountinfo('ro', null) }, /not hidden/], [{ mountinfo: mountinfo('ro', 'ext4') }, /not hidden/], [{ status: status('0', '0000000000000000') }, /new privileges/], [{ status: status('1', '000001ffffffffff') }, /capabilities/], [{ home: '/srv/ann' }, /not hidden/]]) {
    assert.match(missingConfinement({ ...good, ...over }).join(), why)
  }
  const read = (file) => (file.endsWith('status') ? status('0', '000001ffffffffff') : mountinfo('rw', null))
  assert.throws(() => requireConfinement({ env: { SHARESIES_CONFINED: '1' }, home: '/home/ann', read }), stops)
  requireConfinement({ env: {}, read: () => { throw new Error('never read') } })
})

test('service-confined-start: bot and store started as a service without their sandbox stop for good', (t) => {
  const at = installed(t)
  for (const kind of ['bot', 'store']) {
    const ran = spawnSync(process.execPath, [entry, kind], { encoding: 'utf8', timeout: 30000, env: { ...process.env, SHARESIES_HOME: at.state, SHARESIES_CONFINED: '1' } })
    assert.equal(ran.status, STOP, ran.stderr)
    assert.match(ran.stderr, /did not confine/)
  }
})

test('service-home-elsewhere: a home the sandbox cannot hide gets no service file', () => {
  for (const home of ['/srv/ann', '/var/home/ann', '/homes/ann']) {
    assert.throws(() => serviceUnit(plan({ home, state: home + '/.sharesies', writable: [] })), /can hide a home folder/)
  }
})
