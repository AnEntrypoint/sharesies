import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const sessionModule = new URL('./session.js', import.meta.url).href
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function running(pid) {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    return !/\) Z /.test(fs.readFileSync('/proc/' + pid + '/stat', 'utf8'))
  } catch {
    return process.platform !== 'linux'
  }
}

async function until(check, what, ms = 8000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + what)
    await nap(25)
  }
}

test('killed-host: a force-killed host takes its app and the app\'s children with it', { skip: process.platform === 'win32', timeout: 40000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-guard-'))
  const file = (name) => path.join(dir, name)
  const app = 'sleep 60 & echo $! > child; echo $$ > app; exec sleep 61'
  const host = `const { SharedSession } = await import(${JSON.stringify(sessionModule)})
    const session = new SharedSession({ command: 'sh', args: ['-ic', ${JSON.stringify(app)}], cwd: ${JSON.stringify(dir)}, env: process.env, reap: ['touch', ${JSON.stringify(file('reaped'))}] })
    await session.start()
    setInterval(() => {}, 1000)`
  const proc = spawn(process.execPath, ['--input-type=module', '-e', host], { stdio: 'ignore' })
  const pids = []
  t.after(() => {
    for (const pid of [proc.pid, ...pids]) if (running(pid)) process.kill(pid, 'SIGKILL')
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const read = (name) => (fs.existsSync(file(name)) ? Number(fs.readFileSync(file(name), 'utf8')) : 0)
  await until(() => read('app') && read('child'), 'the app to start')
  pids.push(read('app'), read('child'))
  await nap(500)
  assert.deepEqual(pids.map(running), [true, true])
  assert.equal(fs.existsSync(file('reaped')), false)
  proc.kill('SIGKILL')
  await until(() => pids.every((pid) => !running(pid)), 'the app and its child to stop')
  await until(() => fs.existsSync(file('reaped')), 'the sandbox cleanup command')
})
