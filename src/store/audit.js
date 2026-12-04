import { nip44 } from 'nostr-tools'
import { AUDIT_KIND, sign } from '../zellous/events.js'
import { auditReaders } from '../bot/audit.js'

const PER_MINUTE = 6
const PER_EVENT = 40
const HELD = 2000

export function createStoreAudit({ key, server, state, publish, local, now = Date.now }) {
  const waiting = { 'store-deposit': [], 'store-delete': [] }
  let refused = 0
  let written = []

  function send(type, fields) {
    written = written.filter((at) => now() - at < 60000)
    if (written.length >= PER_MINUTE) return false
    const plain = JSON.stringify({ zellous: 'audit', v: 1, type, at: Math.floor(now() / 1000), ...fields })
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

  const note = (type, entry) => {
    local.record(type, entry)
    if (waiting[type].length < HELD) waiting[type].push(entry)
  }

  return {
    deposited: ({ sha256, size, subject }) => note('store-deposit', { sha256, size, subject }),
    deleted: ({ sha256, size }) => note('store-delete', { sha256, size }),
    refused() {
      refused += 1
    },
    flush() {
      for (const [type, entries] of Object.entries(waiting)) {
        while (entries.length && send(type, { entries: entries.slice(0, PER_EVENT) })) entries.splice(0, PER_EVENT)
      }
      if (refused && send('store-refused', { count: refused })) refused = 0
    },
    started: () => send('store-started', {})
  }
}
