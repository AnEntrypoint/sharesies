import { nip44 } from 'nostr-tools'
import { AUDIT_KIND, sign } from './events.js'

const FIELDS = {
  'share-start': ['cap', 'label', 'port', 'scopes'],
  'grant-used': ['subject', 'scope', 'granter'],
  join: ['subject', 'scope'],
  leave: ['subject', 'inputs', 'inputBytes', 'requests', 'bytesIn', 'bytesOut'],
  'input-enabled': ['subject'],
  denied: ['subject', 'reason'],
  revoke: ['subject', 'reason'],
  panic: [],
  'share-end': ['reason'],
  requests: ['entries', 'omitted']
}
const DENIED_PER_MINUTE = 6
export const AUDIT_GAP_MS = 10000
export const AUDIT_BATCH_RECORDS = 16
export const AUDIT_BATCH_BYTES = 6000
const AT_ONCE = new Set(['input-enabled', 'panic', 'share-end', 'requests'])

function fold(records) {
  if (records.length === 1) return records[0]
  const subjects = new Set(records.map((r) => r.subject).filter(Boolean))
  return {
    zellous: 'audit',
    v: 1,
    type: 'batch',
    at: records[0].at,
    ...(subjects.size === 1 ? { subject: [...subjects][0] } : {}),
    detail: records.map((r) => r.type).join(', '),
    entries: records.map(({ zellous, v, ...record }) => record)
  }
}

export function createSharedAudit({ sessionKey, delegation, readers, publish, now = Date.now, gapMs = AUDIT_GAP_MS }) {
  const denied = new Map()
  const waiting = []
  let timer = null
  let sentAt = -Infinity

  const size = (records) => Buffer.byteLength(JSON.stringify(records))

  function flush() {
    clearTimeout(timer)
    timer = null
    if (!waiting.length) return null
    const plain = JSON.stringify(fold(waiting.splice(0)))
    const to = {}
    for (const reader of readers()) {
      try {
        to[reader] = nip44.encrypt(plain, nip44.getConversationKey(sessionKey, reader))
      } catch {}
    }
    sentAt = now()
    const event = sign(sessionKey, {
      kind: AUDIT_KIND,
      createdAt: Math.floor(sentAt / 1000),
      tags: [['s', delegation.server], ['r', delegation.session]],
      content: { zellous: 'audit', v: 1, to }
    })
    publish(event)
    return event
  }

  const allowed = (subject) => {
    const at = now()
    const recent = (denied.get(subject) || []).filter((t) => at - t < 60000)
    if (recent.length >= DENIED_PER_MINUTE) return false
    recent.push(at)
    denied.set(subject, recent)
    if (denied.size > 1000) denied.delete(denied.keys().next().value)
    return true
  }

  return {
    record(type, fields = {}) {
      if (!FIELDS[type]) return null
      if (type === 'denied' && !allowed(fields.subject)) return null
      const body = { zellous: 'audit', v: 1, type, at: Math.floor(now() / 1000) }
      for (const name of FIELDS[type]) if (fields[name] !== undefined) body[name] = fields[name]
      if (waiting.length >= AUDIT_BATCH_RECORDS || (waiting.length && size([...waiting, body]) > AUDIT_BATCH_BYTES)) flush()
      waiting.push(body)
      if (AT_ONCE.has(type)) flush()
      else if (!timer) {
        timer = setTimeout(flush, Math.min(gapMs, Math.max(0, sentAt + gapMs - now())))
        timer.unref?.()
      }
      return body
    },
    flush
  }
}
