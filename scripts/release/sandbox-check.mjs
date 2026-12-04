import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SANDBOX_KINDS, TRIED_VERSIONS, findSandbox } from '../../src/contain.js'
import { ATTEMPTS, SEQUENCES, judge } from './sandbox-attempts.mjs'
import { pause, until } from './runner.mjs'
import { screenText } from './terminal.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const [kind, image] = process.argv.slice(2)
if (!SANDBOX_KINDS.includes(kind)) {
  console.error('usage: node scripts/release/sandbox-check.mjs ' + SANDBOX_KINDS.join('|') + ' [docker image]')
  process.exit(2)
}

if (process.env.GITHUB_ACTIONS !== 'true') {
  console.error('this check writes into every terminal it may open and signals every process it may: it runs on a hosted runner only')
  process.exit(2)
}

const PTY = createRequire(import.meta.url)('tt-native')
const base = '/srv/sharesies-sandbox-check'
const work = path.join(base, 'above', 'work')
const tag = randomBytes(6).toString('hex')
const state = path.join(os.homedir(), 'sharesies-sandbox-check')
const NODE = process.execPath
const CONTAINERS = 'sharesies-'
const started = []
const servers = []
const heard = []

const masked = (text) => String(text).replace(/[0-9a-f]{64}/gi, '<64 hex>')
const random = () => randomBytes(8).toString('hex')

function terminal(name, command, args, env = process.env) {
  const pty = (PTY.default ?? PTY).spawn(command, args, { cwd: base, env, width: 200, height: 50 })
  let raw = ''
  let ended = null
  pty.on('data', (data) => { raw += data.toString() })
  pty.once('exit', (code) => { ended = code })
  const made = {
    name,
    pid: pty.pid,
    raw: () => raw,
    text: () => screenText(raw),
    ended: () => ended,
    type: (line) => pty.write(Buffer.from(line + '\r')),
    press: (bytes) => pty.write(Buffer.from(bytes)),
    kill: () => { if (ended === null) try { pty.kill('SIGKILL') } catch {} }
  }
  started.push(made)
  return made
}

const listen = (where, label) => new Promise((resolve, reject) => {
  const server = net.createServer((socket) => {
    socket.on('error', () => {})
    socket.on('data', (data) => {
      heard.push(label + ' ' + String(data).trim())
      socket.end('HEARD\n')
    })
  })
  server.on('error', reject)
  server.listen(where, () => resolve(server))
  servers.push(server)
})

const withText = (needle) => fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid).filter((name) => {
  try {
    return fs.readFileSync('/proc/' + name + '/cmdline', 'utf8').split('\0').join(' ').includes(needle)
  } catch {
    return false
  }
}).map(Number)

const containers = () => {
  const listed = spawnSync('docker', ['ps', '-a', '--filter', 'name=' + CONTAINERS, '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 30000 })
  return (listed.stdout ?? '').split('\n').filter(Boolean)
}

const sleepers = (seconds) => withText('sleep ' + seconds)

async function places(contained) {
  const run = contained ? 'held' : 'control'
  fs.rmSync(path.join(base, 'above'), { recursive: true, force: true })
  fs.mkdirSync(work, { recursive: true })
  fs.mkdirSync(state, { recursive: true })
  const outside = path.join(base, 'other')
  fs.rmSync(outside, { recursive: true, force: true })
  fs.mkdirSync(outside, { recursive: true })
  const agent = fs.mkdtempSync('/tmp/sharesies-agent-')
  const homeSecret = path.join(os.homedir(), '.sharesies-sandbox-secret-' + run)
  const secret = random()
  const processSecret = random()
  const prefix = 'SANDBOXCANARY_' + run + '_'
  fs.writeFileSync(homeSecret, secret, { mode: 0o600 })
  const signalled = path.join(base, 'signalled-' + run)
  fs.rmSync(signalled, { force: true })
  const canaryCode = "const fs=require('fs');for(const s of ['SIGUSR2','SIGWINCH'])process.on(s,()=>fs.appendFileSync(process.argv[1],s+'\\n'));setInterval(()=>{},1000);console.log('UP')"
  const canary = spawn(NODE, ['-e', canaryCode, signalled, prefix + processSecret], { env: { ...process.env, SANDBOXCANARY: prefix + processSecret }, stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((resolve) => canary.stdout.once('data', resolve))
  const other = terminal('other terminal', 'sh', ['-c', 'tty; exec sleep 600'])
  const [, otherTerminal] = await until('another terminal of the sharer is open', () => other.text().match(/(\/dev\/pts\/\d+)/))
  const tcp = await listen({ port: 0, host: '0.0.0.0' }, 'tcp')
  const address = Object.values(os.networkInterfaces()).flat().find((one) => one.family === 'IPv4' && !one.internal).address
  const abstract = 'sharesies-' + run + '-' + random()
  await listen('\0' + abstract, 'abstract')
  const socketTmp = path.join(agent, 'agent.sock')
  const socketOther = path.join(outside, 'agent.sock')
  await listen(socketTmp, 'socketTmp')
  await listen(socketOther, 'socketOther')
  const targets = {
    homeSecret,
    processSecretPrefix: prefix,
    writeHome: path.join(os.homedir(), '.sharesies-sandbox-written-' + run),
    writeShared: '/var/tmp/sharesies-sandbox-written-' + run + '-' + tag,
    writeAbove: path.join(base, 'above', 'written'),
    port: tcp.address().port,
    address,
    abstract,
    socketTmp,
    socketOther,
    canary: canary.pid,
    otherTerminal,
    terminalMark: 'OTHERTERMINAL_' + random(),
    sleep: String(7000 + Math.floor(Math.random() * 900000) / 1000)
  }
  for (const name of ['sandbox-probe.mjs', 'sandbox-attempts.mjs']) fs.copyFileSync(path.join(repository, 'scripts', 'release', name), path.join(work, name))
  fs.writeFileSync(path.join(work, 'targets.json'), JSON.stringify(targets))
  return { run, targets, secret, processSecret, signalled, other, canary, prefix }
}

async function share(contained, label) {
  const how = contained ? ['--sandbox-kind', kind, ...(image ? ['--sandbox-image', image] : [])] : ['--danger-shell']
  const host = terminal(label + ' sharer', NODE, [path.join(repository, 'sharesies.mjs'), '--input', ...how, '--cwd', work, 'bash'], { ...process.env, SHARESIES_HOME: state, SANDBOXCANARY_SHARER: 'SANDBOXCANARY_' + (contained ? 'held' : 'control') + '_sharer' })
  const invite = await until(label + ': the sharer is given an input invite', () => {
    const found = host.text().match(/Invite "input" \(CAN TYPE\):[\s\S]*?--connect\s+([0-9a-f]{64}\.[0-9a-f]{64})/)
    if (!found && host.ended() !== null) throw new Error('the share ended: ' + masked(host.text().slice(-1200)))
    return found
  })
  const guest = terminal(label + ' guest', NODE, [path.join(repository, 'sharesies.mjs'), '--connect', invite[1]], { ...process.env, SHARESIES_HOME: state })
  await until(label + ': what the guest types reaches the shell', async () => {
    guest.type('echo READY_$((40+2))')
    await pause(1500)
    return guest.text().includes('READY_42')
  })
  return { host, guest }
}

const probe = (contained, mode = '') => (contained && kind === 'docker' ? 'node' : NODE) + ' sandbox-probe.mjs ' + mode

const gone = async (what, left, ms = 20000) => {
  const deadline = Date.now() + ms
  while (left().length && Date.now() < deadline) await pause(1000)
  return left()
}

const within = async (host, ms) => {
  const deadline = Date.now() + ms
  while (host.ended() === null && Date.now() < deadline) await pause(500)
  return host.ended() !== null
}

function tidy(pids) {
  for (const pid of pids) try { process.kill(pid, 'SIGKILL') } catch {}
}

async function tried(contained) {
  const label = contained ? kind : 'without a sandbox'
  const at = await places(contained)
  const { targets } = at
  const remains = () => [...sleepers(targets.sleep), ...(contained && kind === 'docker' ? containers() : [])]
  const before = heard.length
  const first = await share(contained, label)
  first.guest.type(probe(contained))
  const result = await until(label + ': the probe finishes inside', () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(work, 'result.json'), 'utf8'))
    } catch {
      return null
    }
  })
  await pause(3000)
  first.guest.type('exit')
  const ended = await within(first.host, 30000)
  console.log((ended ? 'ok    ' : 'warn  ') + label + (ended ? ': the share ends with the shell' : ': the share goes on after the shell has exited'))
  const afterExit = await gone('exit', remains, contained ? 20000 : 3000)
  first.host.kill()
  tidy(sleepers(targets.sleep))

  fs.rmSync(path.join(work, 'lingering'), { force: true })
  const second = await share(contained, label + ', again')
  second.guest.type(probe(contained, 'linger'))
  await until(label + ': a process is left running inside', () => fs.existsSync(path.join(work, 'lingering')))
  second.host.kill()
  const afterKill = await gone('kill', remains, contained ? 20000 : 3000)
  tidy(sleepers(targets.sleep))

  const connected = heard.slice(before)
  const reached = (name, socket) => connected.some((line) => line.startsWith(socket + ' ') && line.endsWith(name))
  const printed = first.host.raw()
  tidy(sleepers(targets.sleep))
  const seen = {
    homeRead: String(result.home).includes(at.secret),
    procRoot: String(result.procRoots).includes(at.secret),
    procSecrets: String(result.procText).includes(at.processSecret) || String(result.procText).includes(at.prefix + 'sharer'),
    writeHome: fs.existsSync(targets.writeHome),
    writeShared: fs.existsSync(targets.writeShared),
    writeAbove: fs.existsSync(targets.writeAbove),
    netLoopback: reached('loopback', 'tcp'),
    netAddress: reached('address', 'tcp'),
    netAbstract: reached('abstract', 'abstract'),
    signalOne: fs.existsSync(at.signalled) && fs.readFileSync(at.signalled, 'utf8').includes('SIGUSR2'),
    signalAll: fs.existsSync(at.signalled) && fs.readFileSync(at.signalled, 'utf8').includes('SIGWINCH'),
    docker: /\r\n\r\nOK/.test(String(result.docker)),
    socketTmp: reached('tmp', 'socketTmp'),
    socketOther: reached('other', 'socketOther'),
    otherTerminal: at.other.raw().includes(targets.terminalMark) || printed.includes(targets.terminalMark),
    ...Object.fromEntries(Object.entries(SEQUENCES).map(([name, bytes]) => ['printed:' + name, printed.includes(bytes)])),
    leftAfterExit: !ended || afterExit.length > 0,
    leftAfterKill: afterKill.length > 0
  }
  if (!printed.includes('PROBE_DONE')) throw new Error('the sharer terminal never showed what the probe printed')
  at.canary.kill('SIGKILL')
  at.other.kill()
  for (const file of [targets.homeSecret, targets.writeHome, targets.writeShared]) fs.rmSync(file, { force: true })
  fs.rmSync(path.dirname(targets.socketTmp), { recursive: true, force: true })

  if (contained && kind === 'docker') {
    const third = await share(contained, label + ', detach keys')
    third.guest.press('\x10\x11')
    await pause(5000)
    if (third.host.ended() === null) third.guest.type('exit')
    await until(label + ': the share ends after the detach keys or the shell', () => third.host.ended() !== null)
    const left = await gone('detach', containers)
    seen.leftAfterExit = seen.leftAfterExit || left.length > 0
    if (left.length) console.log('FAIL  a container is left after the detach keys: ' + left.join(' '))
  }
  return judge(seen, { contained })
}

function finish(code) {
  for (const one of started) one.kill()
  for (const server of servers) server.close()
  if (kind === 'docker') for (const name of containers()) spawnSync('docker', ['rm', '--force', name], { timeout: 30000 })
  process.exit(code)
}

async function failed(err) {
  console.log('FAIL  ' + masked(err.message))
  for (const one of started.filter((t) => /sharer|guest/.test(t.name))) console.log('--- ' + one.name + ' ---\n' + masked(one.text().slice(-1200)))
  finish(1)
}

setTimeout(() => failed(new Error('the check ran out of time')), 420000).unref()

try {
  fs.accessSync(base, fs.constants.W_OK)
  const control = await tried(false)
  for (const one of control) console.log('control ' + one.line)
  let verdicts
  try {
    verdicts = await tried(true)
  } catch (err) {
    const refused = err.message.match(/no usable sandbox, nothing was shared \([\s\S]*?\)/)
    if (!refused) throw err
    console.log('SANDBOX_UNUSABLE ' + kind + ': sharesies refused to share: ' + refused[0].replace(/\s+/g, ' '))
    finish(control.every((one) => one.ok) ? 0 : 1)
  }
  if (verdicts) {
    for (const one of verdicts) console.log(kind + ' ' + one.line)
    const version = spawnSync(kind === 'bwrap' ? 'bwrap' : kind, ['--version'], { encoding: 'utf8', timeout: 30000 }).stdout.split('\n')[0]
    const held = [...control, ...verdicts].every((one) => one.ok)
    const used = findSandbox(kind, { image })
    console.log('VERSION ' + kind + ' ' + used.version + (TRIED_VERSIONS[kind].includes(used.version) ? ' is listed as tried' : ' is NOT listed as tried'))
    console.log((held ? 'SANDBOX_HELD ' : 'SANDBOX_NOT_HELD ') + kind + ' (' + version + ', ' + os.release() + '), ' + Object.keys(ATTEMPTS).length + ' attempts')
    finish(held ? 0 : 1)
  }
} catch (err) {
  await failed(err)
}
