import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import DHT from 'hyperdht'
import PTY from 'tt-native'
import { connectSession } from './client.js'
import { VERSION } from './version.js'

const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('the CLI host in a real terminal: refuse a bare shell, then list, revoke and panic from its keyboard', { skip: process.platform === 'win32', timeout: 55000 }, async (t) => {
  const testnet = await createTestnet(3)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-cli-'))
  const env = { ...process.env, SHARESIES_HOME: dir, SHARESIES_TEST_MARKER: 'inherited' }
  const bootstrap = testnet.bootstrap.flatMap((b) => ['--bootstrap', b.host + ':' + b.port])
  const node = new DHT({ bootstrap: testnet.bootstrap })
  const terminals = []
  t.after(async () => {
    for (const term of terminals) if (!term.exited) term.pty.kill('SIGKILL')
    await node.destroy()
    await testnet.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const open = (args) => {
    const pty = PTY.spawn(process.execPath, [entry, ...bootstrap, ...args], { cwd: dir, env, width: 200, height: 40 })
    const term = { pty, out: '', exited: false }
    pty.on('data', (d) => { term.out += d })
    pty.once('exit', () => { term.exited = true })
    terminals.push(term)
    return term
  }
  const until = async (check, what, ms = 15000) => {
    const deadline = Date.now() + ms
    while (!check()) {
      if (Date.now() > deadline) throw new Error('timed out: ' + what + '\n' + terminals.map((x) => JSON.stringify(x.out.slice(-600))).join('\n'))
      await nap(50)
    }
  }
  const join = async (invite) => {
    const seen = { output: '', role: null, notices: [], closed: false }
    const session = await connectSession(node, invite, {
      onStdout: (d) => { seen.output += d },
      onStderr() {},
      onExit: () => { seen.closed = true },
      onRole: (r) => { seen.role = r },
      onNotice: (n) => seen.notices.push(n)
    })
    return { session, seen }
  }

  const refused = open(['--shell', '--input'])
  await until(() => refused.exited && refused.out.includes('use --sandbox'), 'refusal')

  const host = open(['--shell', '--input', '--danger-shell'])
  await until(() => [...host.out.matchAll(/--connect [0-9a-f]{64}\.[0-9a-f]{64}/g)].length === 2, 'invites')
  const [view, input] = [...host.out.matchAll(/--connect ([0-9a-f]{64}\.[0-9a-f]{64})/g)].map((m) => m[1])

  const forAnyone = 'npx -y https://github.com/AnEntrypoint/sharesies/releases/download/v' + VERSION + '/sharesies-' + VERSION + '.tgz --connect '
  for (const invite of [view, input]) assert.ok(host.out.includes(forAnyone + invite), 'the printed line must work on a computer without git')

  const viewer = await join(view)
  const typist = await join(input)
  await until(() => viewer.seen.role === 'view' && typist.seen.role === 'input', 'roles')
  await nap(1000)
  typist.session.send(Buffer.from('echo FROM_TYPIST_$((2+2))_${SHARESIES_TEST_MARKER:-clean}_\r'))
  await until(() => viewer.seen.output.includes('FROM_TYPIST_4_clean_'), 'shared output')

  host.pty.write('\x1dl')
  await until(() => /\d: view invite=view via hyperdht/.test(host.out), 'guest list from the host keyboard', 8000)
  host.pty.write('\x1dx' + /(\d): view invite=view/.exec(host.out)[1] + '\r')
  await until(() => viewer.seen.closed && viewer.seen.notices.includes('revoked: the host withdrew this access; ask the host if that was not meant'), 'revoked viewer is dropped', 8000)
  await assert.rejects(join(view))

  host.pty.write('\x1dp')
  await until(() => typist.seen.closed && typist.seen.notices.includes('panic: the host ended all access at once'), 'panic', 8000)
  host.pty.write('echo HOST_STILL_$((5+5))\r')
  await until(() => host.out.includes('HOST_STILL_10'), 'the host shell keeps running')
  host.pty.write('exit\r')
  await until(() => host.exited, 'host exit')

  const audit = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8')
  for (const event of ['session-start', 'join', 'revoke', 'panic', 'leave', 'session-end']) {
    assert.ok(audit.includes('"event":"' + event + '"'), 'audit is missing ' + event)
  }
  assert.ok(!audit.includes('FROM_TYPIST'))
})
