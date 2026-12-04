import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { PassThrough } from 'node:stream'
import { generateSecretKey, getPublicKey, nip19, verifyEvent } from 'nostr-tools'
import { policy } from 'wireweave'
import { createPairing } from 'wireweave/capabilities'
import { createBotAudit } from './audit.js'
import { confirmBot } from './prompts.js'
import { parseListen, runBot } from './run.js'
import { botWorld, call } from './fixtures.mjs'

const slow = { timeout: 60000 }
const keyed = () => getPublicKey(generateSecretKey())
const codeFor = async (w, who) => (await createPairing({ user: who.pubkey, relays: w.net.urls, now: Date.now(), encodeBytes: nip19.encodeBytes })).code

test('bot-confirm: refused at the machine, nothing is answered or kept', slow, async (t) => {
  const w = await botWorld(t)
  const before = w.everything().length
  await assert.rejects(runBot(w.options({ pair: await codeFor(w, w.owner), name: 'Build robot', confirmPairing: () => false })), /refused at this machine/)
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(w.everything().length, before)
  assert.ok(!fs.existsSync(w.options().botFile))
})

test('bot-confirm-terminal: the question is answered only by typing yes at a terminal', slow, async () => {
  const who = { npub: 'npub1x', name: 'ana' }
  const output = new PassThrough()
  output.resume()
  await assert.rejects(confirmBot(who, { input: new PassThrough(), output }), /typing at a terminal/)
  for (const [typed, answer] of [['yes', true], ['y', false], ['', false]]) {
    const input = Object.assign(new PassThrough(), { isTTY: true })
    const asked = confirmBot(who, { input, output })
    input.write(typed + '\n')
    assert.equal(await asked, answer, JSON.stringify(typed))
  }
})

test('bot-one-admin: a bot file paired with one person is not taken over by another', slow, async (t) => {
  const first = await botWorld(t)
  const { bot } = await first.pair()
  await bot.stop()
  const kept = fs.readFileSync(bot.file, 'utf8')
  const second = await botWorld(t)
  await assert.rejects(second.pair({ extra: { botFile: bot.file, grantWaitMs: 3000 } }), /paired with someone else/)
  assert.equal(fs.readFileSync(bot.file, 'utf8'), kept)
})

test('bot-hook-channel: a webhook name is not quietly kept on another channel', slow, async (t) => {
  const w = await botWorld(t)
  const { bot } = await w.pair({ over: { channels: ['general', 'news'] }, extra: { hooks: ['main=general'] } })
  await bot.stop()
  await assert.rejects(w.restart({ hooks: ['main=news'] }), /already posts in general/)
})

test('bot-loopback: the program listens on this machine only unless told otherwise', () => {
  assert.deepEqual(parseListen(), { host: '127.0.0.1', port: 8787 })
})

test('bot-retry: a delivery that was not posted may be sent again', slow, async (t) => {
  const w = await botWorld(t)
  await w.pair({ over: { perMinute: 1 } })
  const { url } = w.revealed[0]
  assert.equal((await call(url)).status, 200)
  const headers = { 'x-delivery-id': 'second' }
  assert.equal((await call(url, { headers })).status, 429)
  assert.equal((await call(url, { headers })).status, 429)
})

test('bot-audit-bound: at most six entries a minute, read only by the owner and those who may read the audit', () => {
  const owner = keyed()
  const member = keyed()
  const published = []
  const server = owner + ':srv'
  const state = policy.resolve({ events: [], server, verify: verifyEvent })
  state.members.set(member, [])
  const audit = createBotAudit({ key: generateSecretKey(), server, state: () => state, publish: (event) => published.push(event) })
  for (let i = 0; i < 10; i++) audit.record('bot-refused', 1)
  assert.equal(published.length, 6)
  assert.deepEqual(Object.keys(JSON.parse(published[0].content).to), [owner])
})
