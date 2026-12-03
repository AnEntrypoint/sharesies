import { FRAME, encodeFrame } from '../rtc-protocol.js'

export function createTerminalSurface({ shared, dataSession, wired }) {
  const memberOf = (peerKey) => {
    const client = wired.clients.get(peerKey)
    return client && shared.listClients().find((c) => c.client === client.id)
  }
  return {
    join: (peerKey, { subject, scope }) => wired.admit(peerKey, { name: subject, role: scope }),
    setScope(peerKey, scope) {
      const client = wired.clients.get(peerKey)
      if (client) shared.setRole(client.id, scope)
    },
    leave(peerKey, reason) {
      const member = memberOf(peerKey)
      const counts = member ? { inputs: member.inputs, inputBytes: member.inputBytes } : {}
      if (member) shared.kick(member.client, reason)
      else {
        dataSession.send(peerKey, encodeFrame(FRAME.NOTICE, reason))
        wired.drop(peerKey)
      }
      return counts
    },
    watchers(peerKey, view) {
      dataSession.send(peerKey, encodeFrame(FRAME.WATCHERS, JSON.stringify(view)))
    }
  }
}
