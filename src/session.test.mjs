import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { SharedSession } from './session.js'

function makeMockPty() {
  const pty = new EventEmitter()
  pty.written = []
  pty.resizes = []
  pty.write = (buf) => pty.written.push(Buffer.from(buf))
  pty.resize = (w, h) => pty.resizes.push([w, h])
  pty.kill = () => {}
  return pty
}

function makeClient() {
  const captured = { stdout: [], stderr: [], exit: [], resize: [] }
  const channel = {
    messages: [
      { send() {} },
      { send(d) { captured.stdout.push(Buffer.from(d)) } },
      { send(d) { captured.stderr.push(Buffer.from(d)) } },
      { send(c) { captured.exit.push(c) } },
      { send(r) { captured.resize.push(r) } }
    ],
    close() { this.closed = true }
  }
  return { channel, captured }
}

test('broadcasts PTY output to every connected client', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  const a = makeClient()
  const b = makeClient()
  session.addClient(a)
  session.addClient(b)

  session.pty.emit('data', Buffer.from('hello world'))

  assert.deepEqual(Buffer.concat(a.captured.stdout).toString(), 'hello world')
  assert.deepEqual(Buffer.concat(b.captured.stdout).toString(), 'hello world')
  session.destroy()
})

test('writes client input into the shared PTY', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  const a = makeClient()
  session.addClient(a)

  session.write(Buffer.from('ls\n'))

  assert.deepEqual(Buffer.concat(session.pty.written).toString(), 'ls\n')
  session.destroy()
})

test('resize propagates to other clients but not the source', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  const a = makeClient()
  const b = makeClient()
  session.addClient(a)
  session.addClient(b)
  // Clear the join-sync resizes so we only observe the explicit resize below.
  a.captured.resize.length = 0
  b.captured.resize.length = 0

  session.resize(120, 40, a)

  assert.deepEqual(session.pty.resizes.at(-1), [120, 40])
  assert.equal(b.captured.resize.length, 1)
  assert.deepEqual(b.captured.resize[0], { width: 120, height: 40 })
  assert.equal(a.captured.resize.length, 0)
  session.destroy()
})

test('new client is synced to the current PTY size on join', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  session.resize(200, 50)
  const a = makeClient()
  session.addClient(a)

  assert.equal(a.captured.resize.length, 1)
  assert.deepEqual(a.captured.resize[0], { width: 200, height: 50 })
  session.destroy()
})

test('late-screen: a client that joins a quiet app sees what is on screen, before newer output', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  session.pty.emit('data', Buffer.from('old line\r\n\x1b[31mprompt> \x1b[0m'))
  const late = makeClient()
  session.addClient(late)
  session.pty.emit('data', Buffer.from('newer'))
  await new Promise((resolve) => setTimeout(resolve, 100))
  const seen = Buffer.concat(late.captured.stdout).toString()
  assert.match(seen, /old line[\s\S]*prompt> [\s\S]*newer$/)
  assert.equal(seen.split('newer').length, 2)
  assert.ok(seen.includes('\x1b[31m'))
  session.destroy()
})

test('a late-joining client triggers a real PTY nudge-resize so full-screen apps redraw', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  session.pty.resizes.length = 0 // clear the resize from spawn options

  const a = makeClient()
  session.addClient(a)

  // Nudged down then back to the original size — full-screen apps (vim,
  // htop, less) treat any SIGWINCH as "redraw", so the exact intermediate
  // value only needs to differ, then settle back to the real size.
  assert.equal(session.pty.resizes.length, 2)
  assert.deepEqual(session.pty.resizes[1], [80, 24])
  assert.notDeepEqual(session.pty.resizes[0], session.pty.resizes[1])
  session.destroy()
})

test('nudge-resize on join never shrinks below 1 column', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  session.width = 1
  await session.start()
  session.pty.resizes.length = 0

  const a = makeClient()
  session.addClient(a)

  assert.ok(session.pty.resizes.every(([w]) => w >= 1))
  session.destroy()
})

test('app exit broadcasts exit code once and fires onAppExit exactly once', async () => {
  const session = new SharedSession({ command: 'sh', ptyFactory: makeMockPty })
  await session.start()
  const a = makeClient()
  const b = makeClient()
  session.addClient(a)
  session.addClient(b)

  let exitCalls = 0
  session.onAppExit(() => { exitCalls++ })

  session.pty.emit('exit', 3)
  session.pty.emit('exit', 3) // double exit must be ignored

  assert.equal(a.captured.exit[0], 3)
  assert.equal(b.captured.exit[0], 3)
  assert.equal(exitCalls, 1)
  assert.equal(session.actor.getSnapshot().status, 'done')
  assert.equal(a.channel.closed, true)
  assert.equal(b.channel.closed, true)
})

// Real PTY (no mock): Ctrl+C written by a client must interrupt the running
// command, the same way it does in a local terminal.
test('Ctrl+C from a client interrupts the running command in the shared PTY', { skip: process.platform === 'win32' }, async () => {
  const session = new SharedSession({ command: 'sh', args: ['-c', 'sleep 300'], env: process.env, cwd: '/tmp' })
  const exited = new Promise((resolve) => session.onAppExit(resolve))
  await session.start()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  session.write(Buffer.from([0x03]))
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('command kept running after Ctrl+C')), 10000))
  try {
    await Promise.race([exited, timeout])
  } finally {
    session.destroy()
  }
})
