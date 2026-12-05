import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { presenceMessage, proofMessage } from './invite.js'
import { ROLES } from './session.js'

const NAME = /^[a-z0-9_-]{1,32}$/i

export function parseGrant(text) {
  const [name, role = ROLES.view, ...rest] = String(text).split(':')
  if (rest.length || !NAME.test(name) || !Object.values(ROLES).includes(role)) {
    throw new Error(`invalid invite "${text}": expected <name> or <name>:view or <name>:input`)
  }
  return { name, role }
}

export function defaultGrants({ input = false, extra = [] } = {}) {
  return [{ name: 'view', role: ROLES.view }, ...(input ? [{ name: 'input', role: ROLES.input }] : []), ...extra]
}

export function createAccess({ master, grants = defaultGrants() }) {
  const invites = new Map()
  for (const { name, role } of grants) {
    if (invites.has(name)) throw new Error('duplicate invite name: ' + name)
    const seed = createHash('sha256').update(['sharesies-invite', role, name, master].join(':')).digest('hex')
    invites.set(name, { name, role, seed, revoked: false })
  }
  const live = () => [...invites.values()].filter((i) => !i.revoked)
  const signer = (message, proof) => {
    const given = Buffer.from(String(proof))
    return live().find((invite) => {
      const expected = Buffer.from(createHmac('sha256', invite.seed).update(message).digest('hex'))
      return expected.length === given.length && timingSafeEqual(expected, given)
    }) || null
  }

  return {
    invites: () => [...invites.values()],
    live,
    allowsInput: [...invites.values()].some((i) => i.role === ROLES.input),
    revoke(name) {
      const invite = invites.get(name)
      if (!invite || invite.revoked) return false
      invite.revoked = true
      return true
    },
    matchProof: (proof, hostKey, guestKey) => signer(proofMessage(hostKey, guestKey), proof),
    matchPresence: (proof, hostKey, guestKey) => signer(presenceMessage(hostKey, guestKey), proof)
  }
}
