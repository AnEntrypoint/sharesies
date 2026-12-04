import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { MARK, sweep } from '../scripts/strays.mjs'

const linux = { skip: process.platform !== 'linux', timeout: 20000 }

async function sleeper(t, mark, life = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-stray-'))
  const child = spawn(process.execPath, ['-e', "process.stdout.write('up'); setInterval(() => {}, 1000); if (" + life + ") setTimeout(() => process.exit(0), " + life + ")"], { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, [MARK]: mark } })
  const gone = new Promise((resolve) => child.once('exit', resolve))
  t.after(async () => {
    child.kill('SIGKILL')
    await gone
    fs.rmSync(dir, { recursive: true, force: true })
  })
  await new Promise((resolve) => child.stdout.once('data', resolve))
  return { child, dir: fs.realpathSync(dir), gone }
}

test('stray-scan: a process of this run is found wherever it works and stopped, another run is left alone', linux, async (t) => {
  const mine = randomBytes(8).toString('hex')
  const left = await sleeper(t, mine)
  const other = await sleeper(t, mine + 'x')
  const found = sweep(mine, { settleMs: 0 })
  assert.deepEqual(found.map((s) => [s.pid, s.cwd]), [[left.child.pid, left.dir]])
  await left.gone
  assert.equal(other.child.exitCode, null)
  assert.equal(other.child.signalCode, null)
})

test('stray-settle: a helper that is still leaving when a witness ends is not a stray', linux, async (t) => {
  const mine = randomBytes(8).toString('hex')
  const leaving = await sleeper(t, mine, 400)
  assert.deepEqual(sweep(mine), [])
  await leaving.gone
  assert.equal(leaving.child.exitCode, 0)
})
