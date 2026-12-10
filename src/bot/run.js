import { Chat } from 'wireweave/chat'
import { Bans } from 'wireweave/bans'
import { policy } from 'wireweave'
import path from 'node:path'
import { createAuditLog } from '../audit.js'
import { RETRY, STOP, forNow, forGood, stoppingOnError, withStatus } from '../exit-status.js'
import { stateDir } from '../identity.js'
import { createRelaySet } from '../pairing/relays.js'
import { MAX_RELAYS, allowedRelay, publicKeyOf, sign } from '../pairing/events.js'
import { confirmBot, showOnce } from './prompts.js'
import { botFile, loadBot, newHook, saveBot } from './store.js'
import { pairBot } from './pair.js'
import { createBotPolicy, channelHex } from './policy.js'
import { createBotAudit } from './audit.js'
import { createWebhook, proxyHeaderName } from './webhook.js'

export const DEFAULT_LISTEN = '127.0.0.1:8787'
const GRANT_WAIT_MS = 20000
const FLUSH_MS = 20000
const PASSING_LISTEN = new Set(['EADDRINUSE', 'EADDRNOTAVAIL'])
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost'])
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function parseListen(text = DEFAULT_LISTEN) {
  const at = text.lastIndexOf(':')
  const host = text.slice(0, at).replace(/^\[|\]$/g, '')
  const port = Number(text.slice(at + 1))
  if (at < 1 || !host || !Number.isInteger(port) || port < 0 || port > 65535) throw forGood('--listen needs address:port, e.g. ' + DEFAULT_LISTEN)
  return { host, port }
}

const wantedHooks = (list, granted) => (list ?? []).map((text) => {
  const [label, channel = granted.length === 1 ? granted[0] : ''] = text.split('=')
  if (!granted.includes(channel)) throw forGood('--hook ' + label + ' needs =<channel>, one of: ' + granted.join(', '))
  return { label, channel }
})

const signedBy = (key, { kind, created_at, tags, content }) => sign(key, { kind, createdAt: created_at, tags, content })

function chatFor(key, current, publish) {
  const pubkey = publicKeyOf(key)
  const engine = {
    state: () => current(),
    decide: (server, subject, permission, options = {}) => policy.decide({ state: current(), subject, permission, channel: options.channel, now: Date.now() }),
    addEventListener() {}
  }
  const pool = { addEventListener() {}, subscribe() {}, unsubscribe() {}, publish }
  const auth = { pubkey, isLoggedIn: () => true, sign: async (template) => signedBy(key, template) }
  return new Chat({ relayPool: pool, auth, bans: new Bans({ relayPool: pool, policy: engine }) })
}

export async function runBot(opts = {}) {
  const now = opts.now ?? Date.now
  const print = opts.print ?? ((line) => console.log(line))
  const reveal = opts.reveal ?? showOnce()
  const file = botFile(opts.botFile)
  const proxyHeader = stoppingOnError(() => proxyHeaderName(opts.trustProxyHeader))
  let saved = loadBot(file)

  if (opts.pair !== undefined) {
    const name = opts.name ?? saved?.name
    if (!name) throw new Error('--pair needs --name "<the name its posts carry>"')
    const paired = await pairBot({ code: opts.pair, name, key: saved ? Buffer.from(saved.key, 'hex') : undefined, confirm: opts.confirmPairing ?? confirmBot, print, now, retryMs: opts.retryMs })
    if (saved && saved.admin !== paired.admin) throw forGood(file + ' belongs to a bot paired with someone else; give this one its own --bot-file')
    saved = {
      v: 1, key: Buffer.from(paired.key).toString('hex'), name, admin: paired.admin, server: paired.server, relays: paired.relays,
      listen: opts.listen ?? saved?.listen ?? DEFAULT_LISTEN, hooks: saved?.server === paired.server ? saved.hooks : {}
    }
    saveBot(file, saved)
  }
  if (!saved) throw forGood('no bot yet: make a code in Zellous (server menu, Bots) and run: sharesies bot --pair <code> --name "<name>"')

  const key = Buffer.from(saved.key, 'hex')
  const bot = publicKeyOf(key)
  const listen = parseListen(opts.listen ?? saved.listen)
  const local = createAuditLog({ file: opts.auditLog || path.join(stateDir(), 'audit.log') })

  let relays = createRelaySet(saved.relays)
  const watch = () => createBotPolicy({ relays, server: saved.server, bot, admin: saved.admin, now, probeMs: opts.probeMs, staleMs: opts.staleMs })
  let rules = watch()
  const deadline = Date.now() + (opts.grantWaitMs ?? GRANT_WAIT_MS)
  rules.start()
  while (!rules.channels().length || rules.permit(rules.channels()[0]) === 'unreadable') {
    if (Date.now() > deadline) {
      const refused = rules.readable() && !rules.channels().length
      rules.close()
      relays.close()
      if (refused) throw forGood('no grant lets this bot post; check Bots in Zellous, or pair again')
      throw forNow('the grant of this bot cannot be read: too few relays answered')
    }
    await pause(200)
  }

  const policyRelays = (rules.state().rules?.relays ?? []).filter(allowedRelay)
  const all = [...new Set([...saved.relays, ...policyRelays])].slice(0, MAX_RELAYS)
  if (all.length > saved.relays.length) {
    const wider = createRelaySet(all)
    for (const event of relays.events()) wider.add(event)
    rules.close()
    relays.close()
    relays = wider
    rules = watch()
    await rules.start()
  }

  const granted = rules.channels()
  const made = []
  const wanted = wantedHooks(opts.hooks, granted)
  if (!wanted.length && !Object.keys(saved.hooks).length) wanted.push({ label: 'main', channel: granted[0] })
  for (const { label, channel } of wanted) {
    if (!Object.hasOwn(saved.hooks, label)) made.push(newHook(saved, label, channel, { hmac: !!opts.hmac }))
    else if (saved.hooks[label].channel !== channel) throw forGood('webhook ' + label + ' already posts in ' + saved.hooks[label].channel + '; give another one another name')
  }
  saved.listen = opts.listen ?? saved.listen

  const audit = createBotAudit({ key, server: saved.server, state: rules.state, publish: (event) => relays.publish(event), now })
  const posts = new Map()
  const recent = (channel) => (posts.get(channel) ?? []).filter((at) => at > Math.floor(now() / 1000) - 60)
  await relays.lookup([{ kinds: [42], authors: [bot], since: Math.floor(now() / 1000) - 60, limit: 200 }], 4000)
  for (const channel of granted) {
    const hex = channelHex(saved.server, channel)
    posts.set(channel, relays.events().filter((e) => e.kind === 42 && e.pubkey === bot && e.tags.some((t) => t[0] === 'e' && t[1] === hex)).map((e) => e.created_at))
  }

  let sent = 0
  const chat = chatFor(key, rules.state, (event) => {
    sent += 1
    relays.publish(event)
  })
  let queue = Promise.resolve()

  const send = async (channel, text) => {
    const held = recent(channel)
    const at = Math.floor(now() / 1000)
    if (held.length >= rules.perMinute(channel) || (held.length && at - Math.max(...held) < rules.slowmode(channel))) {
      audit.count('bot-limited')
      return 'limited'
    }
    posts.set(channel, [...held, at])
    const turn = queue.then(async () => {
      if (rules.permit(channel) !== 'ok') return 'not granted'
      const before = sent
      await chat.sendTo(saved.server, channel, text)
      return sent > before ? 'ok' : 'not sent'
    })
    queue = turn.catch(() => {})
    const outcome = await turn
    local.record('bot-post', { channel, outcome, chars: text.length })
    return outcome
  }

  relays.publish(signedBy(key, policy.botDeclaration({ server: saved.server, bot, now: now() })))

  const server = createWebhook({
    hooks: () => loadBot(file)?.hooks ?? {},
    permit: rules.permit,
    post: send,
    proxyHeader,
    now,
    onRefused: () => audit.count('bot-refused'),
    log: print
  })
  await new Promise((resolve, reject) => {
    server.once('error', (err) => reject(withStatus(PASSING_LISTEN.has(err.code) ? RETRY : STOP, new Error('cannot listen on ' + listen.host + ':' + listen.port + ' (' + err.code + '): stop what already listens there, or name another address with --listen'))))
    server.listen(listen.port, listen.host, resolve)
  })
  const port = server.address().port
  const shown = listen.host.includes(':') ? '[' + listen.host + ']' : listen.host
  const base = 'http://' + shown + ':' + port + '/hook/'

  try {
    for (const hook of made) reveal({ ...hook, url: base + hook.token })
  } catch (err) {
    server.close()
    rules.close()
    relays.close()
    throw err
  }
  saveBot(file, saved)

  audit.record('bot-started')
  local.record('bot-started', { channels: granted })
  const flush = setInterval(audit.flush, opts.flushMs ?? FLUSH_MS)
  flush.unref?.()

  print('')
  print('sharesies bot "' + saved.name + '" may post in: ' + granted.join(', '))
  for (const [label, hook] of Object.entries(saved.hooks)) print('Webhook ' + label + ' posts in ' + hook.channel)
  print('Listening on ' + shown + ':' + port + (LOOPBACK.has(listen.host) ? ' (this machine only)' : ''))
  if (!LOOPBACK.has(listen.host)) print('Warning: this address is reachable from other machines and is not encrypted.')
  if (proxyHeader) print('Callers are told apart by the ' + proxyHeader + ' header. Whoever can reach this port without your proxy can write it.')

  let stopping = null
  const stop = () => {
    stopping ??= (async () => {
      clearInterval(flush)
      server.close()
      server.closeAllConnections()
      audit.flush()
      audit.record('bot-stopped')
      local.record('bot-stopped', {})
      await pause(500)
      rules.close()
      relays.close()
    })()
    return stopping
  }
  return { pubkey: bot, server: saved.server, port, file, stop, flush: audit.flush }
}
