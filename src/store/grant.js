import { createHash } from 'node:crypto'
import { policy } from 'wireweave'
import { KIND } from '../pairing/events.js'
import { PRIVATE_SHAPE } from '../bot/policy.js'

export const storeAddress = (server, store) => 'zellous-store:' + server + ':' + store
export const storeGrantFilter = (store) => ({ kinds: [KIND], '#r': [store], '#t': [policy.STORE_TAG], limit: 50 })
export const filesFilter = (server, channel) => ({ kinds: [KIND], '#t': [createHash('sha256').update('zellous-files:' + server + ':' + channel).digest('hex')], limit: 500 })

export const runsServer = (state, pubkey) => pubkey === state.owner || (!state.banned.has(pubkey) && policy.rolesOf(state, pubkey).some((r) => r.id === 'admin'))

function whyNone(state, store, admin, now) {
  if (state.banned.has(store)) return 'the store is banned'
  const held = state.stores.get(store)
  if (!policy.decide({ state, subject: admin, permission: 'cap-host:store', now }).allow) return 'the admin who paired may no longer run a store'
  if (!held) return 'no grant'
  if (held.removed) return 'the store was removed'
  if (held.exp <= Math.floor(now / 1000)) return 'the grant expired'
  return 'no grant from the admin who paired'
}

export function readStoreGrant({ store, admin, state, now }) {
  const grant = policy.storeGrant(state, store, { issuer: admin, now })
  const channels = grant?.channels.filter((channel) => !PRIVATE_SHAPE.test(channel)) ?? []
  return channels.length ? { grant: { ...grant, channels }, reason: 'ok' } : { grant: null, reason: whyNone(state, store, admin, now) }
}
