import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { sandboxReport } from '../contain.js'
import { createAnswer } from './pairing.js'
import { contentOf } from './events.js'
import { createZellousHost } from './host.js'
import { describeSubject } from './prompts.js'
import { createWorld, fakeRelays, fakeSurface } from './fixtures.mjs'

const PEER = 'b'.repeat(64)

test('term-sandbox-report: the host says what contains it, and never calls an unwitnessed sandbox witnessed', () => {
  assert.deepEqual(sandboxReport({ kind: 'chroot' }, { shell: true, dangerShell: true, platform: 'linux' }), { active: true, kind: 'chroot', witnessed: false, shell: true, dangerConfirmed: false })
  for (const kind of ['bwrap', 'docker']) {
    assert.equal(sandboxReport({ kind }, { shell: true, platform: 'linux' }).witnessed, true, kind)
    assert.equal(sandboxReport({ kind }, { shell: true, platform: 'darwin' }).witnessed, false, kind)
  }
  assert.deepEqual(sandboxReport(null, { shell: true, dangerShell: true }), { active: false, kind: null, witnessed: false, shell: true, dangerConfirmed: true })
})

test('term-sandbox-announce: the pairing answer and every watcher list carry the sandbox report', async () => {
  const w = createWorld()
  const sandbox = sandboxReport(null, { shell: true, dangerShell: true })
  const code = { nonce: randomBytes(16), user: w.owner.pubkey, expiry: w.seconds(300) }
  const answer = createAnswer({ code, sessionKey: w.hostKey.secret, session: w.session, cap: 'terminal', label: 'sh', scopes: ['view'], sandbox })
  assert.deepEqual(contentOf(answer.event).sandbox, sandbox)
  const surface = fakeSurface()
  const relays = fakeRelays([w.roles(), w.grant(w.owner, { user: w.guest.pubkey }, 'view')])
  const host = createZellousHost({ delegation: w.delegation, sessionKey: w.hostKey.secret, relays, surface, sandbox, evaluateMs: 3600000, probeMs: 3600000 })
  await host.start()
  host.answer(PEER, w.answer(w.guestSession(), host.challenge(PEER), PEER))
  assert.deepEqual(surface.members.get(PEER).view.sandbox, sandbox)
  host.end('test over')
})

test('term-nickname: the prompt names the person by key, server nickname and role', async () => {
  const w = createWorld()
  const nick = w.event(w.owner, 'zellous-modnick:' + w.server + ':' + w.guest.pubkey, { nick: 'Sam\u001b]52;c;aGk=\u0007' })
  const text = await describeSubject(fakeRelays([w.roles([w.guest.pubkey]), nick]), w.delegation, w.guest.pubkey)
  assert.match(text, /^npub1\w+ \(nickname: Sam[^)]*, roles: admin\)$/)
  assert.doesNotMatch(text, /[\x00-\x1f\x7f-\x9f]/)
})
