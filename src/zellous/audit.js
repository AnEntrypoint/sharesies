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

export function createSharedAudit({ sessionKey, delegation, readers, publish, now = Date.now }) {
  const denied = new Map()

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
      const plain = JSON.stringify(body)
      const to = {}
      for (const reader of readers()) {
        try {
          to[reader] = nip44.encrypt(plain, nip44.getConversationKey(sessionKey, reader))
        } catch {}
      }
      const event = sign(sessionKey, {
        kind: AUDIT_KIND,
        createdAt: Math.floor(now() / 1000),
        tags: [['s', delegation.server], ['r', delegation.session]],
        content: { zellous: 'audit', v: 1, to }
      })
      publish(event)
      return event
    }
  }
}
