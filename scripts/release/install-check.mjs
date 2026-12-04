import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { digestProblems, driftProblems, runProblems } from './checks.mjs'
import { installed, serving } from './install.mjs'

const [url, expected, lockFile, out] = process.argv.slice(2)
const version = url?.match(/sharesies-(\d+\.\d+\.\d+)\.tgz$/)?.[1]
if (!version || !/^[0-9a-f]{64}$/.test(expected ?? '') || !lockFile || !out) {
  console.error('usage: node scripts/release/install-check.mjs <url> <sha256> <package-lock.json of the tag> <work directory>')
  process.exit(2)
}

const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
if (!response.ok) throw new Error('cannot download ' + url + ' (' + response.status + ')')
const bytes = Buffer.from(await response.arrayBuffer())
const problems = digestProblems(bytes, expected)
if (!problems.length) {
  const work = path.resolve(out)
  mkdirSync(work, { recursive: true })
  const tried = /^https:/.test(url) ? await installed(url, work) : await serving('sharesies-' + version + '.tgz', bytes, (local) => installed(local, work))
  console.log(tried.doctor.output)
  problems.push(...runProblems(version, tried.version, tried.doctor))
  problems.push(...(tried.directory ? driftProblems(tried.directory, JSON.parse(readFileSync(lockFile, 'utf8'))) : ['no single installed tree to compare']))
  rmSync(work, { recursive: true, force: true })
}
if (problems.length) {
  console.error('failed:\n  ' + problems.slice(0, 40).join('\n  '))
  process.exit(1)
}
console.log('ok ' + url + ' sha256 ' + expected)
