import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const STEP_MS = 240000
const SEEN = 'FIRST-SHARE-SEEN'
const [spec, out] = process.argv.slice(2)
if (!spec || !out) {
  console.error('usage: node scripts/release/first-run.mjs <what npx is given> <empty work directory>')
  process.exit(2)
}
const work = path.resolve(out)
const windows = process.platform === 'win32'
const running = new Set()

const stop = (child) => {
  if (!running.delete(child)) return
  if (windows) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)])
  else try { process.kill(-child.pid, 'SIGKILL') } catch {}
}

function machine(name) {
  const folder = path.join(work, name)
  mkdirSync(path.join(folder, 'home'), { recursive: true })
  writeFileSync(path.join(folder, 'package.json'), '{}')
  writeFileSync(path.join(folder, 'app.cjs'), "console.log('" + SEEN + "'); setTimeout(() => {}, 600000)")
  const env = { ...process.env, HOME: path.join(folder, 'home'), USERPROFILE: path.join(folder, 'home'), npm_config_cache: path.join(folder, 'cache') }
  for (const name of Object.keys(env)) if (/^NPM_CONFIG_(CACHE|PREFIX)$/.test(name) || name === 'SHARESIES_HOME') delete env[name]
  return { folder, env }
}

function timed(where, command, args, wanted) {
  const started = Date.now()
  const child = spawn(command, args, { cwd: where.folder, env: where.env, detached: !windows, shell: windows })
  running.add(child)
  return new Promise((resolve, reject) => {
    let said = ''
    const give = (settle, value) => {
      clearTimeout(timer)
      settle(value)
    }
    const timer = setTimeout(() => give(reject, new Error('nothing after ' + STEP_MS + ' ms: ' + said.slice(-800))), STEP_MS)
    const hear = (data) => {
      said += data
      const found = wanted.exec(said)
      if (found) give(resolve, { ms: Date.now() - started, found, child })
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    child.on('exit', (code) => give(code === 0 && wanted === ENDED ? resolve : reject, wanted === ENDED ? { ms: Date.now() - started } : new Error('ended with ' + code + ': ' + said.slice(-800))))
  })
}

const ENDED = /(?!)/
const INVITE = /--connect ([0-9a-f]{64}\.[0-9a-f]{64})/
const app = ['node', 'app.cjs']
const npx = (where, args, wanted) => timed(where, windows ? 'npx.cmd' : 'npx', ['-y', spec, ...args], wanted)

async function keptInstall() {
  const where = machine('kept')
  const prefix = path.join(where.folder, 'home', 'sharesies')
  const installing = await timed(where, windows ? 'npm.cmd' : 'npm', ['install', '--prefix', prefix, '--no-audit', '--no-fund', spec], ENDED)
  const bin = path.join(prefix, 'node_modules', '.bin', windows ? 'sharesies.cmd' : 'sharesies')
  const first = await timed(where, bin, ['--cwd', '.', ...app], INVITE)
  stop(first.child)
  const second = await timed(where, bin, ['--cwd', '.', ...app], INVITE)
  stop(second.child)
  console.log('installed once with --prefix:       ' + installing.ms + ' ms, then to the invite ' + first.ms + ' and ' + second.ms + ' ms')
}
let status = 0
try {
  const sharer = machine('sharer')
  const cold = await npx(sharer, ['--cwd', '.', ...app], INVITE)
  const guest = await npx(machine('guest'), ['--connect', cold.found[1]], new RegExp(SEEN))
  stop(guest.child)
  stop(cold.child)
  const warm = await npx(sharer, ['--cwd', '.', ...app], INVITE)
  const again = await npx(machine('guest'), ['--connect', warm.found[1]], new RegExp(SEEN))
  console.log('FIRST_RUN ' + process.platform + ' ' + process.arch + ' node ' + process.versions.node + ' ' + spec)
  console.log('sharer, empty cache, to the invite: ' + cold.ms + ' ms')
  console.log('guest, empty cache, to the screen:  ' + guest.ms + ' ms')
  console.log('sharer, second run, to the invite:  ' + warm.ms + ' ms')
  console.log('guest, second run, to the screen:   ' + again.ms + ' ms')
  stop(again.child)
  stop(warm.child)
  if (/^https:/.test(spec)) await keptInstall()
} catch (err) {
  console.log('FAIL ' + err.message.replace(/[0-9a-f]{64}/g, '<64 hex>'))
  status = 1
} finally {
  for (const child of [...running]) stop(child)
  await new Promise((resolve) => setTimeout(resolve, 1500))
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
}
process.exit(status)
