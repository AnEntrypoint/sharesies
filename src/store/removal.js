import { HOST } from './disk.js'

export const KEEP_AFTER_REMOVAL_MS = 7 * 86400000
const HEX32 = /^[0-9a-f]{32}$/

export const recordKey = (channel, author, id) => channel + ' ' + author + ' ' + id

const parts = (key) => {
  const [channel, author, id] = key.split(' ')
  return { channel, author, id }
}

export async function standing(policy, channels) {
  const named = new Map()
  for (const channel of channels) {
    for (const head of await policy.records(channel)) {
      for (const file of [head, ...head.versions]) {
        if (!named.has(file.sha256)) named.set(file.sha256, new Set())
        named.get(file.sha256).add(recordKey(channel, file.author, file.id))
      }
    }
  }
  return named
}

function gone(policy, channels, key, hash) {
  const { channel, author, id } = parts(key)
  if (!channels.includes(channel) || !HEX32.test(id)) return false
  if (policy.banned(author)) return true
  const address = 'zellous-file-remove:' + policy.server + ':' + id + ':' + author
  const own = 'zellous-file:' + policy.server + ':' + id
  const events = policy.events().filter((e) => e.kind === 30078 && policy.verify(e))
  const removed = events.some((e) => e.tags.some((t) => t[0] === 'd' && t[1] === address) && (e.pubkey === author || policy.mayRemove(e.pubkey, author, channel)))
  const replaced = events.some((e) => e.pubkey === author && e.tags.some((t) => t[0] === 'd' && t[1] === own) && !e.content.includes(hash))
  return removed || replaced
}

export async function sweep({ policy, disk, now = Date.now, keepMs = KEEP_AFTER_REMOVAL_MS }) {
  const grant = policy.grant()
  if (!grant || policy.health() !== 'full') return []
  const named = await standing(policy, grant.channels)
  const due = []
  disk.change((index) => {
    for (const [hash, entry] of Object.entries(index.files)) {
      const stands = entry.keys.some((key) => named.get(hash)?.has(key))
      if (!stands && entry.by !== HOST && entry.keys.length && entry.keys.every((key) => gone(policy, grant.channels, key, hash))) {
        entry.orphanedAt ??= now()
        if (now() - entry.orphanedAt >= keepMs) due.push(hash)
      } else entry.orphanedAt = null
    }
  })
  return due.map((hash) => ({ hash, size: disk.remove(hash)?.size ?? 0 }))
}
