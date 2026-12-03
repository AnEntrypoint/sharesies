import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findSandbox } from './contain.js'
import { SharedSession } from './session.js'

const posix = { skip: process.platform === 'win32', timeout: 30000 }

function tools(t, scripts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-tools-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const [name, body] of Object.entries(scripts)) fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
  return { dir, env: { PATH: dir } }
}

const RUNS_AFTER_DASHES = 'while [ "$1" != "--" ]; do shift; done; shift; PATH=/usr/bin:/bin; INSIDE=yes exec "$@"'
const BROKEN = 'echo "no permission to create a namespace" >&2; exit 1'

test('sandbox: nothing usable refuses and says what was found', posix, (t) => {
  const { env } = tools(t, { bwrap: BROKEN })
  assert.throws(() => findSandbox('auto', { env }), /nothing was shared.*bubblewrap: no permission.*firejail: not installed.*docker: not installed/)
  assert.throws(() => findSandbox('chroot', { env }), /unknown sandbox/)
})

test('sandbox: one that cannot start is passed over for one that can', posix, (t) => {
  const { env } = tools(t, { bwrap: BROKEN, firejail: RUNS_AFTER_DASHES })
  assert.equal(findSandbox('auto', { env, userHome: '/home/someone' }).title, 'firejail')
  assert.throws(() => findSandbox('firejail', { env, userHome: os.tmpdir() }), /--cwd cannot be inside it/)
})

test('sandbox: the app is started through the sandbox with no network and no capabilities', posix, async (t) => {
  const { env, dir } = tools(t, { bwrap: RUNS_AFTER_DASHES })
  const sandbox = findSandbox('auto', { env })
  const run = sandbox.wrap({ command: 'sh', args: ['-c', 'echo inside=$INSIDE; sleep 0.2'], home: dir, cwd: dir, env })
  assert.ok(run.args.includes('--unshare-all') && run.args.includes('--die-with-parent'))
  const session = new SharedSession({ ...run, cwd: dir, env: { PATH: '/usr/bin:/bin' } })
  t.after(() => session.destroy())
  let output = ''
  const exited = new Promise((resolve) => session.onAppExit(resolve))
  session.addClient({ channel: { messages: [{ send() {} }, { send: (d) => { output += d } }, { send() {} }, { send() {} }, { send() {} }], close() {} } })
  await session.start()
  await exited
  assert.match(output, /inside=yes/)
})

test('sandbox: docker runs without network or capabilities and names the container to remove', posix, (t) => {
  const { env, dir } = tools(t, { docker: 'exit 0' })
  const run = findSandbox('docker', { env, image: 'example:1' }).wrap({ command: 'bash', args: [], home: dir, cwd: dir, env: { TERM: 'xterm', SECRET_THING: 'x' } })
  const line = run.args.join(' ')
  assert.match(line, /--network none --cap-drop ALL/)
  assert.match(line, /--env TERM=xterm example:1 bash$/)
  assert.ok(!line.includes('SECRET_THING'))
  assert.deepEqual(run.reap.slice(1, 3), ['rm', '--force'])
  assert.ok(run.args.includes(run.reap[3]))
})
