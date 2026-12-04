import { execFile, spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as nostrTools from 'nostr-tools'
import * as xstate from 'xstate'
import { createFSM, createStoreGuest } from 'wireweave'
import { botWorld, call } from '../../src/bot/fixtures.mjs'
import { contentFor, storeWorld } from '../../src/store/fixtures.mjs'
import { loadStore, saveStore } from '../../src/store/settings.js'
import { sign } from '../../src/zellous/events.js'
import { installRtcGlobals } from '../../src/rtc-node.js'
import { STOP, RETRY } from '../../src/exit-status.js'
import { digestProblems } from './checks.mjs'
import { download } from './install.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const [source, expected] = process.argv.slice(2)
const prepareOnly = process.env.PREPARE_ONLY === '1'
if (!source || (source !== 'checkout' && !/^[0-9a-f]{64}$/.test(expected ?? ''))) {
  console.error('usage: node scripts/release/unit-check.mjs checkout | <release file url> <sha256>')
  process.exit(2)
}

const home = os.homedir()
const base = path.join(home, 'sharesies-unit-check')
const folder = path.join(base, 'program')
const units = path.join(home, '.config', 'systemd', 'user')
const canary = path.join(home, 'sharesies-unit-canary')
const system = process.env.SYSTEM_UNIT === '1'
const unitFolder = system ? '/etc/systemd/system' : units
const shared = '/srv/sharesies-unit-check'
const node = system ? shared + '/node' : process.execPath
const account = (kind) => 'sharesies-' + kind
const PORT = 18787
const CANNOT = 218
const afterwards = []
const world = { after: (task) => afterwards.push(task) }
const masked = (text) => String(text).replace(/[0-9a-f]{64}/gi, '<64 hex>')
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const sh = (command, args, { timeoutMs = 120000, ...options } = {}) => new Promise((resolve) => {
  execFile(command, args, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1 << 24, ...options }, (error, stdout, stderr) => resolve({ status: error ? error.code ?? 1 : 0, stdout, output: stdout + stderr }))
})

async function must(what, command, args, options) {
  const result = await sh(command, args, options)
  if (result.status !== 0) throw new Error(what + ' failed: ' + result.output.slice(-1500))
  return result.stdout
}

async function until(what, ready, ms = 90000) {
  const deadline = Date.now() + ms
  let last = ''
  for (;;) {
    try {
      const found = await ready()
      if (found) {
        console.log('ok    ' + what)
        return found
      }
    } catch (err) {
      last = ': ' + err.message
    }
    if (Date.now() > deadline) throw new Error('timed out waiting until ' + what + last)
    await pause(1000)
  }
}

const asRoot = (...args) => must('as root: ' + args.join(' '), 'sudo', args, { cwd: '/' })
const control = (...args) => (system ? ['sudo', ['systemctl', ...args]] : ['systemctl', ['--user', ...args]])
const systemctl = (...args) => must('systemctl ' + args.join(' '), ...control(...args))
const asAccount = (kind, args) => ['sudo', ['-u', account(kind), 'env', 'SHARESIES_HOME=' + stateOf(kind), node, ...args]]

async function shown(unit) {
  const text = await systemctl('show', unit, '-p', 'ActiveState,SubState,MainPID,NRestarts,ExecMainStatus,Result')
  return Object.fromEntries(text.trim().split('\n').map((line) => line.split('=')))
}

const running = (unit, not = '0') => async () => {
  const s = await shown(unit)
  return s.ActiveState === 'active' && s.MainPID !== '0' && s.MainPID !== not ? s : null
}

const exitedWith = (unit, status) => async () => {
  const s = await shown(unit)
  return s.ActiveState !== 'active' && s.ExecMainStatus === String(status) ? s : null
}

async function program() {
  mkdirSync(folder, { recursive: true })
  if (source === 'checkout') {
    const archive = path.join(base, 'source.tar')
    await must('reading the checkout', 'git', ['-C', repository, 'archive', '--format=tar', '-o', archive, 'HEAD'])
    await must('unpacking', 'tar', ['-xf', archive, '-C', folder])
    await must('installing', 'npm', ['ci', '--prefix', folder, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: folder, timeoutMs: 300000 })
    return placed(path.join(folder, 'sharesies.mjs'))
  }
  const bytes = await download(source)
  const swapped = digestProblems(bytes, expected)
  if (swapped.length) throw new Error(swapped.join())
  const file = path.join(base, path.basename(new URL(source).pathname))
  writeFileSync(file, bytes)
  await must('installing the release file', 'npm', ['install', '--prefix', folder, '--ignore-scripts', '--no-audit', '--no-fund', file], { cwd: folder, timeoutMs: 300000 })
  return placed(path.join(folder, 'node_modules', 'sharesies', 'sharesies.mjs'))
}

async function placed(script) {
  if (!system) return script
  const installed = shared + '/program'
  await asRoot('mkdir', '-p', shared)
  await asRoot('cp', '-r', folder, installed)
  await asRoot('install', '-m', '755', process.execPath, node)
  await asRoot('chown', '-R', 'root:root', shared)
  await asRoot('chmod', '-R', 'a+rX,go-w', shared)
  const moved = installed + script.slice(folder.length)
  console.log('ok    ' + (await asRoot(node, moved, 'webrtc-binary')).trim())
  return moved
}

const stagingOf = (kind) => path.join(base, kind + '-state')
const stateOf = (kind) => (system ? '/var/lib/' + account(kind) : stagingOf(kind))
const ownedBy = (kind, from, to) => asRoot('install', '-m', '600', '-o', account(kind), '-g', account(kind), from, to)

async function adopt(kind, name) {
  if (!system) return
  await asRoot('useradd', '--system', '--shell', '/usr/sbin/nologin', '--home-dir', stateOf(kind), account(kind))
  await asRoot('install', '-d', '-m', '700', '-o', account(kind), '-g', account(kind), stateOf(kind))
  await ownedBy(kind, path.join(stagingOf(kind), name), path.join(stateOf(kind), name))
}

async function readSettings(file) {
  return system ? JSON.parse(await asRoot('cat', file)) : loadStore(file)
}

async function writeSettings(file, value) {
  if (!system) return saveStore(file, value)
  const draft = path.join(base, 'draft.json')
  saveStore(draft, value)
  await ownedBy('store', draft, file)
}

async function printUnit(script, kind) {
  const name = 'sharesies-' + kind + '.service'
  if (system) {
    const draft = path.join(base, name)
    writeFileSync(draft, await must(kind + ' system-service', ...asAccount(kind, [script, kind, 'system-service']), { cwd: '/' }))
    await asRoot('install', '-m', '644', draft, path.join(unitFolder, name))
  } else {
    const unit = await must(kind + ' service', process.execPath, [script, kind, 'service'], { env: { ...process.env, SHARESIES_HOME: stateOf(kind) } })
    mkdirSync(units, { recursive: true })
    writeFileSync(path.join(units, name), unit)
  }
  console.log('ok    the installed program writes ' + name)
  return name
}

const restricted = (() => {
  try {
    return readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1'
  } catch {
    return false
  }
})()
let stillRefusing = 2
let lift
const lifted = new Promise((resolve) => { lift = resolve })

async function firstStart(unit, kind) {
  await systemctl('daemon-reload')
  if (system || !restricted) return systemctl('enable', '--now', unit)
  await sh(...control('enable', '--now', unit))
  await until('on a system that restricts user namespaces the ' + kind + ' is not run: status ' + CANNOT, exitedWith(unit, CANNOT), 90000)
  await pause(100000)
  const s = await shown(unit)
  if (s.ActiveState !== 'failed' || s.NRestarts !== '0') throw new Error(kind + ' did not stay stopped: ' + JSON.stringify(s))
  console.log('ok    ' + kind + ' is still stopped 100 s later, never restarted')
  if ((stillRefusing -= 1) === 0) {
    await must('lifting the restriction on this throwaway machine', 'sudo', ['sysctl', '-w', 'kernel.apparmor_restrict_unprivileged_userns=0'])
    console.log('note  the restriction is now off on this machine')
    lift()
  }
  await lifted
  await systemctl('reset-failed', unit)
  return systemctl('start', unit)
}

async function confined(unit, kind) {
  const { MainPID: pid } = await shown(unit)
  const root = (...args) => must('looking into the service', 'sudo', args)
  const status = await root('cat', '/proc/' + pid + '/status')
  const field = (name) => status.match(new RegExp('^' + name + ':\\s+(\\S+)', 'm'))?.[1]
  const folders = system ? ['/home', '/root'] : [home]
  const seen = (await Promise.all(folders.map((one) => root('ls', '-A', '/proc/' + pid + '/root' + one)))).join('').split('\n').filter(Boolean)
  const mounts = (await root('cat', '/proc/' + pid + '/mountinfo')).split('\n').map((line) => line.split(' '))
  const topmost = mounts.filter((m) => m[4] === '/').at(-1)
  const wrong = [
    field('NoNewPrivs') === '1' ? null : 'NoNewPrivs ' + field('NoNewPrivs'),
    field('Seccomp') === '2' ? null : 'Seccomp ' + field('Seccomp'),
    /^0+$/.test(field('CapEff')) ? null : 'CapEff ' + field('CapEff'),
    seen.join(' ') === (system ? '' : path.basename(base)) ? null : 'the home folders hold: ' + seen.join(' '),
    !system || /^[1-9]/.test(field('Uid')) ? null : 'Uid ' + field('Uid'),
    topmost?.[5].split(',').includes('ro') ? null : 'its root is ' + topmost?.[5]
  ].filter(Boolean)
  if (wrong.length) throw new Error(kind + ' is not confined: ' + wrong.join('; '))
  console.log('ok    the running ' + kind + (system ? ' is not root, sees empty home folders' : ' sees only its own folders in the home') + ', a read only system, no capability, a syscall filter')
}

async function killed(unit, kind, works) {
  const { MainPID: pid } = await shown(unit)
  if (system) await asRoot('kill', '-9', pid)
  else process.kill(Number(pid), 'SIGKILL')
  const at = Date.now()
  const back = await until(kind + ' is started again after being killed', running(unit, pid), 150000)
  console.log('      after ' + Math.round((Date.now() - at) / 1000) + ' s, restarts: ' + back.NRestarts)
  await works()
}

async function stays(unit, kind) {
  await until(kind + ' ends with status ' + STOP + ' once its grant is revoked', exitedWith(unit, STOP), 90000)
  await pause(100000)
  const s = await shown(unit)
  if (s.ActiveState !== 'failed' || s.NRestarts !== '0') throw new Error(kind + ' did not stay stopped: ' + JSON.stringify(s))
  console.log('ok    ' + kind + ' is still stopped 100 s later, never restarted')
}

async function bot(script) {
  const w = await botWorld(world)
  const staging = stagingOf('bot')
  const { bot: paired } = await w.pair({ extra: { botFile: path.join(staging, 'bot.json'), auditLog: path.join(staging, 'audit.log'), listen: '127.0.0.1:' + PORT } })
  await paired.stop()
  const url = w.revealed[0].url.replace(/:\d+\/hook/, ':' + PORT + '/hook')
  await adopt('bot', 'bot.json')
  const unit = await printUnit(script, 'bot')
  if (prepareOnly) return
  let said = 0
  const posts = () => until('a call to the webhook of the running bot is posted', async () => {
    const text = 'call ' + (said += 1)
    return (await call(url, { body: { text } })).status === 200 && w.posts(paired.pubkey).some((p) => p.content === text)
  })
  await firstStart(unit, 'bot')
  await until('the bot runs under the user service manager', running(unit))
  await posts()
  await confined(unit, 'bot')
  await killed(unit, 'bot', posts)

  await systemctl('stop', unit)
  const taken = net.createServer()
  await new Promise((resolve, reject) => taken.once('error', reject).listen(PORT, '127.0.0.1', resolve))
  await systemctl('start', '--no-block', unit)
  await until('the bot ends with status ' + RETRY + ' while its port is taken', exitedWith(unit, RETRY), 90000)
  await new Promise((resolve) => taken.close(resolve))
  await until('and is started again by itself once the port is free', running(unit), 150000)
  await posts()

  w.revoke(paired.pubkey)
  await pause(2000)
  await systemctl('restart', '--no-block', unit)
  await stays(unit, 'bot')
}

async function store(script) {
  const w = await storeWorld(world)
  const state = stateOf('store')
  const key = nostrTools.generateSecretKey()
  const pubkey = nostrTools.getPublicKey(key)
  const roomy = { total: 100000000, perPerson: 100000000 }
  await w.publish(w.admin, w.grantTemplate(pubkey, roomy))
  const file = path.join(state, 'store.json')
  saveStore(path.join(stagingOf('store'), 'store.json'), { v: 1, key: Buffer.from(key).toString('hex'), name: 'Shelf', admin: w.admin.pubkey, server: w.server, relays: w.net.urls, dir: path.join(state, 'store-files') })
  await adopt('store', 'store.json')
  if (!prepareOnly) await installRtcGlobals()
  let n = 0
  let stage = 'start'
  const deposits = (what = 'a member deposits at the running store and another fetches the file') => until(what, async () => {
    const content = contentFor('file ' + (n += 1) + ' ' + 'x'.repeat(40000))
    const record = await w.record(w.member, content, { stores: [pubkey], urls: [] })
    const guests = []
    const join = async (who) => {
      const guest = createStoreGuest({
        store: pubkey, server: w.server, relays: w.net.urls, exp: Math.floor(Date.now() / 1000) + 3600, nostrTools, xstate, fsm: createFSM(xstate), joinMs: 20000,
        sign: async (t) => sign(who.secret, { kind: t.kind, createdAt: t.created_at, tags: t.tags, content: t.content })
      })
      guests.push(guest)
      await guest.join()
      return guest
    }
    try {
      stage = 'the first member joins'
      const member = await join(w.member)
      stage = 'it deposits'
      await member.deposit({ channel: 'general', file: record.id, sha256: content.sha256, bytes: new Uint8Array(content.bytes) })
      stage = 'the other joins'
      const other = await join(w.other)
      stage = 'it fetches'
      return Buffer.from(await other.fetch({ channel: 'general', sha256: content.sha256, size: content.size })).equals(content.bytes)
    } catch (err) {
      console.log('      attempt ' + n + ' failed: ' + masked(stage + ': ' + err.message))
      throw new Error(stage + ': ' + err.message + ' (guest states ' + guests.map((g) => g.state + ' ' + g.reason).join(', ') + ')')
    } finally {
      for (const guest of guests) await guest.leave()
    }
  }, 120000)
  await atATerminal(script, state, prepareOnly ? async () => {} : () => deposits('outside the service, on this machine, a member deposits and another fetches'))
  const unit = await printUnit(script, 'store')
  if (prepareOnly) return
  await firstStart(unit, 'store')
  await until('the store runs under the user service manager', running(unit))
  await deposits()
  await confined(unit, 'store')
  await killed(unit, 'store', deposits)

  await systemctl('stop', unit)
  const saved = await readSettings(file)
  await writeSettings(file, { ...saved, relays: ['ws://127.0.0.1:1', 'ws://127.0.0.1:2', 'ws://127.0.0.1:3'] })
  await systemctl('start', '--no-block', unit)
  await until('the store ends with status ' + RETRY + ' while it cannot read the relays', exitedWith(unit, RETRY), 90000)
  await writeSettings(file, saved)
  await until('and is started again by itself once they can be read', running(unit), 150000)
  await deposits()

  await w.publish(w.admin, w.grantTemplate(pubkey, { ...roomy, revoked: true }, Math.floor(Date.now() / 1000) + 1))
  await systemctl('restart', '--no-block', unit)
  await stays(unit, 'store')
}

async function atATerminal(script, state, during) {
  const options = { stdio: ['ignore', 'pipe', 'pipe'] }
  const child = system
    ? spawn(...asAccount('store', [script, 'store']), { ...options, cwd: '/', detached: true })
    : spawn(process.execPath, [script, 'store'], { ...options, env: { ...process.env, SHARESIES_HOME: state } })
  let output = ''
  const limit = setTimeout(() => child.kill('SIGKILL'), 200000)
  const take = (data) => { output += data }
  child.stdout.on('data', take)
  child.stderr.on('data', take)
  const gone = new Promise((resolve) => child.on('exit', resolve))
  try {
    await until('the installed store runs once outside the service', () => {
      if (child.exitCode !== null) throw new Error(output.slice(-1500))
      return output.includes(' serves: ')
    })
    await during()
  } finally {
    child.kill('SIGINT')
    await Promise.race([gone, pause(15000)])
    child.kill('SIGKILL')
    if (system) await sh('sudo', ['pkill', '-9', '-u', account('store')])
    clearTimeout(limit)
  }
}

async function finish(code) {
  if (!prepareOnly) {
    for (const unit of ['sharesies-bot.service', 'sharesies-store.service']) await sh(...control('disable', '--now', unit))
  }
  for (const task of afterwards.reverse()) await Promise.race([task(), pause(10000)])
  process.exit(code)
}

async function failed(err) {
  console.log('FAIL  ' + masked(err.message))
  if (!prepareOnly) {
    for (const unit of ['sharesies-bot.service', 'sharesies-store.service']) {
      console.log('--- ' + unit)
      console.log(masked((await sh(...control('status', unit, '--no-pager', '-n', '0'))).output.slice(-1500)))
      const entries = system ? ['-u', unit] : ['_SYSTEMD_USER_UNIT=' + unit, '+', 'USER_UNIT=' + unit]
      console.log(masked((await sh('sudo', ['journalctl', ...entries, '--no-pager', '-n', '40', '-o', 'cat'])).output.slice(-3000)))
      console.log((await sh('cat', [path.join(unitFolder, unit)])).output)
      const log = path.join(stateOf(unit.split(/[-.]/)[1]), 'audit.log')
      console.log(masked((await sh('sudo', ['tail', '-n', '25', log])).output))
    }
  }
  await finish(1)
}

setTimeout(() => failed(new Error('the check ran out of time')), 1020000).unref()

try {
  mkdirSync(base, { recursive: true, mode: 0o700 })
  writeFileSync(canary, 'not for the service\n')
  const script = await program()
  const ended = await Promise.allSettled([bot(script), store(script)])
  const broken = ended.filter((r) => r.status === 'rejected')
  if (broken.length) throw new Error(broken.map((r) => r.reason.message).join(' | '))
  console.log(prepareOnly ? 'PREPARED' : 'UNIT_OK ' + (system ? 'system service' : 'user service') + ', ' + (await must('systemd version', 'systemctl', ['--version'])).split('\n')[0] + ', user namespaces restricted at the start: ' + restricted)
  await finish(0)
} catch (err) {
  await failed(err)
}
