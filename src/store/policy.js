import { Chat, policy, readFiles } from 'wireweave'
import { Bans } from 'wireweave/bans'
import { PROBE_MS, REDUCED_AFTER_MS, health, quorum } from 'wireweave/capabilities'
import { KIND, createVerifier, dTag, publicKeyOf } from '../zellous/events.js'
import { filesFilter, namedDepositor, readStoreGrant, runsServer, storeGrantFilter } from './grant.js'

const PROBE_TIMEOUT_MS = 5000

function refusals(key, state) {
  const engine = {
    state,
    decide: (server, subject, permission, options = {}) => policy.decide({ state: state(), subject, permission, channel: options.channel, now: Date.now() }),
    addEventListener() {}
  }
  const pool = { addEventListener() {}, subscribe() {}, unsubscribe() {}, publish() {} }
  const auth = { pubkey: publicKeyOf(key), isLoggedIn: () => true, sign: async () => null }
  const bans = new Bans({ relayPool: pool, policy: engine })
  const chat = new Chat({ relayPool: pool, auth, bans })
  return (server, channel, event) => !!bans.botOf(server, event.pubkey) || chat._refuses(server, channel, event) || bans.refuses(server, channel, event.pubkey, 'upload', event.created_at)
}

export function createStorePolicy({ relays, key, server, admin, guests = () => [], now = Date.now, probeMs = PROBE_MS, healthAt = health, onChange = () => {}, addressOk }) {
  const store = publicKeyOf(key)
  const verify = createVerifier()
  let held = null
  let lastGoodRead = null
  let closed = false
  let timer = null

  const state = () => (held ??= policy.resolve({ events: relays.events(), server, now: now(), verify }))
  const refused = refusals(key, state)
  const found = () => readStoreGrant({ events: relays.events(), server, store, admin, state: state(), now: now(), verify })
  const decide = (subject, permission, channel, target) => policy.decide({ state: state(), subject, permission, channel, target, now: now() }).allow
  const unlisten = relays.listen(() => {
    held = null
    queueMicrotask(onChange)
  })

  const wanted = () => {
    const grant = found().grant
    const watched = guests()
    return [
      ...policy.filters({ server, state: state() }),
      storeGrantFilter(store),
      ...(grant?.channels ?? []).map((channel) => filesFilter(server, channel)),
      ...(watched.length ? [{ kinds: [KIND], authors: [...new Set(watched.map((g) => g.subject))].sort(), '#d': watched.map((g) => dTag.guest(store, g.key)).sort(), limit: 100 }] : [])
    ]
  }

  async function probe() {
    let asked = ''
    for (let pass = 0; pass < 3 && !closed; pass++) {
      const filters = wanted()
      const text = JSON.stringify(filters)
      if (text === asked) return
      asked = text
      const answered = await relays.probe(filters, PROBE_TIMEOUT_MS)
      held = null
      if (answered >= quorum(relays.size)) lastGoodRead = now()
      onChange()
    }
  }

  const loop = async () => {
    await probe()
    if (closed) return
    timer = setTimeout(loop, probeMs)
    timer.unref?.()
  }

  const level = () => healthAt({ lastGoodRead, now: now() })

  const view = (subject, channel) => {
    const grant = found().grant
    return !!grant && level() !== 'closed' && grant.channels.includes(channel) && decide(subject, 'view', channel)
  }

  return {
    store,
    server,
    state,
    verify,
    health: level,
    grant: () => found().grant,
    refusal: () => found().reason,
    view,
    mayDeposit(subject, channel) {
      const grant = found().grant
      if (!grant || level() !== 'full' || !grant.mayDeposit || !view(subject, channel)) return false
      return namedDepositor(grant, state(), subject) && decide(subject, 'send', channel) && decide(subject, 'upload', channel)
    },
    mayRemove: (remover, author, channel) => decide(remover, 'manage-messages', channel, author),
    banned: (subject) => state().banned.has(subject),
    runs: (subject) => runsServer(state(), subject),
    records: (channel) => readFiles({
      events: relays.events(), server, channel, verify,
      refused: (event) => refused(server, channel, event),
      mayRemove: (remover, author) => decide(remover, 'manage-messages', channel, author),
      isStaff: (pubkey) => pubkey === state().owner || decide(pubkey, 'manage-messages', channel),
      goodAsOf: level() === 'full' ? null : Math.floor((lastGoodRead ?? 0) / 1000),
      ...(addressOk ? { addressOk } : {})
    }),
    events: () => relays.events(),
    probe,
    start: loop,
    close() {
      closed = true
      clearTimeout(timer)
      unlisten()
    }
  }
}

export { REDUCED_AFTER_MS }
