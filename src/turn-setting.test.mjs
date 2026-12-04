import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { FAIL, OK, readTurn, WARN } from './doctor.js'
import { installRtcGlobals, makeNativePeerConnectionFactory, nativeIceServers } from './rtc-node.js'
import { scrubbedEnv } from './sandbox.js'
import { startTurn } from './turn-fixture.mjs'
import { hostIceServers, turnServer, turnSetting } from './turn.js'
import { dieAfter } from './deadline.mjs'

dieAfter(300000)

const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
const gatherer = fileURLToPath(new URL('./turn-doctor.mjs', import.meta.url))
const posix = { skip: process.platform === 'win32', timeout: 40000 }
const USER = 'sharer@home'
const PASSWORD = 'Hush:/ %?#@secret'
const leaks = (text) => [USER, PASSWORD, 'Hush', encodeURIComponent(PASSWORD)].some((part) => String(text).includes(part))

const SETTLE_MS = 1000

async function library(t) {
  await installRtcGlobals()
  const ndc = await import('node-datachannel')
  t.after(async () => {
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
    ndc.cleanup()
  })
  return ndc
}

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-turn-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function settings(t, content, mode = 0o600) {
  const dir = folder(t)
  const file = path.join(dir, 'turn.json')
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content), { mode })
  fs.chmodSync(file, mode)
  return { dir, file, env: { SHARESIES_HOME: dir } }
}

const good = { url: 'turn:turn.example.org:3478', username: USER, password: PASSWORD }

function refused(options, said) {
  assert.throws(() => turnSetting(options), (err) => {
    assert.match(err.message, said)
    assert.ok(!leaks(err.message), err.message)
    return true
  })
}

test('turn-sources: the default file, a named file and the flag with the environment', posix, (t) => {
  const { dir, file, env } = settings(t, good)
  assert.deepEqual(turnSetting({ env }), { urls: [good.url], username: USER, password: PASSWORD, source: file })
  assert.equal(turnSetting({ turnConfig: file, env: {} }).source, file)
  assert.equal(turnSetting({ env: { SHARESIES_HOME: path.join(dir, 'none') } }), null)
  const named = { SHARESIES_TURN_USERNAME: USER, SHARESIES_TURN_PASSWORD: PASSWORD }
  assert.deepEqual(turnSetting({ turn: ['turn:a.example', 'turn:[::1]:3479?transport=udp'], env: named }).urls.length, 2)
  refused({ turn: ['turn:a.example'], env }, /takes the user name and password from/)
  refused({ turn: ['turn:a.example'], turnConfig: file, env: named }, /not both/)
  assert.throws(() => turnSetting({ turnConfig: path.join(dir, 'missing.json'), env: {} }), /ENOENT/)
})

test('turn-address: a password in the address, TCP, TLS and nonsense are refused without repeating them', () => {
  const env = { SHARESIES_TURN_USERNAME: USER, SHARESIES_TURN_PASSWORD: PASSWORD }
  const bad = (url, said) => refused({ turn: [url], env }, said)
  bad('turn:' + USER + ':Hush@relay.example:3478', /must not carry a user name or password/)
  bad('turn:relay.example:3478?transport=tcp', /UDP only/)
  bad('turns:relay.example:5349', /UDP only/)
  bad('stun:relay.example:3478', /looks like turn:/)
  bad('turn:relay.example:70000', /looks like turn:/)
  bad('turn:[bad', /looks like turn:/)
  bad('Hush', /looks like turn:/)
})

test('turn-file-private: a settings file other users can read is refused', posix, (t) => {
  const { file } = settings(t, good, 0o644)
  refused({ turnConfig: file, env: {} }, /can be read by other users/)
})

test('turn-file-shape: a broken or misspelt settings file is refused without showing what is in it', posix, (t) => {
  refused({ turnConfig: settings(t, '{"password": "' + PASSWORD + '" oops').file, env: {} }, /is not valid JSON$/)
  refused({ turnConfig: settings(t, { ...good, credential: PASSWORD }).file, env: {} }, /may only hold/)
  refused({ turnConfig: settings(t, { url: good.url, username: USER }).file, env: {} }, /password is missing/)
  refused({ turnConfig: settings(t, { username: USER, password: PASSWORD }).file, env: {} }, /1 to 4 TURN addresses/)
})

test('turn-app: the shared program is not given the TURN password, even when asked to pass it', () => {
  const env = scrubbedEnv({ PATH: '/bin', SHARESIES_TURN_PASSWORD: PASSWORD, SHARESIES_TURN_USERNAME: USER }, { home: '/h', cwd: '/c', pass: ['SHARESIES_TURN_PASSWORD', 'SHARESIES_TURN_USERNAME'] })
  assert.ok(!leaks(JSON.stringify(env)))
})

test('turn-servers: the host keeps the STUN defaults and replaces the public relays with its own', () => {
  const servers = hostIceServers({ urls: [good.url], username: USER, password: PASSWORD })
  const urls = servers.flatMap((s) => [].concat(s.urls))
  assert.deepEqual(urls.filter((u) => u.startsWith('turn')), [good.url])
  assert.ok(urls.some((u) => u.startsWith('stun:')))
  assert.deepEqual(servers.at(-1), { urls: [good.url], username: USER, credential: PASSWORD })
})

function doctorsView(file, ...password) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [gatherer, file, ...password], { timeout: 30000, env: { ...process.env, GATHER_MS: '4000' } }, (err, stdout, stderr) => {
      if (err) return reject(new Error(err.message + stderr))
      resolve({ found: JSON.parse(stdout), said: stdout + stderr })
    })
  })
}

test('turn-granted: doctor reports a relay granted for the right password and none for a wrong one', { timeout: 60000 }, async (t) => {
  const turn = await startTurn({ username: USER, password: PASSWORD })
  t.after(() => turn.close())
  const { file } = settings(t, { ...good, url: turn.url })
  const right = await doctorsView(file)
  assert.deepEqual([right.found.level, right.found.detail], [OK, 'a relay was granted by ' + turn.url.slice(5)])
  assert.equal(turn.seen.granted, 1)
  const wrong = await doctorsView(file, PASSWORD + 'x')
  assert.equal(wrong.found.level, WARN)
  assert.match(wrong.found.detail, /^no relay was granted by your server /)
  assert.ok(turn.seen.refused >= 1)
  assert.equal(turn.seen.granted, 1)
  assert.ok(!leaks(right.said + wrong.said))
})

test('turn-relayed: two peers exchange data through the configured relay', { timeout: 40000 }, async (t) => {
  const turn = await startTurn({ username: USER, password: PASSWORD })
  t.after(() => turn.close())
  const ndc = await library(t)
  const own = turnSetting({ turn: [turn.url], env: { SHARESIES_TURN_USERNAME: USER, SHARESIES_TURN_PASSWORD: PASSWORD } })
  const host = new ndc.PeerConnection('host', { iceServers: nativeIceServers([turnServer(own)]), iceTransportPolicy: 'relay' })
  const guest = new ndc.PeerConnection('guest', { iceServers: [] })
  t.after(() => { host.close(); guest.close() })
  const offered = []
  for (const [from, to] of [[host, guest], [guest, host]]) {
    from.onLocalDescription((sdp, type) => to.setRemoteDescription(sdp, type))
    from.onLocalCandidate((candidate, mid) => {
      if (from !== host) return
      offered.push(candidate)
      to.addRemoteCandidate(candidate, mid)
    })
  }
  let timer
  t.after(() => clearTimeout(timer))
  const heard = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('nothing crossed the relay: ' + JSON.stringify(turn.seen))), 20000)
    guest.onDataChannel((channel) => channel.onMessage(resolve))
  })
  const channel = host.createDataChannel('x')
  channel.onOpen(() => channel.sendMessage('through the relay'))
  assert.equal(await heard, 'through the relay')
  assert.ok(offered.length && offered.every((c) => / typ relay/.test(c)))
  assert.ok(turn.seen.relayedBytes > 0)
})

test('turn-refused-settings: a setting the WebRTC library rejects is not repeated in the error', () => {
  class Rejects { constructor(name, config) { throw new Error('IceServer config error: ' + config.iceServers.join()) } }
  const connect = makeNativePeerConnectionFactory({ PeerConnection: Rejects, PolyfillRTCPeerConnection: Object })
  assert.throws(() => connect({ iceServers: [{ urls: good.url, username: USER, credential: PASSWORD }] }), (err) => /refused the connection settings/.test(err.message) && !leaks(err.message + err.stack + String(err.cause)))
})

test('turn-doctor-setting: a broken setting fails the doctor without showing it', posix, (t) => {
  const broken = readTurn({ turnConfig: settings(t, '{"password": "' + PASSWORD + '"').file, env: {} })
  assert.equal(broken.results[0].level, FAIL)
  assert.ok(!leaks(JSON.stringify(broken)))
})

test('turn-cli: the command shows the server and never the user name or password', posix, (t) => {
  const { dir, file } = settings(t, good)
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 30000, env: { ...process.env, HOME: dir, SHARESIES_HOME: dir } })
  const doctor = run('doctor', '--offline', '--turn-config', file)
  assert.match(doctor.stdout, /^ok   TURN setting: your own server turn\.example\.org:3478 /m)
  assert.ok(!leaks(doctor.stdout + doctor.stderr))
  const typed = 'turn:' + USER + ':Hush@relay.example'
  for (const args of [['--tunr=' + typed, 'htop'], ['doctor', '--offline', '--turn', typed], ['--rtc-proxy', 'socks5://' + USER + ':Hush@', '--web', 'htop']]) {
    const out = run(...args)
    assert.ok(!leaks(out.stdout + out.stderr), out.stdout + out.stderr)
    assert.notEqual(out.status, 0)
  }
  assert.match(run('--turn-config', file, 'htop').stderr, /use them with --web or --pair/)
})
