import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHostConsole } from './host-console.js'
import { parseArgs } from '../sharesies.mjs'
import { createAccess, defaultGrants } from './access.js'
import { masterKey, createHostIdentity } from './identity.js'
import { runServer } from './server.js'

function setup() {
  const done = { forwarded: '', kicked: [], revoked: [], panics: 0, quits: 0 }
  const session = {
    listClients: () => [{ client: 12, invite: 'bob', role: 'view' }],
    kick: (id) => done.kicked.push(id) > 0,
    setRole: () => false
  }
  const console_ = createHostConsole({
    session,
    revoke: (name) => done.revoked.push(name) > 0,
    panic: () => { done.panics += 1 },
    forward: (d) => { done.forwarded += d },
    quit: () => { done.quits += 1 },
    print() {}
  })
  return { done, feed: (text) => console_.feed(Buffer.from(text)) }
}

test('host console: commands act on guests and are never typed into the app', () => {
  const { done, feed } = setup()
  feed('ab\x1dk12\rcd\x1dx12\r\x1dp\x1d\x1d')
  assert.deepEqual(done.kicked, [12])
  assert.deepEqual(done.revoked, ['bob'])
  assert.equal(done.panics, 1)
  assert.equal(done.forwarded, 'abcd\x1d')
  feed('\x03')
  assert.equal(done.quits, 1)
})

test('unknown-flag: a mistyped safety flag stops the run', () => {
  assert.throws(() => parseArgs(['--expries', '1h', 'htop']), /unknown flag/)
  assert.throws(() => parseArgs(['--expires', '8d', 'htop']), /7 days/)
  assert.equal(parseArgs(['--expires', '30m', 'htop']).expiresMs, 1800000)
})

test('weak-key: a short key is refused and invites cannot be derived from one another', () => {
  assert.throws(() => masterKey('hunter2'), /at least 32/)
  const access = createAccess({ master: masterKey('k'.repeat(32)), grants: defaultGrants({ input: true }) })
  const [view, input] = access.invites()
  assert.notEqual(view.seed, input.seed)
  assert.equal(access.matchProof('0'.repeat(64), 'a', 'b'), null)
  assert.notDeepEqual(createHostIdentity().dhtSeed, createHostIdentity().dhtSeed)
})

test('shell-confirm: a shell with an input invite needs a sandbox or --danger-shell', async () => {
  await assert.rejects(runServer({ command: 'bash', input: true, expiresMs: -1 }), /run any command as you/)
  await assert.rejects(runServer({ command: 'sh', invites: ['bob:input'], expiresMs: -1 }), /run any command as you/)
  await assert.rejects(runServer({ command: 'bash', input: true, dangerShell: true, expiresMs: -1 }), /expire/)
  await assert.rejects(runServer({ command: 'bash', input: true, sandbox: true, expiresMs: -1 }), /expire/)
})

test('host-ask: a question is answered only after the console prefix, never by typing into the app', async () => {
  let forwarded = ''
  const console_ = createHostConsole({ session: {}, revoke() {}, panic() {}, forward: (d) => { forwarded += d }, quit() {}, print() {}, answerMs: 80 })
  let answer = null
  console_.ask('may they type?').then((a) => { answer = a })
  console_.feed(Buffer.from('y\r'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(answer, null)
  assert.equal(forwarded, 'y\r')
  console_.feed(Buffer.from('\x1dy'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(answer, true)
  assert.equal(await console_.ask('and again?'), false)
})
