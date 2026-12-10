import { FRAME, encodeFrame } from '../rtc-protocol.js'
import { forGuest } from '../notices.js'

export function createTerminalSurface({ shared, dataSession, wired }) {
  const memberOf = (peerKey) => {
    const client = wired.clients.get(peerKey)
    return client && shared.listClients().find((c) => c.client === client.id)
  }
  return {
    join: (peerKey, { subject, scope, reserved }) => wired.admit(peerKey, { name: subject, role: scope, reserved }),
    setScope(peerKey, scope) {
      const client = wired.clients.get(peerKey)
      if (client) shared.setRole(client.id, scope)
    },
    leave(peerKey, reason) {
      const member = memberOf(peerKey)
      const counts = member ? { inputs: member.inputs, inputBytes: member.inputBytes } : {}
      if (member) shared.kick(member.client, reason)
      else {
        dataSession.send(peerKey, encodeFrame(FRAME.NOTICE, forGuest(reason)))
        wired.drop(peerKey)
      }
      return counts
    },
    watchers(peerKey, view) {
      const client = wired.clients.get(peerKey)
      if (client) shared.setUntil(client.id, view.you.until * 1000)
      dataSession.send(peerKey, encodeFrame(FRAME.WATCHERS, JSON.stringify(view)))
    }
  }
}
