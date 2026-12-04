import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { botPairing, policy } from 'wireweave'
import { until } from '../zellous/live-fixtures.mjs'
import { botWorld, call } from './fixtures.mjs'
import { channelHex } from './policy.js'
import { loadBot, rotateHook } from './store.js'
import { runBot } from './run.js'

const entry = fileURLToPath(new URL('../../sharesies.mjs', import.meta.url))
const slow = { timeout: 60000 }
const settle = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms))

test('bot-pair: the app reads the answer, the words match, the grant makes a bot that declares itself and posts', slow, async (t) => {
  const w = await botWorld(t)
  const { bot, answer, pairing } = await w.pair()
  const words = await botPairing.botFingerprint(answer.offer, pairing.user, pairing.expiry, wordlist)
  assert.ok(w.lines.includes('Fingerprint: ' + words.join(' ')))
  assert.equal(answer.offer.host, bot.pubkey)
  assert.notEqual(bot.pubkey, w.owner.pubkey)
  const url = w.revealed[0].url
  assert.deepEqual((await call(url, { body: { text: 'build passed' } })).status, 200)
  await until(() => w.posts(bot.pubkey).length === 1, 'the post to reach the relays')
  const [post] = w.posts(bot.pubkey)
  assert.equal(post.content, 'build passed')
  assert.deepEqual(post.tags, [['e', channelHex(w.server, 'general'), '', 'root']])
  const state = w.state()
  assert.equal(state.bots.get(bot.pubkey).declared, true)
  assert.equal(policy.botHidden(state, 'general', [{ id: post.id, userId: bot.pubkey, timestamp: post.created_at * 1000 }]).size, 0)
  assert.equal(fs.statSync(bot.file).mode & 0o077, 0)
  await bot.stop()
  assert.deepEqual(w.auditBodies(bot.pubkey).map((b) => b.type).sort(), ['bot-started', 'bot-stopped'])
})

test('bot-issuer-paired: a grant from another admin than the one who paired is not taken', slow, async (t) => {
  const w = await botWorld(t)
  let early = null
  const { bot } = await w.pair({
    extra: { hooks: ['main=general'] },
    before: async (answer) => {
      w.publish(w.admin, w.grantTemplate(w.admin, answer.offer.host, { channels: ['other-room'] }))
      await settle(1500)
      early = w.revealed.length
    }
  })
  assert.equal(early, 0)
  assert.equal(w.revealed[0].channel, 'general')
  assert.ok(w.lines.includes('sharesies bot "Build robot" may post in: general'), w.lines.join(' | '))
  assert.equal((await call(w.revealed[0].url)).status, 200)
  await until(() => w.posts(bot.pubkey).length === 1, 'the post')
})

test('bot-token: a wrong token or signature is 404, and five of them silence the caller', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair({ extra: { hmac: true } })
  const { url, secret, token } = w.revealed[0]
  assert.equal((await call(url)).status, 404, 'unsigned')
  assert.equal((await call(url, { secret: 'wrong' })).status, 404, 'signed with another secret')
  assert.equal((await call(url, { secret })).status, 200)
  assert.equal((await call(url.replace(token, 'f'.repeat(64)), { secret })).status, 404, 'another token')
  assert.equal((await call(url.slice(0, -1), { secret })).status, 404, 'a shorter token')
  assert.equal((await call(url, { secret, method: 'GET' })).status, 404, 'not a post')
  assert.equal((await call(url, { secret })).status, 0, 'silenced')
  assert.equal((await call(url.replace(token, 'e'.repeat(64)))).status, 0, 'silenced')
  await until(() => w.auditBodies(bot.pubkey).some((b) => b.type === 'bot-refused' && b.count >= 1), 'the refusals in the audit')
})

test('bot-token-never: no token or secret reaches a relay, a log line or a file but the bot file', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair({ extra: { hmac: true } })
  const first = w.revealed[0]
  assert.equal((await call(first.url, { secret: first.secret })).status, 200)
  const second = rotateHook(bot.file, 'main')
  const url = first.url.replace(first.token, second.token)
  assert.equal((await call(url, { secret: second.secret })).status, 200)
  await call(first.url, { secret: first.secret })
  await call(url, { secret: second.secret, body: 'not json ' + second.token.slice(0, 8) })
  await bot.stop()
  const secrets = [first.token, first.secret, second.token, second.secret]
  const files = fs.readdirSync(w.dir).filter((name) => name !== 'bot.json').map((name) => fs.readFileSync(path.join(w.dir, name), 'utf8'))
  assert.ok(files.length >= 1)
  const seen = [JSON.stringify(w.everything()), w.lines.join('\n'), ...files, JSON.stringify(w.auditBodies(bot.pubkey))].join('\n')
  for (const secret of secrets) assert.ok(!seen.includes(secret), 'a secret got out')
  const stored = fs.readFileSync(bot.file, 'utf8')
  assert.ok(!stored.includes(first.token) && !stored.includes(second.token), 'the bot file keeps only a hash of a token')
})

test('bot-rotate: the old address is dead at once, with no new pairing and no new grant', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  const first = w.revealed[0]
  const grants = () => w.everything().filter((e) => e.kind === 30078 && e.pubkey === w.owner.pubkey).map((e) => e.id).sort()
  const before = grants()
  const events = w.everything().length
  const next = rotateHook(bot.file, 'main')
  assert.equal(w.everything().length, events)
  assert.equal((await call(first.url)).status, 404)
  assert.equal((await call(first.url.replace(first.token, next.token))).status, 200)
  assert.deepEqual(grants(), before)
})

test('bot-revoked: after a revocation callers get 404 and nothing more is posted', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  const { url } = w.revealed[0]
  assert.equal((await call(url)).status, 200)
  w.revoke(bot.pubkey)
  await settle(1000)
  assert.equal((await call(url, { body: { text: 'after' } })).status, 404)
  await settle()
  assert.deepEqual(w.posts(bot.pubkey).map((p) => p.content), ['hello'])
})

test('bot-ban: a banned bot posts nothing', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  const { url } = w.revealed[0]
  assert.equal((await call(url)).status, 200)
  w.publish(w.owner, { kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'zellous-ban:' + w.server + ':' + bot.pubkey], ['s', w.server]], content: JSON.stringify({ action: 'ban', pubkey: bot.pubkey, timestamp: Math.floor(Date.now() / 1000) }) })
  await settle(1000)
  assert.equal((await call(url, { body: { text: 'after' } })).status, 404)
  await settle()
  assert.deepEqual(w.posts(bot.pubkey).map((p) => p.content), ['hello'])
})

test('bot-rate: past the grant\'s messages a minute callers are refused, also after a restart', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair({ over: { perMinute: 3 } })
  const { url, token } = w.revealed[0]
  const answers = []
  for (let i = 0; i < 5; i++) answers.push((await call(url, { body: { text: 'n' + i } })).status)
  assert.deepEqual(answers, [200, 200, 200, 429, 429])
  await settle()
  assert.equal(w.posts(bot.pubkey).length, 3)
  await until(() => w.auditBodies(bot.pubkey).some((b) => b.type === 'bot-limited' && b.count >= 1), 'the limit in the audit')
  await bot.stop()
  const again = await w.restart()
  assert.equal((await call('http://127.0.0.1:' + again.port + '/hook/' + token)).status, 429)
})

test('bot-ssrf: addresses in a payload are posted or ignored, never fetched', slow, async (t) => {
  const w = await botWorld(t)
  let hits = 0
  const trap = http.createServer((req, res) => { hits++; res.end() })
  await new Promise((resolve) => trap.listen(0, '127.0.0.1', resolve))
  t.after(() => { trap.closeAllConnections(); trap.close() })
  const at = 'http://127.0.0.1:' + trap.address().port + '/inside'
  const { bot } = await w.pair()
  const { url } = w.revealed[0]
  assert.equal((await call(url, { body: { text: at, url: at, icon_url: at } })).status, 200)
  assert.equal((await call(url, { headers: { 'x-github-event': 'push' }, body: { ref: 'refs/heads/main', compare: at, pusher: { name: 'ana' }, repository: { full_name: 'a/b', url: at, hooks_url: at }, commits: [{ id: 'abcdef012345', message: 'fix\nbody', url: at }] } })).status, 200)
  await until(() => w.posts(bot.pubkey).length === 2, 'both posts')
  await settle()
  assert.equal(hits, 0)
  assert.ok(w.posts(bot.pubkey).some((p) => p.content === 'ana pushed 1 commits to a/b (refs/heads/main)\n- abcdef0 fix'))
})

test('bot-markup: text is posted as written, without control characters, and bounded', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  const { url } = w.revealed[0]
  const literal = '<img src=x onerror=alert(1)> {{7*7}} ${7*7} @everyone'
  assert.equal((await call(url, { body: { text: literal + '\u001b[2J\u202e\u0000' } })).status, 200)
  assert.equal((await call(url, { body: { text: 'x'.repeat(9000) } })).status, 200)
  assert.equal((await call(url, { body: { text: 'x'.repeat(20000) } })).status, 413)
  assert.equal((await call(url, { body: { html: '<b>no</b>' } })).status, 400)
  await until(() => w.posts(bot.pubkey).length === 2, 'both posts')
  const texts = w.posts(bot.pubkey).map((p) => p.content).sort()
  assert.equal(texts[0], literal + '[2J')
  assert.equal(texts[1].length, 4000)
})

test('bot-replay: a delivery id posts once', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  const { url } = w.revealed[0]
  const headers = { 'x-github-delivery': 'abc-123' }
  const both = await Promise.all([call(url, { headers }), call(url, { headers })])
  assert.deepEqual(both.map((r) => r.status), [200, 200])
  assert.equal((await call(url, { headers })).body.duplicate, true)
  await settle()
  assert.equal(w.posts(bot.pubkey).length, 1)
})

test('bot-health: when the policy relays cannot be read, callers are refused', slow, async (t) => {
  const w = await botWorld(t)
  await w.pair()
  const { url } = w.revealed[0]
  assert.equal((await call(url)).status, 200)
  w.net.close()
  await settle(4500)
  assert.equal((await call(url)).status, 503)
})

test('bot-private: nothing is posted in the clear into a channel shaped like a private one', slow, async (t) => {
  const w = await botWorld(t)
  const hidden = 'ab'.repeat(16)
  const { bot } = await w.pair({ over: { channels: [hidden] } })
  assert.equal((await call(w.revealed[0].url)).status, 404)
  await settle()
  assert.equal(w.posts(bot.pubkey).length, 0)
})

test('bot-file-private: a bot file other users can read is refused', { skip: process.platform === 'win32', ...slow }, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  await bot.stop()
  fs.chmodSync(bot.file, 0o640)
  assert.throws(() => loadBot(bot.file), /chmod 600/)
  await assert.rejects(runBot(w.options()), /chmod 600/)
})

test('bot-shown-once: without a terminal no token is made or replaced', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair()
  await bot.stop()
  const before = fs.readFileSync(bot.file, 'utf8')
  const run = (...args) => spawnSync(process.execPath, [entry, 'bot', ...args, '--bot-file', bot.file], { encoding: 'utf8', timeout: 20000 })
  for (const out of [run('rotate', 'main'), run('--hook', 'second=general')]) {
    assert.notEqual(out.status, 0)
    assert.match(out.stderr, /on a terminal only/)
    assert.ok(!/[0-9a-f]{64}/.test(out.stdout + out.stderr))
  }
  assert.equal(fs.readFileSync(bot.file, 'utf8'), before)
})
