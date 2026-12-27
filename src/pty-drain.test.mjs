import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import PTY from 'tt-native'
import { spawnDrainable } from './pty-drain.js'
import { createSharedSession, SharedSession } from './session.js'

const linux = { skip: process.platform !== 'linux', timeout: 60000 }
const env = { PATH: process.env.PATH }
const hold = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

function watcher() {
  const seen = { output: '', exit: null }
  const send = (slot) => ({ send: (value) => {
    if (slot === 1) seen.output += value.toString()
    if (slot === 3) {
      seen.exit = value
      seen.done?.()
    }
  } })
  const client = { channel: { messages: [0, 1, 2, 3, 4, 5, 6].map(send), close() {} } }
  return { seen, client }
}

test('pty-drain: output still waiting in the terminal can be read when its program ends', linux, async (t) => {
  const pty = spawnDrainable(() => PTY.spawn('sh', ['-c', 'echo left-behind; sleep 5'], { env }))
  t.after(() => pty.kill('SIGKILL'))
  hold(500)
  assert.match(String(pty.drain()), /left-behind/)
})

test('pty-drain-exit: what the drain finds reaches guests before the exit', linux, async () => {
  const pty = new EventEmitter()
  Object.assign(pty, { pid: 1, write() {}, resize() {}, kill() {}, drain: () => Buffer.from('last words') })
  const session = new SharedSession({ command: 'x', ptyFactory: async () => pty })
  const { seen, client } = watcher()
  await session.start()
  session.addClient(client)
  const before = new Promise((resolve) => { seen.done = () => resolve(seen.output) })
  pty.emit('exit', 0)
  assert.match(await before, /last words/)
})

test('pty-drain-next: a program may open its next terminal as soon as one ends', linux, () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./pty-next.mjs', import.meta.url))], { encoding: 'utf8', timeout: 40000 })
  assert.equal(run.status, 0, run.stderr.slice(-600) + (run.signal ?? ''))
  assert.match(run.stdout, /every terminal ended/)
})

test('pty-drain-once: an app that prints and exits at once is shown once', linux, async () => {
  for (let i = 0; i < 20; i++) {
    const session = createSharedSession({ command: 'sh', args: ['-c', 'echo inside=yes'], env })
    const { seen, client } = watcher()
    const done = new Promise((resolve) => { seen.done = resolve })
    await session.start()
    assert.equal(typeof session.pty.drain, 'function')
    session.addClient(client)
    await done
    assert.equal(seen.output.split('inside=yes').length, 2, JSON.stringify(seen.output))
  }
})

test('pty-drain-next: the end of an app is announced only after the exit callback of its terminal has returned', async () => {
  const pty = Object.assign(new EventEmitter(), { pid: 0, drain: () => Buffer.alloc(0), write() {}, resize() {}, kill() {} })
  const session = new SharedSession({ command: 'app', ptyFactory: async () => pty })
  let announced = false
  const ended = new Promise((resolve) => session.onAppExit(() => {
    announced = true
    resolve()
  }))
  await session.start()
  pty.emit('exit', 0)
  assert.equal(announced, false)
  await ended
})
