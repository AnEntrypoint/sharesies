import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import { TRIED_VERSIONS, findSandbox, sandboxWarning } from './contain.js'
import { runServer } from './server.js'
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
  assert.throws(() => findSandbox('auto', { env }), /nothing was shared.*bubblewrap: no permission.*docker: not installed/)
  assert.throws(() => findSandbox('chroot', { env }), /unknown sandbox/)
})

test('sandbox: one that cannot start is passed over for one that can', posix, (t) => {
  const { env } = tools(t, { bwrap: BROKEN, docker: 'exit 0' })
  assert.equal(findSandbox('auto', { env }).title, 'docker')
})

test('sandbox-withdrawn: firejail is neither picked nor taken when asked for, even where it starts', posix, (t) => {
  const { env } = tools(t, { firejail: RUNS_AFTER_DASHES })
  assert.throws(() => findSandbox('auto', { env }), /no usable sandbox, nothing was shared/)
  assert.throws(() => findSandbox('firejail', { env }), /not offered any more.*docker socket.*nothing was shared/)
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

test('sandbox-own-terminal: what a contained program prints cannot set the clipboard or query the sharer\'s own terminal, and an uncontained one is shown as printed', posix, async (t) => {
  const { dir } = tools(t, { bwrap: RUNS_AFTER_DASHES })
  const testnet = await createTestnet(3)
  const path0 = process.env.PATH
  const home0 = process.env.SHARESIES_HOME
  process.env.PATH = dir + ':' + path0
  process.env.SHARESIES_HOME = dir
  t.after(async () => {
    process.env.PATH = path0
    if (home0 === undefined) delete process.env.SHARESIES_HOME
    else process.env.SHARESIES_HOME = home0
    await testnet.destroy()
  })
  const printed = "printf 'one\\033]52;c;cHduZWQ=\\007two\\033[6nthree\\033[31mred DONE'; sleep 30"
  const shown = async (options) => {
    let seen = ''
    const write = process.stdout.write
    process.stdout.write = function (data, ...rest) {
      const text = Buffer.from(data).toString()
      if (!/one|two|DONE|\x1b/.test(text)) return write.call(this, data, ...rest)
      seen += text
      return true
    }
    let host = null
    try {
      host = await runServer({ command: 'sh', args: ['-c', printed], localTTY: true, bootstrap: testnet.bootstrap, auditLog: path.join(dir, 'audit.log'), ...options })
      for (let waited = 0; waited < 100 && !seen.includes('DONE'); waited += 1) await new Promise((resolve) => setTimeout(resolve, 100))
    } finally {
      await host?.stop()
      process.stdout.write = write
    }
    return seen
  }
  const contained = await shown({ sandbox: 'bwrap' })
  assert.ok(contained.includes('onetwothree\x1b[31mred DONE'), JSON.stringify(contained))
  assert.ok(!contained.includes('\x1b]52') && !contained.includes('\x1b[6n'), JSON.stringify(contained))
  assert.ok((await shown({})).includes('\x1b]52;c;cHduZWQ=\x07two\x1b[6n'))
})

const answering = (version) => '[ "$1" = --version ] && { echo "bubblewrap ' + version + '"; exit 0; }\n' + RUNS_AFTER_DASHES

test('sandbox-version: a version of the tool that was not tried is said to be untried, and so is one that cannot be read', posix, (t) => {
  const found = (scripts, kind = 'bwrap') => findSandbox(kind, { env: tools(t, scripts).env })
  const linux = { platform: 'linux' }
  const tried = found({ bwrap: answering('0.11.1') })
  assert.equal(tried.version, '0.11.1')
  assert.equal(sandboxWarning(tried, linux), null)
  assert.match(sandboxWarning(tried, { platform: 'darwin' }), /tried on Linux only/)
  assert.match(sandboxWarning(found({ bwrap: answering('0.8.0') }), linux), /^bubblewrap 0\.8\.0 has not been tried; .* 0\.6\.1 and 0\.11\.1, /)
  assert.match(sandboxWarning(found({ bwrap: RUNS_AFTER_DASHES }), linux), /the version of bubblewrap could not be read/)
  const server = found({ docker: '[ "$1" = version ] && echo 29.4.2; exit 0' }, 'docker')
  assert.equal(server.version, '29.4.2')
  assert.equal(sandboxWarning(server, linux), null)
  assert.equal(sandboxWarning(null, linux), null)
})

test('sandbox-version-note: the versions called tried are those the witness note records', () => {
  const note = fs.readFileSync(new URL('../docs/notes/sandbox-witness.md', import.meta.url), 'utf8')
  for (const [kind, versions] of Object.entries(TRIED_VERSIONS)) {
    const row = note.split('\n').find((line) => line.startsWith('| ' + (kind === 'bwrap' ? 'bubblewrap' : kind) + ' |'))
    assert.deepEqual(row.split('|').slice(2, 4).map((cell) => cell.trim()), versions, kind)
  }
})

test('sandbox-version-banner: the banner and the audit log say which version contains the app, and warn when it was not tried', posix, async (t) => {
  const { dir } = tools(t, { bwrap: answering('0.8.0') })
  const testnet = await createTestnet(3)
  const path0 = process.env.PATH
  const home0 = process.env.SHARESIES_HOME
  process.env.PATH = dir + ':' + path0
  process.env.SHARESIES_HOME = dir
  const log = console.log
  const said = []
  let host = null
  t.after(async () => {
    console.log = log
    await host?.stop()
    process.env.PATH = path0
    if (home0 === undefined) delete process.env.SHARESIES_HOME
    else process.env.SHARESIES_HOME = home0
    await testnet.destroy()
  })
  console.log = (line) => said.push(String(line))
  host = await runServer({ command: 'cat', sandbox: 'bwrap', localTTY: false, bootstrap: testnet.bootstrap, auditLog: path.join(dir, 'audit.log') })
  console.log = log
  assert.ok(said.includes('Sandbox:   bubblewrap 0.8.0'), said.join('\n'))
  if (process.platform === 'linux') assert.ok(said.some((line) => /^Warning: bubblewrap 0\.8\.0 has not been tried/.test(line)), said.join('\n'))
  await host.stop()
  host = null
  assert.match(fs.readFileSync(path.join(dir, 'audit.log'), 'utf8'), /"sandboxVersion":"0\.8\.0"/)
})
