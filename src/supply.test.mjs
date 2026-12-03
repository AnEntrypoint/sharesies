import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'
import { NODE_DATACHANNEL } from './native.js'
import { sourceDigest, WIREWEAVE } from './wireweave-pin.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (name) => readFileSync(root + name, 'utf8')
const manifest = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const note = read('docs/notes/supply-chain.md')
const declared = { ...manifest.dependencies, ...manifest.devDependencies }
const locked = Object.entries(lock.packages).filter(([name]) => name)
const EXACT = /^\d+\.\d+\.\d+(-[\w.]+)?$/
const COMMIT = /^git\+https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git#([0-9a-f]{40})$/

test('supply-pins: every dependency is one exact version or commit', () => {
  for (const [name, wanted] of Object.entries(declared)) assert.ok(EXACT.test(wanted) || COMMIT.test(wanted), name + ' is ' + wanted)
  assert.equal(manifest.dependencies['node-datachannel'], NODE_DATACHANNEL.version)
})

test('supply-lock: the lockfile agrees with the manifest and hashes every package', () => {
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies)
  assert.deepEqual(lock.packages[''].devDependencies, manifest.devDependencies)
  for (const [name, entry] of locked) {
    assert.match(entry.integrity || '', /^sha512-/, name)
    const commit = COMMIT.exec(declared[name.replace('node_modules/', '')] || '')?.[1]
    if (commit) assert.ok(entry.resolved.endsWith('#' + commit), name + ' resolves to ' + entry.resolved)
    else assert.ok(entry.resolved.startsWith('https://registry.npmjs.org/'), name + ' resolves to ' + entry.resolved)
  }
})

test('supply-scripts: every install script in the lockfile is listed and explained', () => {
  const scripted = locked.filter(([, entry]) => entry.hasInstallScript).map(([name, entry]) => name.split('node_modules/').pop() + '@' + entry.version)
  const listed = [...note.matchAll(/^\| `([^`]+@[\d.]+)` \|/gm)].map((row) => row[1])
  assert.deepEqual(listed.sort(), scripted.sort())
})

function sources(folder) {
  return readdirSync(root + folder, { withFileTypes: true }).flatMap((entry) => {
    const name = folder + '/' + entry.name
    if (entry.isDirectory()) return sources(name)
    return /\.m?js$/.test(entry.name) ? [name] : []
  })
}

function imported(files) {
  const found = new Set()
  for (const name of files) {
    for (const [, specifier] of read(name).matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire(?:FromHere)?(?:\.resolve)?\(\s*)'([^'.\/\s][^'\s]*)'/g)) {
      if (specifier.startsWith('node:') || builtinModules.includes(specifier)) continue
      found.add(specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/'))
    }
  }
  return found
}

test('supply-used: shipped code imports every dependency and declares every import', () => {
  const shipped = ['index.js', 'sharesies.mjs', ...sources('src').filter((name) => name.endsWith('.js'))]
  const browser = sources('web/src').filter((name) => name.endsWith('.js'))
  const used = imported([...shipped, ...browser])
  for (const name of Object.keys(manifest.dependencies)) assert.ok(used.has(name), name + ' is not imported')
  for (const name of imported(shipped)) assert.ok(manifest.dependencies[name], name + ' is imported but not a dependency')
  const everything = imported([...shipped, ...sources('src'), ...sources('web/src'), ...sources('scripts'), ...readdirSync(root + 'web').filter((name) => name.endsWith('.mjs')).map((name) => 'web/' + name)])
  for (const name of Object.keys(manifest.devDependencies)) assert.ok(everything.has(name), name + ' is not imported')
  for (const name of everything) assert.ok(declared[name], name + ' is imported but not declared')
})

test('supply-workflows: actions are pinned by commit and installs run no scripts', () => {
  for (const name of readdirSync(root + '.github/workflows')) {
    const workflow = read('.github/workflows/' + name)
    for (const [, action] of workflow.matchAll(/uses:\s*(\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/, name + ' uses ' + action)
    for (const [line] of workflow.matchAll(/npm (ci|install)\b.*/g)) assert.match(line, /--ignore-scripts/, name + ' runs ' + line)
  }
})

test('supply-wireweave: the installed wireweave sources are those of the pinned commit', () => {
  assert.ok(manifest.dependencies.wireweave.endsWith('#' + WIREWEAVE.commit))
  assert.equal(sourceDigest(), WIREWEAVE.digest)
})
