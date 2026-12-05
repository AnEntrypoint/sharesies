import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [url, out, rounds = '6'] = process.argv.slice(2)
if (!url || !out) {
  console.error('usage: node scripts/release/maps-compare.mjs <address of a release file> <empty directory> [rounds]')
  process.exit(2)
}

const work = path.resolve(out)
mkdirSync(work, { recursive: true })
if (readdirSync(work).length) throw new Error(work + ' is not empty')
const windows = process.platform === 'win32'

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 180000, ...options })
  if (result.status !== 0) throw new Error(command + ' ' + args.join(' ') + ' ended with ' + result.status + ': ' + (result.stdout + result.stderr).slice(-1500))
  return result.stdout
}

function size(folder, wanted) {
  return readdirSync(folder, { withFileTypes: true }).reduce((sum, entry) => {
    const at = path.join(folder, entry.name)
    if (entry.isDirectory()) return sum + size(at, wanted)
    return entry.isFile() && wanted(entry.name) ? sum + statSync(at).size : sum
  }, 0)
}

function dropMaps(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, entry.name)
    if (entry.isDirectory()) dropMaps(at)
    else if (entry.name.endsWith('.map')) rmSync(at)
  }
}

const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
if (!response.ok) throw new Error('download answered ' + response.status)
writeFileSync(path.join(work, 'file.tgz'), Buffer.from(await response.arrayBuffer()))

const kinds = ['full', 'lean']
for (const kind of kinds) {
  const folder = path.join(work, kind)
  mkdirSync(folder)
  run('tar', ['-xzf', '../file.tgz'], { cwd: folder })
  if (kind === 'lean') dropMaps(folder)
  run('tar', ['-czf', '../' + kind + '.tgz', 'package'], { cwd: folder })
  console.log('MAPS ' + kind + ': packed ' + statSync(path.join(work, kind + '.tgz')).size + ', unpacked ' + size(folder, () => true) + ', of which source maps ' + size(folder, (name) => name.endsWith('.map')))
}

function start(folder, kind) {
  const env = { ...process.env, HOME: path.join(folder, 'home'), USERPROFILE: path.join(folder, 'home'), npm_config_cache: path.join(folder, 'cache'), npm_config_update_notifier: 'false', npm_config_audit: 'false' }
  delete env.NPM_CONFIG_CACHE
  delete env.NPM_CONFIG_PREFIX
  const began = Date.now()
  const said = run(windows ? 'npx.cmd' : 'npx', ['-y', '-p', path.join('..', '..', kind + '.tgz'), 'sharesies', '--version'], { cwd: folder, env, shell: windows })
  if (!/\d+\.\d+\.\d+/.test(said)) throw new Error('no version: ' + said.slice(-500))
  return Date.now() - began
}

const taken = { 'full first': [], 'lean first': [], 'full later': [], 'lean later': [] }
for (let round = 0; round < Number(rounds); round += 1) {
  for (const kind of round % 2 ? [...kinds].reverse() : kinds) {
    const folder = path.join(work, 'run', kind)
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(path.join(folder, 'home'), { recursive: true })
    writeFileSync(path.join(folder, 'package.json'), '{}')
    taken[kind + ' first'].push(start(folder, kind))
    taken[kind + ' later'].push(start(folder, kind))
  }
}

for (const [name, times] of Object.entries(taken)) {
  const sorted = [...times].sort((a, b) => a - b)
  const middle = (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2
  console.log('MAPS ' + name + ': median ' + middle + ' ms of ' + times.join(' '))
}
rmSync(work, { recursive: true, force: true })
