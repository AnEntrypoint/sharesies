import { PROBE_MS, auditReaders, decide, delegationState, filters, health, policyState, quorum } from 'wireweave/capabilities'
import { rolesOf } from 'wireweave/policy'
import { CAPS, createVerifier } from './events.js'
import { checkChallengeAnswer, createChallenge, guestStillValid, openClaim } from './handshake.js'
import { createSharedAudit } from './audit.js'
import { silentAudit } from '../audit.js'
import { TokenBucket } from '../limits.js'

export const EVALUATE_MS = 5000
const MAX_PROMPTS_PER_SUBJECT = 3
const PROMPT_WINDOW_MS = 3600000
const DENIALS_PER_SECOND = 0.2
const DENIAL_BURST = 20

export function createZellousHost({ delegation, sessionKey, relays, surface, sandbox = null, confirm = null, localAudit = silentAudit, now = Date.now, evaluateMs = EVALUATE_MS, probeMs = PROBE_MS, probeTimeoutMs = 5000, checkSignature, onEnd = () => {} }) {
  const cap = CAPS[delegation.cap]
  const challenges = new Map()
  const guests = new Map()
  const consent = new Map()
  const prompts = new Map()
  const blocked = new Set()
  let lastGoodRead = null
  let state = 'closed'
  let ended = null
  let asking = false
  let probing = null
  let queued = false
  const timers = []

  const verify = createVerifier(checkSignature)
  const at = () => ({ delegation, now: now(), verify })
  const options = { now, verify }
  const shared = createSharedAudit({
    sessionKey,
    delegation,
    now,
    readers: () => auditReaders({ events: relays.events(), ...at() }),
    publish: (event) => relays.publish(event)
  })

  const denials = new TokenBucket(DENIALS_PER_SECOND, DENIAL_BURST, now)
  const record = (type, fields = {}) => {
    if (type === 'denied' && !denials.take()) return
    localAudit.record('zellous-' + type, fields)
    shared.record(type, fields)
  }

  const currentHealth = () => health({ lastGoodRead, now: now() })

  async function probe() {
    if (probing) {
      queued = true
      return probing
    }
    const watched = [...guests.values()].map((g) => g.guest)
    probing = relays.probe(filters({ events: relays.events(), guests: watched, ...at() }), probeTimeoutMs).then((answered) => {
      if (answered >= quorum(relays.size)) lastGoodRead = now()
      probing = null
      evaluate()
      if (queued && !ended) {
        queued = false
        return probe()
      }
    })
    return probing
  }

  const watchers = () => [...guests.values()].filter((g) => g.scope).map((g) => ({ pubkey: g.guest.subject, scope: g.scope }))

  function announce() {
    const list = watchers()
    for (const [peerKey, g] of guests) {
      if (!g.scope) continue
      const view = { watchers: list, you: { scope: g.scope, until: g.until }, state, reason: g.note || '', ...(sandbox ? { sandbox } : {}) }
      const text = JSON.stringify(view)
      if (text === g.told) continue
      g.told = text
      surface.watchers(peerKey, view)
    }
  }

  function leave(peerKey, reason) {
    const g = guests.get(peerKey)
    if (!g) return
    clearTimeout(g.deadline)
    guests.delete(peerKey)
    const counts = surface.leave(peerKey, reason) || {}
    record('leave', { subject: g.guest.subject, ...counts })
  }

  function drop(peerKey, reason) {
    const g = guests.get(peerKey)
    if (!g) return
    record(g.scope ? 'revoke' : 'denied', { subject: g.guest.subject, reason })
    leave(peerKey, reason)
    announce()
  }

  function mayAsk(subject) {
    const at = now()
    const recent = (prompts.get(subject) || []).filter((t) => at - t < PROMPT_WINDOW_MS)
    prompts.set(subject, recent)
    if (recent.length >= MAX_PROMPTS_PER_SUBJECT) return false
    recent.push(at)
    return true
  }

  function askFor(subject, grant) {
    const known = consent.get(subject)
    if (known === true) return true
    if (!confirm || asking || known === false || known === grant.event.id || !mayAsk(subject)) return false
    asking = true
    Promise.resolve(confirm({ subject, scope: grant.scope, cap: delegation.cap }))
      .catch(() => false)
      .then((yes) => {
        asking = false
        consent.set(subject, yes === true ? true : grant.event.id)
        if (!yes) record('denied', { subject, reason: 'refused at the host' })
        evaluate()
      })
    return false
  }

  function judge(g, events) {
    if (blocked.has(g.guest.subject)) return { scope: null, reason: 'removed by the host' }
    if (!guestStillValid(events, g.guest, delegation.session, options)) return { scope: null, reason: 'your session key was revoked or expired' }
    const access = decide({ events, subject: g.guest.subject, guest: g.guest, ...at() })
    if (!access.scope) return access
    let scope = access.scope
    let note = ''
    if (scope === cap.strong && state !== 'full') {
      scope = cap.weak
      note = 'moderation data is stale, you are read only'
    } else if (scope === cap.strong && !askFor(g.guest.subject, access.grant)) {
      scope = cap.weak
      note = 'waiting for the sharer to confirm at the host'
    }
    if (!delegation.scopes.includes(scope)) return { scope: null, reason: 'no grant' }
    return { ...access, scope, note, reserved: access.grant.scope === cap.strong || runsTheServer(g.guest.subject, events) }
  }

  function runsTheServer(subject, events) {
    if (subject === delegation.owner) return true
    const state = policyState({ events, ...at() })
    return subject === state.owner || rolesOf(state, subject).some((r) => r.id === 'admin')
  }

  const mayStillCome = (guest) => {
    if (ended || blocked.has(guest.subject) || currentHealth() === 'closed') return false
    const events = relays.events()
    return guestStillValid(events, guest, delegation.session, options) && !!decide({ events, subject: guest.subject, guest, ...at() }).scope
  }

  function apply(peerKey, g, verdict) {
    if (!verdict.scope) return drop(peerKey, verdict.reason)
    if (g.until !== verdict.until) {
      clearTimeout(g.deadline)
      g.deadline = setTimeout(evaluate, Math.max(0, verdict.until * 1000 - now()) + 50)
      g.deadline.unref?.()
    }
    g.until = verdict.until
    g.note = verdict.note
    if (g.scope === verdict.scope) return
    const first = !g.scope
    g.scope = verdict.scope
    if (first) {
      if (!surface.join(peerKey, { subject: g.guest.subject, scope: g.scope, reserved: verdict.reserved })) {
        clearTimeout(g.deadline)
        guests.delete(peerKey)
        return
      }
      record('grant-used', { subject: g.guest.subject, scope: g.scope, granter: verdict.grant.author })
      record('join', { subject: g.guest.subject, scope: g.scope })
    } else surface.setScope(peerKey, g.scope)
    if (g.scope === cap.strong) record('input-enabled', { subject: g.guest.subject })
  }

  function evaluate() {
    if (ended) return
    const events = relays.events()
    const alive = delegationState({ events, ...at() })
    if (!alive.live) return end(alive.reason)
    state = currentHealth()
    for (const [peerKey, g] of [...guests]) {
      if (state === 'closed') drop(peerKey, 'the host lost contact with the relays')
      else apply(peerKey, g, judge(g, events))
    }
    announce()
  }

  function end(reason, { panic = false } = {}) {
    if (ended) return
    ended = reason
    for (const timer of timers) clearInterval(timer)
    unlisten()
    if (panic) record('panic')
    for (const peerKey of [...guests.keys()]) leave(peerKey, reason)
    challenges.clear()
    record('share-end', { reason })
    onEnd(reason)
  }

  let pendingEvaluate = null
  const unlisten = relays.listen(() => {
    pendingEvaluate ??= setImmediate(() => {
      pendingEvaluate = null
      evaluate()
    })
  })

  return {
    delegation,
    health: () => state,
    guests: () => [...guests].map(([peerKey, g]) => ({ peerKey, subject: g.guest.subject, scope: g.scope, until: g.until })),
    ended: () => ended,
    async start() {
      await probe()
      await probe()
      record('share-start', { cap: delegation.cap, label: delegation.label, port: delegation.port, scopes: delegation.scopes })
      timers.push(setInterval(evaluate, evaluateMs), setInterval(probe, probeMs))
      for (const timer of timers) timer.unref?.()
    },
    probe,
    evaluate,
    claimed(peerKey, claim) {
      const guest = openClaim(claim, { secretKey: sessionKey, session: delegation.session, key: peerKey, now, verify })
      return guest && { subject: guest.subject, live: () => mayStillCome(guest) }
    },
    challenge(peerKey) {
      const challenge = createChallenge(delegation.session)
      challenges.set(peerKey, challenge)
      return challenge
    },
    answer(peerKey, text) {
      const challenge = challenges.get(peerKey)
      challenges.delete(peerKey)
      if (ended || !challenge) return { ok: false, reason: ended || 'no challenge is open' }
      const checked = checkChallengeAnswer(text, { challenge, host: delegation.host, peerKey, now })
      if (!checked.guest) return { ok: false, reason: checked.reason }
      const g = { guest: checked.guest, scope: null, until: null, note: '', told: '' }
      state = currentHealth()
      const verdict = state === 'closed' ? { scope: null, reason: 'the host lost contact with the relays' } : judge(g, relays.events())
      if (!verdict.scope) {
        record('denied', { subject: g.guest.subject, reason: verdict.reason })
        return { ok: false, reason: verdict.reason }
      }
      guests.set(peerKey, g)
      relays.add(checked.delegationEvent)
      apply(peerKey, g, verdict)
      announce()
      probe()
      return { ok: guests.has(peerKey), reason: 'session full' }
    },
    permits(peerKey, { strong = false } = {}) {
      const g = guests.get(peerKey)
      if (!g?.scope || ended) return false
      const expired = g.until <= Math.floor(now() / 1000)
      if (!expired && strong && g.scope !== cap.strong) return false
      if (expired || (strong && currentHealth() !== 'full')) {
        evaluate()
        return false
      }
      return true
    },
    gone(peerKey) {
      challenges.delete(peerKey)
      leave(peerKey, 'disconnected')
      announce()
    },
    kick(peerKey, reason = 'kicked by the host') {
      const g = guests.get(peerKey)
      if (!g) return false
      blocked.add(g.guest.subject)
      drop(peerKey, reason)
      return true
    },
    readOnly(peerKey) {
      const g = guests.get(peerKey)
      if (!g) return false
      consent.set(g.guest.subject, false)
      evaluate()
      return true
    },
    panic: () => end('panic', { panic: true }),
    record,
    end
  }
}
