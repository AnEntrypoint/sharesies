import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools'
import { WebSocket, WebSocketServer } from 'ws'
import { EphemeralRelay } from 'wireweave/ephemeral-relay'
import { policy } from 'wireweave'
import { until } from './live-fixtures.mjs'
import { AUDIT_KIND, CHALLENGE_KIND, KIND, dTag, sign } from './events.js'

export const person = () => {
  const secret = generateSecretKey()
  return { secret, pubkey: getPublicKey(secret) }
}

export function createWorld({ cap = 'terminal', port, scopes = cap === 'terminal' ? ['view', 'input'] : ['read', 'full'], now = Date.now } = {}) {
  const owner = person()
  const admin = person()
  const guest = person()
  const other = person()
  const hostKey = person()
  const server = owner.pubkey + ':srv'
  const session = 'a'.repeat(64)
  const seconds = (offset = 0) => Math.floor(now() / 1000) + offset
  const event = (who, d, content, { at = 0, exp, tags = [] } = {}) =>
    sign(who.secret, {
      createdAt: seconds(at),
      tags: [['d', d], ['s', server], ['r', session], ...(exp ? [['expiration', String(exp)]] : []), ...tags],
      content
    })

  const roles = (admins = [admin.pubkey], at = -100) => event(owner, 'zellous-roles:' + server, { admins, mods: [] }, { at })

  const delegation = {
    owner: owner.pubkey, host: hostKey.pubkey, session, cap, port, server, channel: 'general', scopes,
    admins: [admin.pubkey], relays: ['ws://127.0.0.1:1', 'ws://127.0.0.1:2', 'ws://127.0.0.1:3'], label: 'test', exp: seconds(3600), createdAt: seconds(-10)
  }

  const grant = (author, target, scope, { at = 0, exp = seconds(600), revoked = false, ...extra } = {}) => {
    const grantee = target.user ?? (target.role ? 'role.' + target.role : 'server')
    return event(author, dTag.grant(session, grantee), {
      v: 1, cap, scope, target, host: hostKey.pubkey, session, exp, nonce: 'n' + Math.random(), revoked, ...(port ? { port } : {}), ...extra
    }, { at, exp })
  }

  const adminRevoke = (author, grantee, { at = 0, revoked = true } = {}) => event(author, dTag.revoke(session, grantee), { kind: 'kick', revoked }, { at })

  const ban = (author, subject) => event(author, 'zellous-ban:' + server + ':' + subject, { banned: true })

  const guestSession = (who = guest, { key = person(), exp = seconds(3600), revoked = false, at = 0, of = session } = {}) => ({
    key,
    event: sign(who.secret, { createdAt: seconds(at), tags: [['d', dTag.guest(of, key.pubkey)], ['s', server], ['r', of], ['expiration', String(exp)]], content: { exp, revoked } })
  })

  const answer = (pass, challenge, peerKey, { host = hostKey.pubkey, at = 0, key = pass.key, of = session } = {}) => JSON.stringify({
    delegation: pass.event,
    answer: sign(key.secret, { kind: CHALLENGE_KIND, createdAt: seconds(at), tags: [['challenge', challenge.nonce], ['p', host], ['r', of]], content: peerKey })
  })

  return { owner, admin, guest, other, hostKey, server, session, delegation, seconds, event, roles, grant, adminRevoke, ban, guestSession, answer, verifyEvent, policy, KIND, AUDIT_KIND }
}

export function fakeRelays(initial = []) {
  const events = new Map()
  const listeners = new Set()
  const published = []
  const set = {
    size: 3,
    answering: 3,
    published,
    events: () => [...events.values()],
    add(event) {
      if (events.has(event.id)) return
      events.set(event.id, event)
      for (const listener of listeners) listener(event)
    },
    listen(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    probe: async () => set.answering,
    lookup: async () => set.answering,
    publish: (event) => published.push(event),
    close() {}
  }
  for (const event of initial) set.add(event)
  return set
}

export function fakeSurface() {
  const members = new Map()
  const log = []
  return {
    members,
    log,
    join(peerKey, details) {
      members.set(peerKey, { ...details })
      log.push(['join', peerKey, details.scope])
      return true
    },
    setScope(peerKey, scope) {
      members.get(peerKey).scope = scope
      log.push(['scope', peerKey, scope])
    },
    leave(peerKey, reason) {
      members.delete(peerKey)
      log.push(['leave', peerKey, reason])
      return {}
    },
    watchers(peerKey, view) {
      if (members.has(peerKey)) members.get(peerKey).view = view
    }
  }
}

export const connections = (net) => net.relays.map((relay) => relay.wss.clients.size)

export async function crowd(t, net, host, count) {
  let presence = null
  await until(() => (presence = net.relays[0].events.find((event) => event.pubkey === host && event.tags.some((tag) => tag[0] === 'room'))), 'the presence of the host')
  const socket = new WebSocket(net.urls[0])
  await new Promise((resolve) => socket.once('open', resolve))
  t.after(() => socket.terminate())
  const tag = (name) => presence.tags.find((one) => one[0] === name)[1]
  const keys = new Set()
  for (let n = 0; n < count; n += 1) {
    let secret = generateSecretKey()
    while (getPublicKey(secret) > host) secret = generateSecretKey()
    keys.add(getPublicKey(secret))
    const content = JSON.stringify({ action: 'join', name: 'guest', room: tag('room'), ts: Date.now(), since: Date.now() })
    socket.send(JSON.stringify(['EVENT', finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', tag('d')], ['action', 'join'], ['room', tag('room')], ['ns', tag('ns')]], content }, secret)]))
  }
  await until(() => net.relays[0].events.some((event) => event.pubkey === host && event.tags.some((one) => one[0] === 'p' && keys.has(one[1]))), 'the host to try the strangers', 20000)
}

const SEALED_FORMS = new Set(['nip44', 'nip44-stay'])

export function signalling(net) {
  const signals = net.relays.flatMap((relay) => relay.events).filter((event) => event.tags.some((tag) => tag[0] === 'd' && tag[1].startsWith('wireweave-data-rtc:')))
  return {
    senders: new Set(signals.map((event) => event.pubkey)).size,
    clear: signals.filter((event) => !SEALED_FORMS.has(JSON.parse(event.content).enc) || event.content.includes('candidate:')).length
  }
}

export async function startRelays(count = 3) {
  const relays = Array.from({ length: count }, () => new EphemeralRelay({ WebSocketServer, verifyEvent }))
  await Promise.all(relays.map((relay) => new Promise((resolve) => (relay.wss.address() ? resolve() : relay.wss.once('listening', resolve)))))
  return {
    relays,
    urls: relays.map((relay) => relay.url),
    close() {
      for (const relay of relays) {
        for (const socket of relay.wss.clients) socket.terminate()
        relay.wss.close()
      }
    }
  }
}
