import { test } from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import { checkDht, checkDirect, checkNode, checkPairing, checkRelays, checkSandboxes, checkTerminal, checkTurn, checkWireweave, FAIL, OK, WARN } from './doctor.js'
import { startRelays } from './zellous/fixtures.mjs'

const posix = { skip: process.platform === 'win32', timeout: 60000 }
const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))

function folder(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function inside(t, body) {
  const tools = folder(t, 'sharesies-tools-')
  const home = folder(t, 'sharesies-home-')
  const script = 'while [ "$1" != "--" ]; do shift; done; shift; PATH=/usr/bin:/bin\n[ "$1" = true ] && exit 0\nshift 4\n' + body
  fs.writeFileSync(path.join(tools, 'bwrap'), '#!/bin/sh\n' + script + '\n', { mode: 0o755 })
  const found = checkSandboxes({ env: { PATH: tools }, userHome: home, namespace: (name) => 'mine-' + name })
  assert.deepEqual(fs.readdirSync(home), [])
  return { bwrap: found[0], verdict: found.at(-1) }
}

const APART = 'echo net=other; echo pid=other; echo done'

test('doctor-sandbox-holds: a sandbox that hides home, network and processes is reported as containing', posix, (t) => {
  const { bwrap, verdict } = inside(t, 'echo; ' + APART)
  assert.equal(bwrap.level, OK)
  assert.equal(verdict.level, OK)
})

for (const [id, body, said] of [
  ['read', 'cat "$1"; echo; ' + APART, /DOES NOT ISOLATE: it reads files in your home directory$/],
  ['write', ': > "$2"; ' + APART, /DOES NOT ISOLATE: it writes to your home directory$/],
  ['network', 'echo net=mine-net; echo pid=other; echo done', /DOES NOT ISOLATE: it shares your network$/],
  ['processes', 'echo net=other; echo pid=mine-pid; echo done', /DOES NOT ISOLATE: it sees your processes$/],
  ['silent', 'echo net=other; echo pid=other; exit 0', /gave no answer/],
  ['partial', 'echo done', /gave no answer/]
]) {
  test('doctor-sandbox-' + id + ': a sandbox that starts but fails the trial is never reported as containing', posix, (t) => {
    const { bwrap, verdict } = inside(t, body)
    assert.equal(bwrap.level, WARN)
    assert.match(bwrap.detail, said)
    assert.equal(verdict.level, WARN)
    assert.match(verdict.detail, /acts as you/)
  })
}

test('doctor-sandbox-real: a program run without any isolation is caught reading and writing home', posix, (t) => {
  const tools = folder(t, 'sharesies-tools-')
  const home = folder(t, 'sharesies-home-')
  fs.writeFileSync(path.join(tools, 'bwrap'), '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done; shift; PATH=/usr/bin:/bin; exec "$@"\n', { mode: 0o755 })
  const [bwrap] = checkSandboxes({ env: { PATH: tools }, userHome: home })
  assert.match(bwrap.detail, /reads files in your home directory, it writes to your home directory/)
  if (process.platform === 'linux') assert.match(bwrap.detail, /shares your network, it sees your processes/)
  assert.deepEqual(fs.readdirSync(home), [])
})

test('doctor-basics: an old Node and a terminal library that does not load fail', async () => {
  assert.equal(checkNode('16.20.0').level, FAIL)
  assert.equal(checkNode('20.1.0').level, OK)
  assert.equal(checkWireweave().level, OK)
  assert.equal(checkWireweave(() => 'other').level, FAIL)
  assert.equal((await checkTerminal()).level, OK)
  assert.equal((await checkTerminal(async () => { throw new Error('no addon') })).level, FAIL)
})

test('doctor-relays: a relay that does not answer is named and the others still count', { timeout: 30000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const some = await checkRelays([...net.urls, 'ws://127.0.0.1:1'], { timeoutMs: 1500 })
  assert.deepEqual(some.reachable, net.urls)
  assert.deepEqual(some.results.map((r) => r.level), [OK, OK, OK, WARN, OK])
  assert.match(some.results[3].title, /127\.0\.0\.1:1$/)
  const none = await checkRelays(['ws://127.0.0.1:1', 'wss://relay.invalid', 'ws://relay.example'], { timeoutMs: 1500 })
  assert.deepEqual(none.reachable, [])
  assert.equal(none.results.at(-1).level, WARN)
  assert.match(none.results[0].detail, /^no answer: the connection was refused$/)
  assert.match(none.results[1].detail, /^no answer: its name cannot be looked up/)
  assert.match(none.results[2].detail, /^no answer: sharesies uses wss addresses only$/)
  assert.match(none.results.at(-1).detail, /Check that this network lets you reach wss addresses/)
})

test('doctor-pairing: a pairing completes over working relays', { timeout: 40000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  assert.deepEqual(await checkPairing(net.urls, { timeoutMs: 15000, retryMs: 300 }), { level: OK, title: 'pairing', detail: 'a test pairing with a stand-in for Zellous completed over your relays' })
  assert.match((await checkPairing(net.urls.slice(0, 2))).detail, /^not tried/)
})

test('doctor-pairing-broken: relays that keep nothing are reported, within the time given', { timeout: 40000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  for (const relay of net.relays) relay._handleEvent = () => {}
  const found = await checkPairing(net.urls, { timeoutMs: 4000, retryMs: 300 })
  assert.equal(found.level, WARN)
  assert.match(found.detail, /did not complete/)
})

test('doctor-relay-refuses: a relay that refuses what it is sent is named with its own reason', { timeout: 40000 }, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  net.relays[0]._handleEvent = (socket, event) => socket.send(JSON.stringify(['OK', event.id, false, 'rate-limited: too many events \u001b]0;x\u0007']))
  const found = await checkPairing(net.urls, { timeoutMs: 15000, retryMs: 300 })
  assert.equal(found.level, WARN)
  assert.match(found.detail, /not every relay played its part\. 127\.0\.0\.1:\d+: it refused to keep a message: rate-limited: too many events/)
  assert.doesNotMatch(found.detail, /[\u0000-\u001f]/)
})

test('doctor-sandbox-why: a system that lets no sandbox start is told which door is shut', posix, (t) => {
  const tools = folder(t, 'sharesies-tools-')
  const home = folder(t, 'sharesies-home-')
  fs.writeFileSync(path.join(tools, 'bwrap'), '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n', { mode: 0o755 })
  fs.writeFileSync(path.join(tools, 'docker'), '#!/bin/sh\necho "failed to connect to the docker API at unix:///var/run/docker.sock" >&2\nexit 1\n', { mode: 0o755 })
  const [bwrap, docker] = checkSandboxes({ env: { PATH: tools + ':/usr/bin:/bin' }, userHome: home })
  assert.match(bwrap.detail, /^not usable: bubblewrap: this system does not let it make namespaces, which Ubuntu does through AppArmor/)
  assert.match(docker.detail, /^not usable: docker: the Docker service is not running; start it/)
  assert.doesNotMatch(bwrap.detail + docker.detail, /doctor/)
})

async function stun(t, port) {
  const socket = dgram.createSocket('udp4')
  t.after(() => socket.close())
  socket.on('message', (request, from) => {
    const reply = Buffer.alloc(32)
    reply.writeUInt16BE(0x0101, 0)
    reply.writeUInt16BE(12, 2)
    request.copy(reply, 4, 4, 20)
    reply.writeUInt16BE(0x0020, 20)
    reply.writeUInt16BE(8, 22)
    reply.writeUInt16BE(1, 24)
    reply.writeUInt16BE(port ^ 0x2112, 26)
    reply.writeUInt32BE((0x01020304 ^ 0x2112a442) >>> 0, 28)
    socket.send(reply, from.port, from.address)
  })
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve))
  return { urls: 'stun:127.0.0.1:' + socket.address().port }
}

test('doctor-direct: a router that changes ports, and blocked UDP, are told apart from a working one', { timeout: 30000 }, async (t) => {
  const kept = await checkDirect({ servers: [await stun(t, 4000), await stun(t, 4000)] })
  assert.equal(kept.level, OK)
  assert.match(kept.detail, /keeps one port/)
  const changed = await checkDirect({ servers: [await stun(t, 4000), await stun(t, 4001)] })
  assert.equal(changed.level, WARN)
  assert.match(changed.detail, /symmetric NAT/)
  const blocked = await checkDirect({ servers: [{ urls: 'stun:127.0.0.1:9' }], timeoutMs: 700 })
  assert.equal(blocked.level, WARN)
  assert.match(blocked.detail, /UDP looks blocked\. A TURN server does not help here, since this program reaches it over UDP only/)
  assert.match(changed.detail, /--turn or ~\/\.sharesies\/turn\.json/)
})

test('doctor-turn: only a granted relay counts, and no relay is a warning', async () => {
  const servers = [{ urls: 'turn:relay.example:80', username: 'a', credential: 'b' }]
  const asked = []
  const granted = await checkTurn({ servers, verify: async () => {}, gather: async (urls) => { asked.push(...urls); return true } })
  assert.deepEqual(granted.map((r) => r.level), [OK, OK])
  assert.deepEqual(asked, ['turn:a:b@relay.example:80'])
  const refused = await checkTurn({ servers, verify: async () => {}, gather: async () => false })
  assert.equal(refused[1].level, WARN)
  assert.equal((await checkTurn({ servers: [], verify: async () => {} }))[1].level, WARN)
  assert.match((await checkTurn({ servers, verify: async () => { throw new Error('mismatch') } }))[0].detail, /will not work: mismatch/)
})

test('doctor-dht: HyperDHT is reported joined on a network that answers and failed on one that does not', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  assert.equal((await checkDht({ bootstrap: testnet.bootstrap })).level, OK)
  assert.equal((await checkDht({ bootstrap: [{ host: '127.0.0.1', port: 9 }], timeoutMs: 5000 })).level, FAIL)
})

test('doctor-cli: the command prints its checks and refuses a flag used elsewhere', posix, (t) => {
  const home = folder(t, 'sharesies-home-')
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 40000, env: { ...process.env, HOME: home } })
  const doctor = run('doctor', '--offline')
  assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr)
  assert.match(doctor.stdout, /^ok   Node\.js: /m)
  assert.match(doctor.stdout, /containment: /)
  assert.match(doctor.stdout, /network checks skipped/)
  assert.deepEqual(fs.readdirSync(home).filter((name) => name.startsWith('.sharesies-doctor')), [])
  assert.match(run('--offline', 'htop').stderr, /belong to/)
})
