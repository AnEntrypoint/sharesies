import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createJail, isShellCommand, scrubbedEnv } from './sandbox.js'
import { SharedSession } from './session.js'

test('env-scrub: only listed variables reach the child', () => {
  const env = scrubbedEnv(
    { PATH: '/bin', LC_ALL: 'C', GITHUB_TOKEN: 't', SSH_AUTH_SOCK: '/s', HOME: '/home/me', KEEP: 'k' },
    { home: '/jail', cwd: '/jail', pass: ['KEEP'], platform: 'linux' }
  )
  assert.deepEqual(env, { PATH: '/bin', LC_ALL: 'C', KEEP: 'k', TERM: 'xterm-256color', HOME: '/jail', PWD: '/jail' })
})

test('jail: the default working directory is a fresh empty private directory, kept only if files remain', () => {
  const jail = createJail()
  assert.equal(jail.cwd, jail.home)
  assert.deepEqual(fs.readdirSync(jail.cwd), [])
  if (process.platform !== 'win32') assert.equal(fs.statSync(jail.home).mode & 0o777, 0o700)
  fs.writeFileSync(path.join(jail.home, 'work.txt'), 'keep me')
  assert.equal(jail.cleanup(), jail.home)
  fs.rmSync(path.join(jail.home, 'work.txt'))
  assert.equal(jail.cleanup(), null)
  assert.equal(fs.existsSync(jail.home), false)
})

test('shell-confirm: shells and shell launchers are recognised', () => {
  for (const name of ['bash', '/usr/bin/zsh', 'sh', 'env', 'tmux']) assert.equal(isShellCommand(name, 'linux'), true, name)
  assert.equal(isShellCommand('C:\\Windows\\System32\\cmd.exe', 'win32'), true)
  assert.equal(isShellCommand('htop', 'linux'), false)
})

test('env-scrub: a real PTY child sees no inherited secret', { skip: process.platform === 'win32' }, async () => {
  const jail = createJail()
  process.env.SHARESIES_TEST_SECRET = 'leaked-secret'
  const env = scrubbedEnv(process.env, { home: jail.home, cwd: jail.cwd })
  const session = new SharedSession({ command: 'sh', args: ['-c', 'echo "[${SHARESIES_TEST_SECRET:-none}] home=$HOME dir=$(pwd) end"; sleep 1'], env, cwd: jail.cwd })
  let output = ''
  const done = new Promise((resolve, reject) => {
    session.onAppExit(resolve)
    setTimeout(() => reject(new Error('child did not exit: ' + output)), 10000)
  })
  const viewer = { channel: { messages: [{ send() {} }, { send: (d) => { output += d } }, { send() {} }, { send() {} }, { send() {} }], close() {} } }
  session.addClient(viewer)
  try {
    await session.start()
    await done
    assert.match(output, /\[none\]/)
    assert.ok(output.includes(`home=${jail.home}`), output)
    assert.ok(output.includes(`dir=${fs.realpathSync(jail.cwd)} end`), output)
  } finally {
    delete process.env.SHARESIES_TEST_SECRET
    session.destroy()
    jail.cleanup()
  }
})
