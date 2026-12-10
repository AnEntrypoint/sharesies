import { nip44 } from 'nostr-tools'
import { policy } from 'wireweave'
import { AUDIT_KIND, sign } from '../pairing/events.js'

const PER_MINUTE = 6
const MAX_READERS = 32

export const auditReaders = (state) => [state.owner, ...[...state.members.keys()].filter((p) => p !== state.owner && policy.bitsOf(state, p).has('view-audit')).sort()].slice(0, MAX_READERS)

export function createBotAudit({ key, server, state, publish, now = Date.now }) {
  let written = []
  const counts = { 'bot-refused': 0, 'bot-limited': 0 }

  function record(type, count) {
    written = written.filter((at) => now() - at < 60000)
    if (written.length >= PER_MINUTE) return false
    const plain = JSON.stringify({ zellous: 'audit', v: 1, type, at: Math.floor(now() / 1000), ...(count ? { count } : {}) })
    const to = {}
    for (const reader of auditReaders(state())) {
      try {
        to[reader] = nip44.encrypt(plain, nip44.getConversationKey(key, reader))
      } catch {}
    }
    publish(sign(key, { kind: AUDIT_KIND, createdAt: Math.floor(now() / 1000), tags: [['s', server]], content: { zellous: 'audit', v: 1, to } }))
    written.push(now())
    return true
  }

  return {
    record,
    count(type) {
      counts[type] += 1
    },
    flush() {
      for (const [type, count] of Object.entries(counts)) {
        if (count && record(type, count)) counts[type] = 0
      }
    }
  }
}
