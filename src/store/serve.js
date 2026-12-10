import { checkChallengeAnswer, createChallenge, guestStillValid, openClaim } from '../pairing/handshake.js'
import { CHUNK_BYTES, encodeMessage, readMessage } from '../forward/messages.js'
import { TokenBucket } from '../limits.js'
import { recordKey } from './removal.js'
import { HOST } from './disk.js'

export const STORE_LIMITS = Object.freeze({
  requestsPerMinute: 30,
  bytesPerPersonPerMinute: 100 * 1024 * 1024,
  bytesPerMinute: 500 * 1024 * 1024,
  maxBuffered: 1024 * 1024,
  idleUploadMs: 60000
})
const MAX_REMEMBERED = 10000
const HEX64 = /^[0-9a-f]{64}$/
const HEX32 = /^[0-9a-f]{32}$/
const UNAVAILABLE = 'not available'

const SHAPES = {
  deposit: ['id', 'channel', 'file', 'sha256', 'size'],
  fetch: ['id', 'channel', 'sha256'],
  body: ['id'],
  end: ['id'],
  abort: ['id']
}

export function parseRequest(payload) {
  const message = readMessage(payload)
  const header = message?.header
  const fields = header && typeof header.t === 'string' && Object.hasOwn(SHAPES, header.t) ? SHAPES[header.t] : null
  if (!fields || Object.keys(header).some((k) => k !== 't' && !fields.includes(k))) return null
  if (!Number.isSafeInteger(header.id) || header.id < 1) return null
  if (fields.includes('channel') && (typeof header.channel !== 'string' || !header.channel || header.channel.length > 200)) return null
  if (fields.includes('sha256') && !HEX64.test(header.sha256 ?? '')) return null
  if (fields.includes('file') && !HEX32.test(header.file ?? '')) return null
  if (fields.includes('size') && !(Number.isSafeInteger(header.size) && header.size >= 0)) return null
  if (message.bytes.length > (header.t === 'body' ? CHUNK_BYTES : 0)) return null
  return message
}

function minute(limit, now) {
  let spent = []
  return (amount) => {
    spent = spent.filter((s) => now() - s.at < 60000)
    if (spent.reduce((sum, s) => sum + s.amount, 0) + amount > limit) return false
    spent.push({ at: now(), amount })
    return true
  }
}

export function createStoreHost({ policy, disk, audit, hostKey, secretKey, settings = () => ({}), limits = STORE_LIMITS, now = Date.now, send, backlog = () => 0, drop, relayAdd = () => {}, onFault = () => {} }) {
  const challenges = new Map()
  const guests = new Map()
  const people = new Map()
  const everyone = minute(limits.bytesPerMinute, now)

  const person = (subject) => {
    let held = people.get(subject)
    if (!held) {
      held = { requests: new TokenBucket(limits.requestsPerMinute / 60, limits.requestsPerMinute, now), bytes: minute(limits.bytesPerPersonPerMinute, now), fetching: false }
      people.set(subject, held)
      if (people.size > MAX_REMEMBERED) people.delete(people.keys().next().value)
    }
    return held
  }

  const reply = (peerKey, header, bytes) => send(peerKey, encodeMessage(header, bytes))
  const refuse = (peerKey, id, reason) => {
    audit.refused()
    reply(peerKey, { t: 'refused', id, reason })
  }

  const mayCome = (subject) => (policy.grant()?.channels ?? []).some((channel) => policy.view(subject, channel))
  const stillIn = (g) => guestStillValid(policy.events(), g.guest, policy.store, { now, verify: policy.verify }) && mayCome(g.guest.subject)
  const whyOut = () => (policy.health() === 'closed' ? 'the store lost contact with the relays' : 'your access ended')

  function stopUpload(g, id, reason, peerKey) {
    const upload = g.uploads.get(id)
    if (!upload) return
    clearTimeout(upload.timer)
    g.uploads.delete(id)
    upload.reservation.abort()
    if (reason) refuse(peerKey, id, reason)
  }

  function leave(peerKey) {
    challenges.delete(peerKey)
    const g = guests.get(peerKey)
    if (!g) return
    for (const id of [...g.uploads.keys()]) stopUpload(g, id)
    for (const transfer of g.fetches.values()) transfer.stopped = true
    guests.delete(peerKey)
  }

  const out = (peerKey, reason) => {
    leave(peerKey)
    drop(peerKey, reason)
  }

  const idle = (peerKey, g, id) => {
    const timer = setTimeout(() => stopUpload(g, id, 'the upload stopped arriving', peerKey), limits.idleUploadMs)
    timer.unref?.()
    return timer
  }

  async function deposit(peerKey, g, { id, channel, file, sha256, size }) {
    const subject = g.guest.subject
    const grant = policy.grant()
    if (!policy.mayDeposit(subject, channel)) return refuse(peerKey, id, 'you may not add files to this store')
    const record = (await policy.records(channel)).flatMap((f) => [f, ...f.versions]).find((f) => f.author === subject && f.id === file && f.sha256 === sha256 && f.size === size)
    if (guests.get(peerKey) !== g) return
    if (!record) return refuse(peerKey, id, 'post the file in the channel first')
    const { approve, quarantine } = settings()
    if (approve && !disk.index().approved.includes(subject)) {
      disk.change((i) => { if (!i.waiting.includes(subject) && i.waiting.length < MAX_REMEMBERED) i.waiting.push(subject) })
      return refuse(peerKey, id, 'waiting for the admin to approve you at the store')
    }
    if (g.uploads.has(id)) return refuse(peerKey, id, 'that number is in use')
    const reservation = disk.reserve({ hash: sha256, size, by: subject, key: recordKey(channel, subject, file), limits: grant, quarantine })
    if (reservation.refused) return refuse(peerKey, id, reservation.refused)
    g.uploads.set(id, { reservation, channel, sha256, size, timer: idle(peerKey, g, id) })
    reply(peerKey, { t: 'accept', id })
  }

  function body(peerKey, g, { id }, bytes) {
    const upload = g.uploads.get(id)
    if (!upload) return
    if (!person(g.guest.subject).bytes(bytes.length) || !everyone(bytes.length)) return stopUpload(g, id, 'too much in a minute; try again later', peerKey)
    clearTimeout(upload.timer)
    upload.timer = idle(peerKey, g, id)
    if (!upload.reservation.write(bytes)) stopUpload(g, id, 'more bytes than the record says', peerKey)
  }

  function end(peerKey, g, { id }) {
    const upload = g.uploads.get(id)
    if (!upload) return
    if (!policy.mayDeposit(g.guest.subject, upload.channel)) return stopUpload(g, id, 'you may not add files to this store', peerKey)
    clearTimeout(upload.timer)
    g.uploads.delete(id)
    const kept = upload.reservation.finish()
    if (kept.refused) return refuse(peerKey, id, kept.refused)
    audit.deposited({ sha256: upload.sha256, size: upload.size, subject: g.guest.subject })
    reply(peerKey, { t: 'done', id, held: kept.held })
  }

  async function names(channel, sha256) {
    const records = await policy.records(channel)
    const entry = disk.index().files[sha256]
    if (!entry) return false
    const broughtHere = (v) => entry.keys.includes(recordKey(channel, v.author, v.id)) || (entry.by === HOST && policy.runs(v.author))
    return records.some((f) => [f, ...f.versions].some((v) => v.sha256 === sha256 && broughtHere(v)))
  }

  async function stream(peerKey, g, id, source, transfer) {
    const buffer = Buffer.alloc(CHUNK_BYTES)
    reply(peerKey, { t: 'file', id, size: source.size })
    for (let at = 0; at < source.size;) {
      if (transfer.stopped) return false
      if (backlog(peerKey) > limits.maxBuffered) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        continue
      }
      const got = source.read(buffer, at)
      if (!got) return false
      reply(peerKey, { t: 'body', id }, Buffer.from(buffer.subarray(0, got)))
      at += got
      await new Promise((resolve) => setImmediate(resolve))
    }
    reply(peerKey, { t: 'end', id })
    return true
  }

  async function fetch(peerKey, g, { id, channel, sha256 }) {
    const subject = g.guest.subject
    const held = person(subject)
    if (held.fetching) return refuse(peerKey, id, 'one file at a time')
    held.fetching = true
    const transfer = { channel, sha256, stopped: false }
    let source = null
    try {
      const allowed = policy.view(subject, channel) && await names(channel, sha256)
      if (guests.get(peerKey) !== g) return
      source = allowed ? disk.open(sha256) : null
      if (!source) return refuse(peerKey, id, UNAVAILABLE)
      if (!held.bytes(source.size) || !everyone(source.size)) return refuse(peerKey, id, 'too much in a minute; try again later')
      g.fetches.set(id, transfer)
      if (!await stream(peerKey, g, id, source, transfer) && guests.get(peerKey) === g) refuse(peerKey, id, UNAVAILABLE)
    } finally {
      source?.close()
      g.fetches.delete(id)
      held.fetching = false
    }
  }

  const handlers = { deposit, body, end, abort: (peerKey, g, { id }) => { stopUpload(g, id); const t = g.fetches.get(id); if (t) t.stopped = true } }

  async function evaluate() {
    for (const [peerKey, g] of [...guests]) {
      if (!stillIn(g)) {
        out(peerKey, whyOut())
        continue
      }
      for (const [id, upload] of [...g.uploads]) if (!policy.mayDeposit(g.guest.subject, upload.channel)) stopUpload(g, id, 'you may not add files to this store', peerKey)
      for (const transfer of g.fetches.values()) if (!policy.view(g.guest.subject, transfer.channel) || !await names(transfer.channel, transfer.sha256)) transfer.stopped = true
    }
  }

  return {
    evaluate,
    guests: () => [...guests.values()].map((g) => g.guest),
    claimed(peerKey, claim) {
      const guest = openClaim(claim, { secretKey, session: policy.store, key: peerKey, now, verify: policy.verify })
      return guest && { subject: guest.subject, live: () => policy.health() !== 'closed' && stillIn({ guest }) }
    },
    challenge(peerKey) {
      const challenge = createChallenge(policy.store)
      challenges.set(peerKey, challenge)
      return challenge
    },
    answer(peerKey, text) {
      const challenge = challenges.get(peerKey)
      challenges.delete(peerKey)
      if (!challenge) return { ok: false, reason: 'no challenge is open' }
      const checked = checkChallengeAnswer(text, { challenge, host: hostKey, peerKey, now, verify: policy.verify })
      if (!checked.guest) return { ok: false, reason: checked.reason }
      relayAdd(checked.delegationEvent)
      const g = { guest: checked.guest, uploads: new Map(), fetches: new Map(), queue: Promise.resolve() }
      if (!stillIn(g)) {
        audit.refused()
        return { ok: false, reason: 'you have no access to this store' }
      }
      guests.set(peerKey, g)
      return { ok: true, subject: g.guest.subject }
    },
    permits: (peerKey) => guests.has(peerKey),
    message(peerKey, payload) {
      const g = guests.get(peerKey)
      if (!g) return Promise.resolve()
      const message = parseRequest(payload)
      if (!message) return Promise.resolve()
      const { header, bytes } = message
      if (!stillIn(g)) return Promise.resolve(out(peerKey, whyOut()))
      const starts = header.t === 'deposit' || header.t === 'fetch'
      if (starts && !person(g.guest.subject).requests.take()) return Promise.resolve(refuse(peerKey, header.id, 'too many requests; try again later'))
      const failed = (err) => {
        onFault(header.t, err?.code ?? err?.name ?? 'error')
        refuse(peerKey, header.id, 'the store could not do that; whoever runs it can see why')
      }
      if (header.t === 'fetch') return fetch(peerKey, g, header).catch(failed)
      g.queue = g.queue.then(() => (guests.get(peerKey) === g ? handlers[header.t](peerKey, g, header, bytes) : null)).catch(failed)
      return g.queue
    },
    gone: leave,
    close() {
      for (const peerKey of [...guests.keys()]) leave(peerKey)
    }
  }
}
