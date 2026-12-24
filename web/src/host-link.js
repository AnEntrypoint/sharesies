import { FRAME, encodeFrame, decodeFrame, decodeText, chunkInput } from '../../src/rtc-protocol.js'
import { proveInvite } from '../../src/invite.js'
import { LIMITS, clampSize } from '../../src/limits.js'
import { createTerminalFilter, plainText } from 'wireweave/terminal-filter'

export const HOST_WAIT_MS = 30000

export function waitForHost({ session, hostKey, tell, after = HOST_WAIT_MS, connectAfter = LIMITS.rtcTurnWaitMs }) {
  const unseen = setTimeout(() => {
    if (!session.presenceSeen.has(hostKey)) tell(NOT_FOUND)
  }, after)
  const unconnected = setTimeout(() => {
    if (session.presenceSeen.has(hostKey)) tell(NO_CONNECTION)
  }, connectAfter)
  return () => {
    clearTimeout(unseen)
    clearTimeout(unconnected)
  }
}

export const relayWarning = (why) => 'WARNING: this connection goes through a TURN relay because no direct connection could be made' + (why ? ' (' + why + ')' : '') + '. The relay sees who connects and how much is sent, not what is on screen.'

const NOT_FOUND = {
  status: 'No host found yet, still trying',
  help: ['Nothing has been heard from the computer that shares.', 'Ask whether sharing is still running there, and for a new link.']
}

const NO_CONNECTION = {
  status: 'Host found, no connection yet, still trying',
  help: ['The computer that shares announced itself, but no connection came up.', 'It may have just stopped or be full, or one of the two networks blocks', 'direct connections, and no relay could be used: try another network, such as a phone hotspot.']
}

const NOBODY_ELSE = {
  status: 'This computer and the one that shares cannot reach each other',
  help: ['Their two networks block a direct connection, and nobody else is here to pass it on.', 'Try another network, such as a phone hotspot, or ask someone else to join first.']
}

const NOBODY_REACHES_BOTH = {
  status: 'This computer and the one that shares cannot reach each other',
  help: ['Their two networks block a direct connection, and nobody here can reach both.', 'Try another network, such as a phone hotspot.']
}

export const passingTrouble = (why) => (why === 'alone' ? NOBODY_ELSE : NOBODY_REACHES_BOTH)

export function createHostLink({ session, invite, guestKey, onOpen, onRole, onOutput, onResize, onExit, onNotice, onLost, onTrouble, onRelay }) {
  const state = { open: false, ended: false, role: 'view' }
  const fromHost = (e) => !e.detail.unreliable && e.detail.peerPubkey === invite.hostKey
  const send = (type, payload) => session.send(invite.hostKey, encodeFrame(type, payload))
  const canType = () => state.open && state.role === 'input'
  let filters
  const reset = () => { filters = { [FRAME.STDOUT]: createTerminalFilter(), [FRAME.STDERR]: createTerminalFilter() } }
  reset()

  session.addEventListener('peer-open', async (e) => {
    if (!fromHost(e)) return
    state.open = true
    state.ended = false
    state.role = 'view'
    reset()
    onOpen?.()
    send(FRAME.AUTH, await proveInvite(invite.seed, invite.hostKey, guestKey))
  })

  session.addEventListener('peer-close', (e) => {
    if (!fromHost(e)) return
    state.open = false
    if (!state.ended) onLost?.()
  })

  session.addEventListener('peer-error', (e) => {
    if (fromHost(e) && !state.ended) onTrouble?.()
  })

  session.addEventListener('peer-path', ({ detail }) => {
    if (detail.peerPubkey !== invite.hostKey) return
    if (detail.path === 'turn') onRelay?.(relayWarning(detail.why))
    else if (detail.path === 'direct') onRelay?.(null)
  })

  session.addEventListener('data', (e) => {
    if (!fromHost(e)) return
    const frame = decodeFrame(e.detail.data)
    if (!frame) return
    if (frame.type === FRAME.STDOUT || frame.type === FRAME.STDERR) onOutput(filters[frame.type](frame.payload))
    else if (frame.type === FRAME.RESIZE) {
      const size = clampSize(frame.payload.width, frame.payload.height)
      if (size) onResize(size)
    } else if (frame.type === FRAME.ROLE) {
      state.role = decodeText(frame.payload)
      onRole(state.role)
    } else if (frame.type === FRAME.NOTICE) {
      state.open = false
      state.ended = true
      onNotice(plainText(decodeText(frame.payload)))
    } else if (frame.type === FRAME.EXIT) {
      state.open = false
      state.ended = true
      onExit(frame.payload)
    }
  })

  return {
    canType,
    type(text) {
      if (!canType()) return false
      for (const chunk of chunkInput(new TextEncoder().encode(text))) send(FRAME.STDIN, chunk)
      return true
    },
    resize(width, height) {
      if (canType()) send(FRAME.RESIZE, { width, height })
    }
  }
}
