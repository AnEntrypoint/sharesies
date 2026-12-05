import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentProblems, driftProblems, dropSourceMaps, runProblems, sha256 } from './checks.mjs'
import { installed, run, serving } from './install.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const [tag, out] = process.argv.slice(2)
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '') || !out) {
  console.error('usage: node scripts/release/pack.mjs <tag> <empty directory>')
  process.exit(2)
}

const work = path.resolve(out)
mkdirSync(work, { recursive: true })
if (readdirSync(work).length) throw new Error(work + ' is not empty')
const stage = path.join(work, 'stage')
mkdirSync(stage)

async function must(what, command, args, options = {}) {
  const result = await run(command, args, { cwd: stage, ...options })
  if (result.status !== 0) throw new Error(what + ' failed:\n' + result.output.slice(-3000))
  return result.output
}

const archive = path.join(work, 'source.tar')
await must('reading the tag', 'git', ['archive', '--format=tar', '-o', archive, 'refs/tags/' + tag], { cwd: repository })
await must('unpacking the tag', 'tar', ['-xf', archive])
const manifest = JSON.parse(readFileSync(path.join(stage, 'package.json'), 'utf8'))
const lock = JSON.parse(readFileSync(path.join(stage, 'package-lock.json'), 'utf8'))
if ('v' + manifest.version !== tag) throw new Error('the tree of ' + tag + ' says version ' + manifest.version)

await must('npm audit', 'npm', ['audit', '--package-lock-only'])
await must('installing from the lockfile', 'npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'])
dropSourceMaps(path.join(stage, 'node_modules'))
writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ ...manifest, bundleDependencies: true }, null, 2) + '\n')
await must('npm pack', 'npm', ['pack', '--pack-destination', work])

const name = 'sharesies-' + manifest.version + '.tgz'
const file = path.join(work, name)
const bytes = readFileSync(file)
const entries = (await must('listing the file', 'tar', ['-tzf', file])).split('\n').filter((line) => line && !line.endsWith('/'))
const problems = contentProblems(entries, manifest, lock)
if (!problems.length) {
  const tried = await serving(name, bytes, (url) => installed(url, path.join(work, 'try')))
  problems.push(...runProblems(manifest.version, tried.version, tried.doctor))
  problems.push(...(tried.directory ? driftProblems(tried.directory, lock) : ['no single installed tree to compare']))
}
for (const leftover of [stage, archive, path.join(work, 'try')]) rmSync(leftover, { recursive: true, force: true })
if (problems.length) {
  rmSync(file, { force: true })
  console.error('not releasable:\n  ' + problems.slice(0, 40).join('\n  '))
  process.exit(1)
}
console.log(file)
console.log('sha256 ' + sha256(bytes))
