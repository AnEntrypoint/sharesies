import dgram from 'node:dgram'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { spawnSync } from 'node:child_process'
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import { WebSocket } from 'ws'
import { plainText } from 'wireweave/terminal-filter'
import { RelayPool } from 'wireweave'
import { SANDBOX_KINDS, findSandbox } from './contain.js'
import { ensureNodeDatachannelBinary } from './native.js'
import { sourceDigest, WIREWEAVE } from './wireweave-pin.js'
import { STUN_SERVERS } from './stun.js'
import { KIND, MIN_RELAYS, allowedRelay, contentOf, dTag, sign } from './pairing/events.js'
import { pairHost } from './pairing/pair.js'
import { encodePairCode, pairId } from './pairing/pairing.js'
import { createRelaySet } from './pairing/relays.js'
import { TURN_FILE, turnNames, turnServer, turnSetting } from './turn.js'

const MINIMUM_NODE = 18
const TIMEOUT_MS = 6000
const PAIRING_MS = 30000
const PROBE_MS = 20000
const STUN_COOKIE = 0x2112a442

export const OK = 'ok'
export const WARN = 'warn'
export const FAIL = 'fail'

const result = (level, title, detail) => ({ level, title, detail })
const hostOf = (url) => url.replace(/^wss?:\/\//, '')

function bounded(promise, ms, what) {
  let timer
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(what + ' took longer than ' + ms + ' ms')), ms) })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

export function checkNode(version = process.versions.node) {
  const major = Number(version.split('.')[0])
  return major >= MINIMUM_NODE
    ? result(OK, 'Node.js', version)
    : result(FAIL, 'Node.js', version + ' is too old; sharesies needs ' + MINIMUM_NODE + ' or newer')
}

export async function checkTerminal(load = () => import('tt-native')) {
  try {
    await load()
    return result(OK, 'terminal', 'the terminal library loads')
  } catch (err) {
    return result(FAIL, 'terminal', 'the terminal library does not load here, so nothing can be shared: ' + err.message)
  }
}

export function checkWireweave(digest = sourceDigest) {
  return digest() === WIREWEAVE.digest
    ? result(OK, 'wireweave', 'its files are those of the pinned commit ' + WIREWEAVE.commit.slice(0, 10))
    : result(FAIL, 'wireweave', 'its installed files differ from the pinned commit; install again')
}

const INSIDE = 'cat -- "$1" 2>/dev/null; echo; echo "net=$(readlink /proc/self/ns/net)"; echo "pid=$(readlink /proc/self/ns/pid)"; (: > "$2") 2>/dev/null; echo done'

const namespaceOf = (name) => {
  try {
    return fs.readlinkSync('/proc/self/ns/' + name)
  } catch {
    return null
  }
}

export function probeIsolation(sandbox, { env = process.env, userHome = os.homedir(), namespace = namespaceOf } = {}) {
  const tag = '.sharesies-doctor-' + randomBytes(8).toString('hex')
  const secret = 'secret-' + randomBytes(16).toString('hex')
  const canary = path.join(userHome, tag)
  const target = canary + '-written'
  const jail = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-probe-'))
  try {
    fs.writeFileSync(canary, secret, { mode: 0o600, flag: 'wx' })
    const trial = sandbox.wrap({ command: 'sh', args: ['-c', INSIDE, 'sh', canary, target], home: jail, cwd: jail, env, tty: false })
    const run = spawnSync(trial.command, trial.args, { env, cwd: jail, encoding: 'utf8', timeout: PROBE_MS })
    const lines = (run.stdout || '').split('\n')
    const seen = Object.fromEntries(lines.map((line) => line.split('=')).filter((pair) => pair.length === 2))
    if (run.status !== 0 || !lines.includes('done')) return { tested: false, leaks: [] }
    const leaks = []
    if (run.stdout.includes(secret)) leaks.push('it reads files in your home directory')
    if (fs.existsSync(target)) leaks.push('it writes to your home directory')
    for (const [name, meaning] of [['net', 'it shares your network'], ['pid', 'it sees your processes']]) {
      const mine = namespace(name)
      if (!mine || !seen[name]) return { tested: false, leaks }
      if (seen[name] === mine) leaks.push(meaning)
    }
    return { tested: true, leaks }
  } finally {
    for (const file of [canary, target]) fs.rmSync(file, { force: true })
    fs.rmSync(jail, { recursive: true, force: true })
  }
}

export function checkSandboxes({ env = process.env, userHome = os.homedir(), namespace } = {}) {
  let holds = 0
  const found = SANDBOX_KINDS.map((kind) => {
    let sandbox
    try {
      sandbox = findSandbox(kind, { env, userHome })
    } catch (err) {
      return result(WARN, 'sandbox ' + kind, 'not usable: ' + err.message.replace(/^.*?nothing was shared \((.*)\)[^()]*$/s, '$1'))
    }
    let probe
    try {
      probe = probeIsolation(sandbox, { env, userHome, namespace })
    } catch (err) {
      return result(WARN, 'sandbox ' + kind, 'starts, but the isolation test could not run: ' + err.message)
    }
    if (probe.leaks.length) return result(WARN, 'sandbox ' + kind, 'starts but DOES NOT ISOLATE: ' + probe.leaks.join(', '))
    if (!probe.tested) return result(WARN, 'sandbox ' + kind, 'starts, but the isolation test gave no answer; do not rely on it')
    holds += 1
    return result(OK, 'sandbox ' + kind, 'a test program in it could not read or write your home, and had its own network and process list')
  })
  const verdict = holds
    ? result(OK, 'containment', 'use --sandbox before giving anyone input. This test is not a guarantee against escapes')
    : result(WARN, 'containment', 'nothing here contains a shared program: anyone you give input acts as you on this machine')
  return [...found, verdict]
}

export const defaultRelays = () => new RelayPool({}).urls

const NETWORK_REASONS = {
  ENOTFOUND: 'its name cannot be looked up',
  EAI_AGAIN: 'its name cannot be looked up just now',
  ECONNREFUSED: 'the connection was refused',
  ECONNRESET: 'the connection was cut',
  ETIMEDOUT: 'the connection timed out',
  ENETUNREACH: 'this computer has no route to it'
}

const reasonOf = (err) => {
  if (NETWORK_REASONS[err.code]) return NETWORK_REASONS[err.code]
  if (/CERT|SIGNATURE/.test(err.code ?? '')) return 'its certificate is not trusted here, as behind a filtering proxy'
  return plainText(String(err.message)).slice(0, 100)
}

function complaintOf(raw) {
  let message
  try {
    message = JSON.parse(raw.toString())
  } catch {
    return null
  }
  if (!Array.isArray(message)) return null
  const [type, , third, fourth] = message
  if (type === 'OK' && third === false) return 'it refused to keep a message: ' + plainText(String(fourth)).slice(0, 100)
  if (type === 'CLOSED') return 'it refused a question: ' + plainText(String(third)).slice(0, 100)
  if (type === 'AUTH') return 'it asks to be signed in to, which sharesies does not do'
  return null
}

function listening(heard, Base = WebSocket) {
  return class extends Base {
    constructor(url, ...rest) {
      super(url, ...rest)
      this.on?.('error', (err) => heard(url, reasonOf(err)))
      this.on?.('message', (raw) => {
        const complaint = complaintOf(raw)
        if (complaint) heard(url, complaint)
      })
    }
  }
}

export async function checkRelays(urls = defaultRelays(), { timeoutMs = TIMEOUT_MS, WebSocketImpl } = {}) {
  const why = new Map()
  const Watched = listening((url, reason) => why.set(url, reason), WebSocketImpl)
  const answers = await Promise.all(urls.map(async (url) => {
    if (!allowedRelay(url)) return false
    const set = createRelaySet([url], { WebSocketImpl: Watched })
    try {
      return (await set.probe([{ kinds: [0], authors: [getPublicKey(generateSecretKey())], limit: 1 }], timeoutMs)) === 1
    } catch {
      return false
    } finally {
      set.close()
    }
  }))
  const reachable = urls.filter((_, i) => answers[i])
  const silent = (url) => 'no answer' + (allowedRelay(url) ? ': ' + (why.get(url) ?? 'nothing came back in time') : ': sharesies uses wss addresses only')
  const each = urls.map((url, i) => result(answers[i] ? OK : WARN, 'relay ' + hostOf(url), answers[i] ? 'answers' : silent(url)))
  const needed = Math.min(MIN_RELAYS, urls.length)
  const summary = reachable.length >= needed
    ? result(OK, 'relays', reachable.length + ' of ' + urls.length + ' answer')
    : result(WARN, 'relays', reachable.length + ' of ' + urls.length + ' answer; browser guests and Zellous sharing are unlikely to work. Check that this network lets you reach wss addresses, or name relays that answer with --relay and use them in Zellous')
  return { reachable, results: [...each, summary] }
}

async function pretendZellous({ relays, owner, nonce, signal }) {
  const set = createRelaySet(relays)
  const pair = pairId(nonce)
  try {
    while (!signal.aborted) {
      await set.probe([{ kinds: [KIND], '#d': [dTag.pair(pair)], limit: 5 }], 1000)
      const answer = set.events().find((e) => e.tags.some((t) => t[0] === 'd' && t[1] === dTag.pair(pair)))
      const offer = answer && contentOf(answer)
      if (offer) {
        const { mac, v, sandbox, ...fields } = offer
        const exp = Math.floor(Date.now() / 1000) + 60
        set.publish(sign(owner, {
          tags: [['d', dTag.delegation(fields.session)], ['r', fields.session], ['expiration', String(exp)]],
          content: { v: 1, ...fields, server: getPublicKey(owner) + ':doctor', channel: 'doctor', admins: [], relays, pair, exp, revoked: false }
        }))
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  } finally {
    signal.addEventListener('abort', () => set.close(), { once: true })
    if (signal.aborted) set.close()
  }
}

export async function checkPairing(reachable, { timeoutMs = PAIRING_MS, retryMs = 1000 } = {}) {
  const title = 'pairing'
  if (reachable.length < MIN_RELAYS) return result(WARN, title, 'not tried: Zellous pairing needs ' + MIN_RELAYS + ' relays that answer')
  const owner = generateSecretKey()
  const nonce = randomBytes(16)
  const relays = reachable.slice(0, 8)
  const expiry = Math.floor(Date.now() / 1000) + Math.ceil(timeoutMs / 1000)
  const code = encodePairCode({ nonce, user: getPublicKey(owner), expiry, relays: relays.slice(0, 3) })
  const stop = new AbortController()
  const other = pretendZellous({ relays, owner, nonce, signal: stop.signal }).catch(() => {})
  const refused = new Map()
  const Watched = listening((url, reason) => refused.set(url, reason))
  const complaints = () => [...refused].map(([url, reason]) => '. ' + hostOf(url) + ': ' + reason).join('')
  try {
    const paired = await bounded(pairHost({ code, cap: 'terminal', label: 'doctor', scopes: ['view'], confirm: () => true, retryMs, WebSocketImpl: Watched }), timeoutMs, 'pairing')
    paired.relays.close()
    const done = 'a test pairing with a stand-in for Zellous completed over your relays'
    return refused.size ? result(WARN, title, done + ', but not every relay played its part' + complaints()) : result(OK, title, done)
  } catch (err) {
    return result(WARN, title, 'a test pairing over your relays did not complete: ' + err.message + complaints() + '. Try again later, or name other relays with --relay and use them in Zellous')
  } finally {
    stop.abort()
    await other
  }
}

function stunAddress(message, id) {
  if (message.length < 20 || message.readUInt16BE(0) !== 0x0101 || !message.subarray(8, 20).equals(id)) return null
  for (let at = 20; at + 4 <= message.length;) {
    const length = message.readUInt16BE(at + 2)
    if (message.readUInt16BE(at) === 0x0020 && length === 8 && at + 12 <= message.length) {
      const port = message.readUInt16BE(at + 6) ^ (STUN_COOKIE >>> 16)
      const address = (message.readUInt32BE(at + 8) ^ STUN_COOKIE) >>> 0
      return address + ':' + port
    }
    at += 4 + Math.ceil(length / 4) * 4
  }
  return null
}

const stunTargets = (servers) => servers.flatMap(({ urls }) => [].concat(urls))
  .map((url) => /^stun:([^:?]+):(\d+)$/.exec(url))
  .filter(Boolean)
  .map(([, host, port]) => ({ host, port: Number(port) }))

export async function checkDirect({ servers = STUN_SERVERS, timeoutMs = TIMEOUT_MS } = {}) {
  const title = 'direct WebRTC'
  const socket = dgram.createSocket('udp4')
  const mapped = new Map()
  const retries = []
  try {
    await new Promise((resolve) => socket.bind(0, resolve))
    const targets = stunTargets(servers).slice(0, 3)
    const waiting = new Map()
    let all
    const answered = new Promise((resolve) => { all = resolve })
    socket.on('message', (message) => {
      for (const [id, server] of waiting) {
        const address = stunAddress(message, id)
        if (address) mapped.set(server, address)
      }
      if (mapped.size === targets.length) all()
    })
    socket.on('error', () => {})
    const asked = new Set()
    await Promise.all(targets.map(async ({ host, port }) => {
      try {
        const { address } = await bounded(lookup(host, { family: 4 }), timeoutMs, 'looking up ' + host)
        if (asked.has(address + ':' + port)) return
        asked.add(address + ':' + port)
        const request = Buffer.alloc(20)
        request.writeUInt16BE(0x0001, 0)
        request.writeUInt32BE(STUN_COOKIE, 4)
        randomBytes(12).copy(request, 8)
        waiting.set(request.subarray(8), address + ':' + port)
        const ask = () => { if (!mapped.has(address + ':' + port)) socket.send(request, port, address, () => {}) }
        ask()
        retries.push(setTimeout(ask, 500), setTimeout(ask, 1500))
      } catch {}
    }))
    let timer
    if (waiting.size) await Promise.race([answered, new Promise((resolve) => { timer = setTimeout(resolve, Math.min(timeoutMs, 4000)) })])
    clearTimeout(timer)
  } finally {
    retries.forEach(clearTimeout)
    socket.removeAllListeners('message')
    socket.close()
  }
  if (!mapped.size) return result(WARN, title, 'no STUN server answered: outgoing UDP looks blocked. A TURN server does not help here, since this program reaches it over UDP only: allow outgoing UDP, or share from another network')
  if (new Set(mapped.values()).size > 1) return result(WARN, title, 'your router gives each destination another port (symmetric NAT): direct connections will often fail. Another guest can then pass the connection on; a TURN relay is only the late fallback. Set your own with --turn or ~/.sharesies/' + TURN_FILE + ', see Your own TURN server in the guide')
  if (mapped.size === 1) return result(OK, title, 'outgoing UDP works; only one STUN server answered, so the kind of NAT is unknown')
  return result(OK, title, 'outgoing UDP works and your router keeps one port for every destination, so direct connections are likely. Incoming blocks cannot be tested from here')
}

async function relayCandidate(servers, timeoutMs) {
  const ndc = await import('node-datachannel')
  const pc = new ndc.PeerConnection('sharesies-doctor', { iceServers: servers, iceTransportPolicy: 'relay' })
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      pc.onLocalCandidate((candidate) => {
        if (!/ typ relay/.test(candidate)) return
        clearTimeout(timer)
        resolve(true)
      })
      pc.createDataChannel('doctor')
    })
  } finally {
    pc.close()
  }
}

export function readTurn(options) {
  try {
    const own = turnSetting(options)
    return { own, results: own ? [result(OK, 'TURN setting', 'your own server ' + turnNames(own) + ' (from ' + own.source + ')')] : [] }
  } catch (err) {
    return { own: null, results: [result(FAIL, 'TURN setting', err.message)] }
  }
}

export async function checkTurn({ own = null, servers = own ? [turnServer(own)] : STUN_SERVERS, timeoutMs = 8000, verify = ensureNodeDatachannelBinary, gather = relayCandidate } = {}) {
  try {
    await verify()
  } catch (err) {
    return [result(WARN, 'WebRTC binary', '--web will not work: ' + err.message)]
  }
  const binary = result(OK, 'WebRTC binary', 'present and matches its pinned checksum')
  const turn = servers.filter(({ urls }) => [].concat(urls).some((url) => /^turns?:/.test(url)))
  if (!turn.length) return [binary, result(WARN, 'TURN', 'no TURN server is configured: a guest who cannot connect directly cannot join from a browser. Set your own with --turn or ~/.sharesies/' + TURN_FILE)]
  const names = own ? turnNames(own) : [...new Set(turn.flatMap(({ urls }) => [].concat(urls)).map((url) => url.split(':')[1]))].join(', ')
  const { nativeIceServers } = await import('./rtc-node.js')
  const works = await gather(nativeIceServers(turn), timeoutMs).catch(() => false)
  if (works) return [binary, result(OK, 'TURN', 'a relay was granted by ' + names)]
  const why = own
    ? 'no relay was granted by your server ' + names + ': check its address, user name and password, and that UDP reaches it'
    : 'no relay was granted by ' + names + ': a guest who cannot connect directly cannot join from a browser. Set your own with --turn or ~/.sharesies/' + TURN_FILE
  return [binary, result(WARN, 'TURN', why)]
}

export async function checkDht({ bootstrap, timeoutMs = 15000 } = {}) {
  const DHT = (await import('hyperdht')).default
  const node = new DHT(bootstrap ? { bootstrap } : {})
  try {
    await bounded(node.fullyBootstrapped(), timeoutMs, 'joining HyperDHT')
    if (!node.toArray().length) return result(FAIL, 'HyperDHT', 'no node answered: the join command will not work from this network. Allow outgoing UDP, or share from another network')
    return result(OK, 'HyperDHT', 'joined' + (node.firewalled ? '; you are behind a firewall or NAT, which hole punching usually crosses' : ''))
  } catch (err) {
    return result(FAIL, 'HyperDHT', 'could not join, so the join command will not work from this network: ' + err.message + '. Allow outgoing UDP, or share from another network')
  } finally {
    await bounded(node.destroy(), 3000, 'leaving HyperDHT').catch(() => {})
  }
}

export async function runDoctor({ offline = false, relays, bootstrap, turn, turnConfig, print = (line) => console.log(line) } = {}) {
  const results = []
  const show = (...found) => {
    for (const entry of found) {
      results.push(entry)
      print(entry.level.padEnd(5) + entry.title + ': ' + entry.detail)
    }
  }
  show(checkNode(), await checkTerminal(), checkWireweave())
  show(...checkSandboxes())
  const setting = readTurn({ turn, turnConfig })
  show(...setting.results)
  if (offline) {
    print('network checks skipped (--offline)')
  } else {
    show(await checkDht({ bootstrap }))
    const checked = await checkRelays(relays?.length ? relays : undefined)
    show(...checked.results)
    print('the pairing test publishes two short lived events, signed by throwaway keys, to those relays')
    show(await checkPairing(checked.reachable))
    show(await checkDirect())
    show(...await checkTurn({ own: setting.own }))
  }
  const failed = results.filter((entry) => entry.level === FAIL).length
  const warned = results.filter((entry) => entry.level === WARN).length
  print(failed ? failed + ' check(s) failed' : warned ? 'sharing works; read the ' + warned + ' warning(s)' : 'all checks passed')
  return { results, failed, warned }
}
