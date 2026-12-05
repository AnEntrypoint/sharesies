import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const HOST_BINARY = 'node_modules/node-datachannel/build/'
const SOURCE_MAP = /\.(js|cjs|mjs|ts)\.map$/

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export const runtimePackages = (lock) => new Map(Object.entries(lock.packages).filter(([key, entry]) => key && !entry.dev).map(([key, entry]) => [key, entry.version]))

export function dropSourceMaps(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, entry.name)
    if (entry.isDirectory()) dropSourceMaps(at)
    else if (SOURCE_MAP.test(entry.name)) rmSync(at)
  }
}

export function installedPackages(root) {
  const found = new Map()
  const walk = (relative) => {
    const folder = path.join(root, relative, 'node_modules')
    if (!existsSync(folder)) return
    for (const name of readdirSync(folder)) {
      if (name.startsWith('.')) continue
      for (const full of name.startsWith('@') ? readdirSync(path.join(folder, name)).map((n) => name + '/' + n) : [name]) {
        const key = (relative ? relative + '/' : '') + 'node_modules/' + full
        const manifest = path.join(root, key, 'package.json')
        found.set(key, existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).version : 'no package.json')
        walk(key)
      }
    }
  }
  walk('')
  return found
}

export function driftProblems(installDirectory, lock) {
  const top = installedPackages(installDirectory)
  const beside = [...top.keys()].filter((key) => key !== 'node_modules/sharesies' && !key.startsWith('node_modules/sharesies/'))
  const have = installedPackages(path.join(installDirectory, 'node_modules', 'sharesies'))
  const want = runtimePackages(lock)
  return [
    ...beside.map((key) => 'installed beside sharesies, so resolved today: ' + key + ' ' + top.get(key)),
    ...[...want].filter(([key, version]) => have.get(key) !== version).map(([key, version]) => key + ' is ' + (have.get(key) ?? 'missing') + ', locked ' + version),
    ...[...have].filter(([key]) => !want.has(key)).map(([key, version]) => 'not in the lockfile: ' + key + ' ' + version)
  ]
}

const asPattern = (entry) => new RegExp('^' + entry.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$')

export function contentProblems(entries, manifest, lock) {
  const own = ['package.json', ...manifest.files].map(asPattern)
  const bundled = [...runtimePackages(lock).keys()]
  const problems = []
  for (const entry of entries) {
    const name = entry.replace(/^package\//, '')
    if (name === entry || name.split('/').includes('..')) problems.push('outside the package: ' + entry)
    else if (name.includes(HOST_BINARY)) problems.push('a binary built or fetched on this machine: ' + name)
    else if (SOURCE_MAP.test(name)) problems.push('a source map, which nothing reads and every start unpacks: ' + name)
    else if (!own.some((pattern) => pattern.test(name)) && !bundled.some((key) => name.startsWith(key + '/'))) problems.push('not meant to be published: ' + name)
  }
  return problems
}

export const digestProblems = (bytes, expected) => (sha256(bytes) === expected ? [] : ['the file has SHA-256 ' + sha256(bytes) + ', not ' + expected])

export function runProblems(version, answered, doctor) {
  return [
    ...(answered.status === 0 && answered.stdout.trim() === version ? [] : ['--version did not answer ' + version + ': ' + answered.output.slice(-400)]),
    ...(doctor.status === 0 ? [] : ['doctor --offline failed: ' + doctor.output.slice(-800)])
  ]
}
