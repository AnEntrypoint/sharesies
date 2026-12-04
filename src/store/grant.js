import { createHash } from 'node:crypto'
import { MAX_FILE_BYTES, policy } from 'wireweave'
import { HEX64, KIND, SKEW_S, contentOf, newestPer, tagOf, verified } from '../zellous/events.js'
import { PRIVATE_SHAPE } from '../bot/policy.js'

export const STORE_TAG = 'zellous-store'
export const STORE_MAX_S = 180 * 86400
export const MAX_CHANNELS = 20
export const MAX_TOTAL_BYTES = 2 ** 40
const MAX_LISTED = 32

export const storeAddress = (server, store) => 'zellous-store:' + server + ':' + store
export const storeGrantFilter = (store) => ({ kinds: [KIND], '#r': [store], '#t': [STORE_TAG], limit: 50 })
export const filesFilter = (server, channel) => ({ kinds: [KIND], '#t': [createHash('sha256').update('zellous-files:' + server + ':' + channel).digest('hex')], limit: 500 })

const count = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const listOf = (value, shape) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string' && shape.test(v)).slice(0, MAX_LISTED) : [])

export const runsServer = (state, pubkey) => pubkey === state.owner || (!state.banned.has(pubkey) && policy.rolesOf(state, pubkey).some((r) => r.id === 'admin'))

function terms(body, made) {
  if (body?.v !== 1 || body.cap !== 'store' || typeof body.revoked !== 'boolean') return null
  const channels = Array.isArray(body.channels) ? [...new Set(body.channels.filter((c) => typeof c === 'string' && c && c.length <= 200 && !PRIVATE_SHAPE.test(c)))] : []
  const scopes = Array.isArray(body.scopes) ? body.scopes.join() : ''
  if (!channels.length || channels.length > MAX_CHANNELS || (scopes !== 'read' && scopes !== 'read,deposit')) return null
  if (!count(body.total, 0, MAX_TOTAL_BYTES) || !count(body.perFile, 1, MAX_FILE_BYTES) || !count(body.perPerson, 0, MAX_TOTAL_BYTES)) return null
  if (!Number.isInteger(body.exp) || body.exp > made + STORE_MAX_S + 60) return null
  const who = body.deposit ?? {}
  return {
    channels, mayDeposit: scopes === 'read,deposit', total: body.total, perFile: body.perFile, perPerson: body.perPerson, exp: body.exp, revoked: body.revoked,
    deposit: { server: who.server === true, roles: listOf(who.roles, /^[a-z0-9-]{1,32}$/), users: listOf(who.users, HEX64) }
  }
}

export function readStoreGrant({ events, server, store, admin, state, now, verify }) {
  const address = storeAddress(server, store)
  const seconds = Math.floor(now / 1000)
  const mine = events.filter((e) => e.kind === KIND && e.pubkey === admin && tagOf(e, 'd') === address && tagOf(e, 's') === server && tagOf(e, 'r') === store && e.created_at <= seconds + SKEW_S && verified(e, verify))
  const latest = newestPer(mine, () => address)[0]
  if (!latest) return { grant: null, reason: 'no grant' }
  const grant = terms(contentOf(latest), latest.created_at)
  if (!grant) return { grant: null, reason: 'the grant cannot be read' }
  if (grant.revoked) return { grant: null, reason: 'the store was removed' }
  if (grant.exp <= seconds) return { grant: null, reason: 'the grant expired' }
  if (!runsServer(state, admin)) return { grant: null, reason: 'the admin who paired no longer runs this server' }
  if (state.banned.has(store)) return { grant: null, reason: 'the store is banned' }
  return { grant, reason: 'ok' }
}

export const namedDepositor = (grant, state, subject) =>
  grant.deposit.server || grant.deposit.users.includes(subject) || grant.deposit.roles.some((role) => (state.members.get(subject) || []).includes(role))
