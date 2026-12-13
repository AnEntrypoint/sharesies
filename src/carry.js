import { FRAME, encodeFrame, decodeText } from './rtc-protocol.js'

export const CARRY_LIMITS = Object.freeze({
  guestsPerCarrier: 2,
  bytesPerSecond: 200000,
  burstBytes: 4000000,
  bufferedBytes: 4000000,
  queueBytes: 1000000,
  attemptMs: 20000
})

const KEY_BYTES = 32
const LABEL = 'sharesies-carry-1'
const PUBLIC_KEY = { name: 'ECDH', namedCurve: 'P-256' }

const encoder = new TextEncoder()
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const bytesOf = (text) => Uint8Array.from(String(text).match(/../g) ?? [], (pair) => parseInt(pair, 16))

export async function throwaway() {
  const { subtle } = globalThis.crypto
  const pair = await subtle.generateKey(PUBLIC_KEY, false, ['deriveBits'])
  const key = hex(new Uint8Array(await subtle.exportKey('raw', pair.publicKey)))
  return {
    key,
    async shared(theirs) {
      const peer = await subtle.importKey('raw', bytesOf(theirs), PUBLIC_KEY, false, [])
      return subtle.deriveBits({ name: 'ECDH', public: peer }, pair.privateKey, 256)
    }
  }
}

export async function carryCipher({ mine, theirs, room, hostKey, guestKey, side }) {
  const { subtle } = globalThis.crypto
  const base = await subtle.importKey('raw', await mine.shared(theirs), 'HKDF', false, ['deriveKey'])
  const keyFor = (towards) => subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(room), info: encoder.encode([LABEL, hostKey, guestKey, towards].join(':')) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const [toGuest, toHost] = await Promise.all([keyFor('to-guest'), keyFor('to-host')])
  const out = { key: side === 'host' ? toGuest : toHost, next: 0 }
  const back = { key: side === 'host' ? toHost : toGuest, next: 0 }
  const params = (count) => {
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setUint32(8, count)
    return { name: 'AES-GCM', iv }
  }
  return {
    async seal(bytes) {
      return new Uint8Array(await subtle.encrypt(params(out.next++), out.key, bytes))
    },
    async open(box) {
      try {
        const plain = new Uint8Array(await subtle.decrypt(params(back.next), back.key, box))
        back.next += 1
        return plain
      } catch {
        return null
      }
    }
  }
}

export function carryFrame(otherKey, box) {
  const payload = new Uint8Array(KEY_BYTES + box.length)
  payload.set(bytesOf(otherKey), 0)
  payload.set(box, KEY_BYTES)
  return encodeFrame(FRAME.CARRY, payload)
}

export const readCarry = (payload) => (payload.length > KEY_BYTES ? { other: hex(payload.subarray(0, KEY_BYTES)), box: payload.subarray(KEY_BYTES) } : null)

export const carryControl = (message) => encodeFrame(FRAME.CARRY_CONTROL, JSON.stringify(message))

export function readControl(payload) {
  try {
    const message = JSON.parse(decodeText(payload))
    return typeof message?.op === 'string' ? message : null
  } catch {
    return null
  }
}

export function interceptSignals(session, { holds, signal }) {
  if (typeof session._applySignal !== 'function' || typeof session._maybeConnect !== 'function' || typeof session._publishSignal !== 'function') {
    throw new Error('this wireweave version cannot carry a connection')
  }
  const apply = session._applySignal.bind(session)
  session._applySignal = (from, data) => {
    if (String(data?.type).startsWith('carry-')) return signal(from, data.type, data.data ?? {})
    return holds(from) ? undefined : apply(from, data)
  }
  const connect = session._maybeConnect.bind(session)
  session._maybeConnect = (peerKey) => (holds(peerKey) ? undefined : connect(peerKey))
}

export function carriedPeer(session, peerKey, { cipher, post, backlog, closed }) {
  let open = true
  let installed = false
  let sending = Promise.resolve()
  let receiving = Promise.resolve()
  const emit = (type, detail) => session.dispatchEvent(new CustomEvent(type, { detail: { peerPubkey: peerKey, unreliable: false, ...detail } }))
  const dc = {
    get readyState() {
      return open ? 'open' : 'closed'
    },
    get bufferedAmount() {
      return backlog()
    },
    send(bytes) {
      if (!open) return
      sending = sending.then(() => cipher.seal(bytes)).then(post).catch(() => {})
    },
    close() {
      if (!open) return
      open = false
      if (installed) emit('peer-close')
      sending.then(closed)
    }
  }
  const peer = { dc, pc: { connectionState: 'connected', close() {} }, pendingCandidates: [], carried: true }

  const install = () => {
    const old = session.peers.get(peerKey)
    if (old) {
      for (const channel of [old.dc, old.dcUnreliable]) {
        if (channel) channel.onopen = channel.onclose = channel.onmessage = channel.onerror = null
      }
      session._closePeer(peerKey)
    }
    session._cancelReconnect(peerKey)
    session.peers.set(peerKey, peer)
    installed = true
    emit('peer-open')
  }

  return {
    send: (bytes) => dc.send(bytes),
    sent: () => sending,
    received: () => receiving,
    install,
    close() {
      if (installed && session.peers.get(peerKey) === peer) session._closePeer(peerKey)
      else dc.close()
    },
    receive(box) {
      receiving = receiving.then(async () => {
        if (!open) return
        const data = await cipher.open(box)
        if (!open) return
        if (!data) return this.close()
        if (!installed) install()
        if (data.length) emit('data', { data })
      }).catch(() => {})
    }
  }
}
