import { WebSocketServer } from 'ws'
import { verifyEvent } from 'nostr-tools'
import { EphemeralRelay } from 'wireweave/ephemeral-relay'
import { createAccess, defaultGrants } from './access.js'
import { guestName } from './invite.js'
import { LIMITS } from './limits.js'
import { createRtcTransport } from './rtc-node.js'
import { connectToHostOnly } from './rtc-peers.js'
import { attachRtcTransport } from './rtc-server.js'
import { createSharedSession } from './session.js'
import { createHostLink } from '../web/src/host-link.js'
import { createCarryGuest } from '../web/src/carry-guest.js'

export async function until(check, what, ms = 20000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('never happened: ' + what)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const withoutCandidates = (description) => ({ ...description, sdp: String(description.sdp).replace(/^a=candidate:.*\r?\n/gm, '') })

export function blockPath(session, otherKey) {
  const publish = session._publishSignal.bind(session)
  session._publishSignal = (to, type, data, ...rest) => {
    if (to !== otherKey()) return publish(to, type, data, ...rest)
    if (type === 'ice') return Promise.resolve()
    return publish(to, type, type === 'offer' || type === 'answer' ? withoutCandidates({ type, sdp: data.sdp }) : data, ...rest)
  }
  const apply = session._applySignal.bind(session)
  session._applySignal = (from, data) => {
    if (from !== otherKey()) return apply(from, data)
    if (data.type === 'ice') return
    return apply(from, data.type === 'offer' || data.type === 'answer' ? { ...data, data: withoutCandidates(data.data) } : data)
  }
}

function terminal() {
  const typed = []
  const listeners = {}
  const pty = {
    pid: 0,
    on(name, listener) { listeners[name] = listener },
    once(name, listener) { listeners[name] = listener },
    write(data) {
      typed.push(Buffer.from(data).toString())
      listeners.data?.(Buffer.from(data))
    },
    resize() {},
    kill() {}
  }
  return { typed, print: (text) => listeners.data(Buffer.from(text)), factory: async () => pty }
}

export async function carryShare(t, { limits = {}, carry = true, carryLimits } = {}) {
  const relay = new EphemeralRelay({ WebSocketServer, verifyEvent })
  while (!relay.port) await new Promise((resolve) => setTimeout(resolve, 25))
  const app = terminal()
  const shared = createSharedSession({ command: 'app', ptyFactory: app.factory })
  await shared.start()
  const access = createAccess({ master: 'm'.repeat(40), grants: defaultGrants({ input: true }) })
  const rtc = await attachRtcTransport(shared, {
    access,
    identity: { signalingSeed: '7'.repeat(64) },
    relays: [relay.url],
    iceServers: [],
    limits: { ...LIMITS, rtcConnectTimeoutMs: 2000, rtcCooldownMs: 1000, ...limits },
    carry,
    carryLimits
  })
  const guests = []
  t.after(async () => {
    for (const guest of guests) await guest.leave()
    await rtc.close()
    shared.destroy()
    await relay.close?.()
  })
  const room = rtc.roomId

  async function join({ invite = 'input', blocked = false, enabled = true, invited = true } = {}) {
    const { session, relayPool, auth } = await createRtcTransport({ relays: [relay.url], iceServers: [] })
    const seed = access.invites().find((i) => i.name === invite)?.seed ?? access.invites()[0].seed
    const admitted = new Set()
    connectToHostOnly(session, rtc.hostKey, admitted)
    const guest = { key: auth.pubkey, session, screen: '', role: null, lost: 0, notice: null, none: null, through: null, seen: [] }
    if (blocked) {
      blockPath(session, () => rtc.hostKey)
      blockPath(rtc.session, () => auth.pubkey)
    }
    guest.link = createHostLink({
      session,
      invite: { seed, hostKey: rtc.hostKey },
      guestKey: auth.pubkey,
      onRole: (role) => { guest.role = role },
      onOutput: (data) => { guest.screen += Buffer.from(data).toString() },
      onResize() {},
      onExit() {},
      onNotice: (reason) => { guest.notice = reason },
      onLost: () => { guest.lost += 1 }
    })
    guest.passing = createCarryGuest({
      session,
      hostKey: rtc.hostKey,
      admitted,
      enabled,
      onCarried: (carrier) => { guest.through = carrier },
      onNone: (why) => { guest.none = why }
    })
    session.addEventListener('data', (e) => guest.seen.push(Buffer.from(e.detail.data)))
    guest.leave = async () => {
      await session.disconnect().catch(() => {})
      relayPool.disconnect()
    }
    guests.push(guest)
    await session.connect(room, { displayName: invited ? await guestName(seed, rtc.hostKey, auth.pubkey) : 'guest' })
    return guest
  }

  return { relay, app, shared, rtc, access, join, members: () => shared.listClients() }
}
