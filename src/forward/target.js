import { FRAME, encodeFrame } from '../rtc-protocol.js'

export function createForwardTarget(share) {
  const members = new Map()
  let dataSession = null
  let wired = null
  let nextId = 1

  const shared = {
    addClient(client, { role, invite }) {
      const peerKey = client.peerPubkey
      client.id = nextId++
      const guest = share.guest({
        subject: invite,
        scope: role,
        send: (bytes) => dataSession.send(peerKey, encodeFrame(FRAME.FORWARD, bytes)),
        buffered: () => dataSession.peers?.get(peerKey)?.dc?.bufferedAmount ?? 0,
        violation: () => client.disconnect()
      })
      members.set(peerKey, { client, guest, subject: invite, scope: role })
      return true
    },
    removeClient(client) {
      const member = members.get(client.peerPubkey)
      if (member?.client !== client) return
      members.delete(client.peerPubkey)
      member.guest.close('disconnected')
    },
    forward: (client, payload) => members.get(client.peerPubkey)?.guest.receive(payload),
    input() {},
    requestResize() {}
  }

  const createSurface = (transport) => {
    dataSession = transport.dataSession
    wired = transport.wired
    return {
      join(peerKey, { subject, scope }) {
        if (!wired.admit(peerKey, { name: subject, role: scope })) return false
        dataSession.send(peerKey, encodeFrame(FRAME.ROLE, scope))
        return true
      },
      setScope(peerKey, scope) {
        const member = members.get(peerKey)
        if (!member) return
        member.scope = scope
        member.guest.setScope(scope)
        dataSession.send(peerKey, encodeFrame(FRAME.ROLE, scope))
      },
      leave(peerKey, reason) {
        const member = members.get(peerKey)
        const counts = member ? member.guest.close(reason) : {}
        members.delete(peerKey)
        dataSession.send(peerKey, encodeFrame(FRAME.NOTICE, reason))
        wired.drop(peerKey)
        return counts
      },
      watchers(peerKey, view) {
        const member = members.get(peerKey)
        if (member) member.until = view.you.until * 1000
        dataSession.send(peerKey, encodeFrame(FRAME.WATCHERS, JSON.stringify(view)))
      }
    }
  }

  const list = () => [...members].map(([peerKey, m]) => ({ client: m.client.id, peerKey, role: m.scope, invite: m.subject.slice(0, 12), transport: 'webrtc', remote: peerKey.slice(0, 12), inputs: m.guest.counts().requests, until: m.until }))

  return { shared, createSurface, list }
}
