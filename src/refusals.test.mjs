import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import DHT from 'hyperdht'
import { connectSession } from './client.js'
import { findSandbox } from './contain.js'
import { encodePairCode, parsePairCode } from './zellous/pairing.js'
import { openDisk } from './store/disk.js'
import { forGuest } from './notices.js'
import { SharedSession } from './session.js'
import { LIMITS } from './limits.js'
import { createWebhook } from './bot/webhook.js'

const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
const posix = { skip: process.platform === 'win32', timeout: 60000 }
const NOWHERE = 'ws://127.0.0.1:9'
const code = () => encodePairCode({ nonce: Buffer.alloc(16, 1), user: '7e'.repeat(32), expiry: Math.floor(Date.now() / 1000) + 200, relays: [NOWHERE] })

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-refusals-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function run(t, args, { env = {}, home = folder(t) } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: home, env: { ...process.env, SHARESIES_HOME: home, ...env } })
    let said = ''
    child.stdout.on('data', (data) => { said += data })
    child.stderr.on('data', (data) => { said += data })
    const timer = setTimeout(() => child.kill('SIGKILL'), 30000)
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, said })
    })
    child.stdin.end()
  })
}

const pairing = (file, name, options) => ['--input-type=module', '-e', 'const { ' + name + " } = await import(" + JSON.stringify(new URL(file, import.meta.url).href) + '); await ' + name + '({ code: process.argv[1], confirm: async () => true, ' + options + ' })', code()]

test('pair-unreachable: when no relay of the pairing code answers, pairing says so and fails instead of ending without a word', posix, async (t) => {
  const runs = await Promise.all([
    run(t, [entry, '--pair', code(), 'cat']),
    run(t, pairing('./bot/pair.js', 'pairBot', "name: 'ana'")),
    run(t, pairing('./store/pair.js', 'pairStore', "name: 'files'"))
  ])
  for (const { status, said } of runs) {
    assert.equal(status, 1, said)
    assert.match(said, /nothing was paired: none of the relays in the pairing code answered \(ws:\/\/127\.0\.0\.1:9\).*doctor --relay ws:\/\/127\.0\.0\.1:9/s)
  }
})

const said = async (t, args, options) => {
  const outcome = await run(t, [entry, ...args], options)
  assert.notEqual(outcome.status, 0, args.join(' ') + ' -> ' + outcome.said)
  assert.doesNotMatch(outcome.said, /--connect [0-9a-f]{64}/, args.join(' ') + ' offered an invite before refusing')
  return outcome.said
}

test('refused-program: a program or folder that cannot be used is refused before anything is shared, saying what to do', posix, async (t) => {
  const dir = folder(t)
  const plain = path.join(dir, 'notes.txt')
  fs.writeFileSync(plain, 'x')
  assert.match(await said(t, ['htopp-is-not-here']), /no program of that name is on your PATH. Check the spelling.*Nothing was shared/)
  assert.match(await said(t, [path.join(dir, 'gone')]), /there is no such file.*Nothing was shared/)
  assert.match(await said(t, [plain]), /is not a program you may run.*chmod \+x.*Nothing was shared/)
  for (const cwd of [path.join(dir, 'gone'), plain]) assert.match(await said(t, ['--cwd', cwd, 'cat']), /--cwd .* is not a folder you can reach.*Nothing was shared/)
  assert.match(await said(t, ['--pair', code(), 'htopp-is-not-here']), /no program of that name/)
})

test('refused-files: a file that cannot be read or written is named, with why and what to do', posix, async (t) => {
  const dir = folder(t)
  const plain = path.join(dir, 'plain')
  fs.writeFileSync(plain, 'not a key')
  const under = path.join(plain, 'inside')
  assert.match(await said(t, ['--audit-log', under, 'true']), /cannot write the audit log .*part of that path is a file.*--audit-log/)
  assert.match(await said(t, ['--identity', under, 'true']), /cannot use the host identity file .*--identity/)
  assert.match(await said(t, ['--identity', dir, 'true']), /cannot use the host identity file .*it is a folder/)
  assert.match(await said(t, ['--identity', plain, 'true']), /is not 64 hex characters.*--identity/)
  assert.match(await said(t, ['--web', '--turn-config', path.join(dir, 'none.json'), 'true']), /cannot read the TURN settings file .*it does not exist.*--turn-config/)
  const bot = path.join(dir, 'bot.json')
  fs.writeFileSync(bot, '{}', { mode: 0o600 })
  assert.match(await said(t, ['bot', '--bot-file', bot]), /is not a bot file: move it aside and pair again/)
  assert.match(await said(t, ['store', 'list', '--store-file', path.join(dir, 'store.json')]), /no store yet at .*store --pair/)
  assert.match(await said(t, ['--bootstrap', 'nowhere', 'cat']), /--bootstrap needs host:port/)
})

test('refused-invite: joining an invite no host answers says what that means and what to run', posix, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const node = new DHT({ bootstrap: testnet.bootstrap })
  t.after(() => node.destroy())
  await assert.rejects(connectSession(node, 'ab'.repeat(32) + '.' + 'cd'.repeat(32), { onStdout() {}, onStderr() {}, onExit() {} }),
    /no host answers to this invite: the share has ended, or the invite is old. Check that the host is still running.*doctor/)
  await assert.rejects(connectSession(node, 'hello', {}), /Copy the whole line after --connect/)
})

test('refused-sandbox: when no sandbox starts, the reason says what is missing and what to do about it', posix, (t) => {
  const tool = (dir, name, line) => fs.writeFileSync(path.join(dir, name), '#!/bin/sh\necho "' + line + '" >&2\nexit 1\n', { mode: 0o755 })
  const refusal = (bwrap, docker) => {
    const dir = folder(t)
    tool(dir, 'bwrap', bwrap)
    tool(dir, 'docker', docker)
    try {
      findSandbox('auto', { env: { PATH: dir + ':/usr/bin:/bin' } })
    } catch (err) {
      return err.message
    }
    throw new Error('a sandbox was found')
  }
  assert.match(refusal('bwrap: setting up uid map: Permission denied', 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock'), /through AppArmor.*do not lift the restriction.*Docker service is not running.*doctor/)
  assert.match(refusal('bwrap: No permissions to create a new namespace', 'permission denied while trying to connect to the Docker daemon socket'), /AppArmor.*your account may not use the Docker service/)
  assert.match(refusal('bwrap: something else', "Unable to find image 'debian:stable-slim' locally"), /bwrap: something else.*docker pull debian:stable-slim/)
})

test('refused-next-step: the refusals of a pairing code and of a store say what to do next', posix, (t) => {
  const late = { nonce: Buffer.alloc(16, 1), user: '7e'.repeat(32), relays: [NOWHERE] }
  assert.throws(() => parsePairCode(encodePairCode({ ...late, expiry: 10 })), /expired; make a new one in Zellous.*clock/)
  assert.throws(() => parsePairCode(encodePairCode({ ...late, expiry: Math.floor(Date.now() / 1000) + 4000 })), /longer than 5 minutes: check the clock/)
  assert.throws(() => parsePairCode(encodePairCode({ ...late, expiry: Math.floor(Date.now() / 1000) + 200, relays: ['ws://relay.example'] })), /uses wss addresses only/)
  const dir = folder(t)
  const store = path.join(dir, 'files')
  openDisk(store)
  fs.writeFileSync(path.join(store, 'index.json'), '{')
  assert.throws(() => openDisk(store).index(), /cannot be read: .*Nothing was changed; restore that file from a copy, and keep the files beside it/)
  assert.equal(fs.readFileSync(path.join(store, 'index.json'), 'utf8'), '{')
})

test('refused-notice: a guest who is turned away or cut off is told what to do, and the audit keeps the short reason', async () => {
  const records = []
  const audit = { includeContent: false, record: (event, fields) => records.push(fields.reason), rejected: (fields) => records.push(fields.reason) }
  const pty = Object.assign(new EventEmitter(), { write() {}, resize() {}, kill() {} })
  const session = new SharedSession({ command: 'sh', ptyFactory: () => pty, audit, limits: { ...LIMITS, maxClients: 1 } })
  await session.start()
  const guest = () => {
    const heard = []
    const sink = { send() {} }
    return { heard, channel: { messages: [sink, sink, sink, sink, sink, sink, { send: (text) => heard.push(text) }], close() {} } }
  }
  const first = guest()
  session.addClient(first)
  const second = guest()
  assert.equal(session.addClient(second), false)
  assert.deepEqual(second.heard, ['session full: try again when someone has left, or ask the host'])
  session.dropInvite(null, 'revoked')
  assert.deepEqual(first.heard, ['revoked: the host withdrew this access; ask the host if that was not meant'])
  assert.ok(records.includes('session full') && records.includes('revoked'), records.join())
  assert.equal(forGuest('host closed'), 'host closed')
  assert.equal(forGuest('constructor'), 'constructor')
})

test('refused-webhook: whoever runs a bot sees why a call with a good token was refused, once for each cause, without the token', async (t) => {
  const token = '5c'.repeat(32)
  const said = []
  let allowed = 'not granted'
  const server = createWebhook({ hooks: () => ({ main: { token: createHash('sha256').update(token).digest('hex'), channel: 'general' } }), permit: () => allowed, post: async () => 'limited', log: (line) => said.push(line) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const call = async (body) => (await fetch('http://127.0.0.1:' + server.address().port + '/hook/' + token, { method: 'POST', body, signal: AbortSignal.timeout(5000) })).status
  assert.equal(await call('{"text":"a"}'), 404)
  assert.equal(await call('{"text":"a"}'), 404)
  allowed = 'unreadable'
  assert.equal(await call('{"text":"a"}'), 503)
  allowed = 'ok'
  assert.equal(await call('{"text":"a"}'), 429)
  assert.deepEqual(said, [
    'webhook main: refused, not granted: grant the bot that channel in Zellous, under Bots',
    'webhook main: refused, unreadable: the relays have not been read lately; check the network of this computer',
    'webhook main: refused, limited: the channel allows no more for now; the sender may try again later'
  ])
  assert.ok(!said.join().includes(token))
})
