import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { nip19, nip44, verifyEvent } from 'nostr-tools'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { botPairing, policy } from 'wireweave'
import { createPairing, pairFilters } from 'wireweave/capabilities'
import { createRelaySet } from '../pairing/relays.js'
import { person, startRelays } from '../pairing/fixtures.mjs'
import { sign } from '../pairing/events.js'
import { until } from '../pairing/live-fixtures.mjs'
import { runBot } from './run.js'

export async function botWorld(t) {
  const net = await startRelays()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-bot-'))
  const owner = person()
  const admin = person()
  const server = owner.pubkey + ':srv'
  const app = createRelaySet(net.urls)
  const running = []
  const lines = []
  const revealed = []
  t.after(async () => {
    for (const bot of running) await bot.stop()
    app.close()
    net.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const publish = (who, template) => app.publish(sign(who.secret, { kind: template.kind, createdAt: template.created_at, tags: template.tags, content: template.content }))
  const everything = () => net.relays.flatMap((relay) => relay.events)
  const state = () => policy.resolve({ events: everything(), server, now: Date.now(), verify: verifyEvent })
  app.publish(sign(owner.secret, { tags: [['d', 'zellous-member:' + server + ':' + admin.pubkey], ['s', server]], content: { roles: ['admin'] }, createdAt: Math.floor(Date.now() / 1000) - 100 }))
  await until(() => everything().length >= 3, 'the admin role to reach the relays')

  const grantTemplate = (issuer, bot, over = {}) => policy.botGrantTemplate({ state: state(), issuer: issuer.pubkey, server, bot, name: 'Build robot', channels: ['general'], perMinute: 10, lasts: 3600, nonce: 'n', now: Date.now(), ...over })

  const options = (extra) => ({
    botFile: path.join(dir, 'bot.json'),
    auditLog: path.join(dir, 'audit.log'),
    listen: '127.0.0.1:0',
    confirmPairing: () => true,
    print: (line) => lines.push(line),
    reveal: (hook) => revealed.push(hook),
    retryMs: 200,
    probeMs: 500,
    staleMs: 3000,
    flushMs: 200,
    ...extra
  })

  const keep = async (promise) => {
    const bot = await promise
    running.push(bot)
    return bot
  }

  async function answerFor(pairing) {
    let answer = null
    await until(async () => {
      await app.probe(pairFilters(pairing), 500)
      for (const event of app.events()) {
        const read = await botPairing.readBotAnswer(event, pairing, { now: Date.now(), verify: verifyEvent, words: wordlist })
        if (read.answer) answer = read.answer
      }
      return !!answer
    }, 'the app to read the pairing answer', 10000)
    return answer
  }

  async function pair({ over = {}, extra = {}, before = () => {} } = {}) {
    const pairing = await createPairing({ user: owner.pubkey, relays: net.urls, now: Date.now(), encodeBytes: nip19.encodeBytes })
    const started = keep(runBot(options({ pair: pairing.code, name: 'Build robot', ...extra })))
    started.catch(() => {})
    const answer = await answerFor(pairing)
    await before(answer)
    publish(owner, grantTemplate(owner, answer.offer.host, over))
    return { bot: await started, answer, pairing }
  }

  const restart = (extra = {}) => keep(runBot(options(extra)))

  const revoke = (bot) => publish(owner, policy.botRevokeTemplate({ server, bot, previous: null, now: Date.now() + 1000 }))

  const posts = (bot) => [...new Map(everything().filter((e) => e.kind === 42 && e.pubkey === bot).map((e) => [e.id, e])).values()]

  const auditBodies = (bot) => [...new Map(everything().filter((e) => e.kind === 4400 && e.pubkey === bot).map((e) => [e.id, e])).values()]
    .map((e) => JSON.parse(nip44.decrypt(JSON.parse(e.content).to[owner.pubkey], nip44.getConversationKey(owner.secret, bot))))

  return { net, dir, owner, admin, server, publish, grantTemplate, everything, state, options, answerFor, pair, restart, revoke, posts, auditBodies, lines, revealed }
}

export async function call(url, { body = { text: 'hello' }, headers = {}, method = 'POST', secret } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const signature = secret ? { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') } : {}
  try {
    const res = await fetch(url, { method, headers: { connection: 'close', 'content-type': 'application/json', ...signature, ...headers }, ...(method === 'GET' ? {} : { body: raw }), signal: AbortSignal.timeout(5000) })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  } catch {
    return { status: 0, body: {} }
  }
}
