// Browser client: joins a sharesies session over WebRTC and mirrors the
// shared PTY into an xterm.js terminal ("wterm" — the stable web-terminal
// surface). Handles diverse full-screen TUIs (alt-screen, cursor movement,
// colors) via xterm's VT100/xterm emulation, plus resize fan-out, bracketed
// paste, and reconnect-visible state.

import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { createRtcTransport, connectToHostOnly, describeSelectedCandidatePair } from './rtc-browser.js'
import { createHostLink, waitForHost, passingTrouble } from './host-link.js'
import { createCarryGuest } from './carry-guest.js'
import { guestName, parseInvite, roomForHost } from '../../src/invite.js'

const statusEl = document.getElementById('status')
const termEl = document.getElementById('terminal')
const formEl = document.getElementById('join-form')
const seedInputEl = document.getElementById('seed-input')
const passEl = document.getElementById('pass-on')
const passRowEl = document.getElementById('pass-on-row')

function setStatus(text, kind = 'info') {
  statusEl.textContent = text
  statusEl.dataset.kind = kind
}

function seedFromLocation() {
  const hash = location.hash.replace(/^#/, '')
  if (hash) return decodeURIComponent(hash)
  const params = new URLSearchParams(location.search)
  return params.get('key') || params.get('seed') || ''
}

async function joinSession(text) {
  const invite = parseInvite(text)
  if (!invite) throw new Error('this is not a sharesies invite; ask the host for a new link')
  const term = new Terminal({
    scrollback: 5000,
    convertEol: false,
    cursorBlink: true,
    allowProposedApi: true,
    fontFamily: 'Menlo, Consolas, monospace',
    fontSize: 14
  })
  const fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  term.open(termEl)
  fitAddon.fit()
  term.writeln('sharesies — connecting…')

  // Exposed for the browser-driven e2e checks (web/e2e-*.mjs) to read the
  // real rendered buffer — xterm renders to <canvas>, so DOM text content is
  // not a valid way to assert on terminal output from the outside.
  window.__sharesiesTerm = term

  const { session, auth } = createRtcTransport({ namespace: 'sharesies' })
  window.__sharesiesDebugSession = session
  const admitted = new Set()
  connectToHostOnly(session, invite.hostKey, admitted)
  const roomId = await roomForHost(invite.hostKey)

  let freshScreen = true

  const fitToWindow = () => {
    if (!link.canType()) return
    fitAddon.fit()
    link.resize(term.cols, term.rows)
  }

  const reportPath = async () => {
    const pc = session.peers.get(invite.hostKey)?.pc
    if (!pc) return
    const desc = await describeSelectedCandidatePair(pc)
    if (desc && window.__sharesiesDebug) {
      console.log('[sharesies] connection path:', desc.relayed ? 'via TURN relay' : `direct (${desc.localType}/${desc.remoteType})`)
    }
  }

  let stopWaiting = () => {}
  const carried = () => !!session.peers.get(invite.hostKey)?.carried

  const passing = createCarryGuest({
    session,
    hostKey: invite.hostKey,
    admitted,
    enabled: passEl.checked,
    onNone(why) {
      stopWaiting()
      const { status, help } = passingTrouble(why)
      setStatus(status, 'error')
      for (const line of help) term.writeln(line)
    },
    onCarrying(count) {
      passRowEl.dataset.carrying = String(count)
    }
  })
  passEl.addEventListener('change', () => passing.pass(passEl.checked))
  passRowEl.hidden = false

  const link = createHostLink({
    session,
    invite,
    guestKey: auth.pubkey,
    onOpen() {
      stopWaiting()
      freshScreen = true
      setStatus('Checking invite…', 'info')
      // ICE takes a moment after peer-open to settle on its final pair.
      setTimeout(reportPath, 1000)
    },
    onRole(role) {
      if (freshScreen) term.clear()
      freshScreen = false
      term.options.disableStdin = role !== 'input'
      const how = [role === 'input' ? '' : 'read-only', carried() ? 'through another guest' : ''].filter(Boolean).join(', ')
      setStatus(how ? 'Connected (' + how + ')' : 'Connected', 'ok')
      fitToWindow()
      term.focus()
    },
    onOutput: (data) => term.write(data),
    onResize({ width, height }) {
      if (!link.canType()) term.resize(width, height)
    },
    onExit(code) {
      term.writeln('')
      term.writeln('[sharesies] session ended (exit code ' + code + ')')
      setStatus('Session ended', 'info')
    },
    onNotice(reason) {
      setStatus('The host ended your access: ' + reason, 'error')
    },
    onLost: () => setStatus('Disconnected — reconnecting…', 'warn'),
    onTrouble: () => setStatus('Connection error — retrying…', 'error')
  })

  session.addEventListener('error', (e) => {
    setStatus('Error: ' + (e.detail?.message || 'unknown'), 'error')
  })

  term.onData((data) => link.type(data))

  const ro = new ResizeObserver(fitToWindow)
  ro.observe(termEl)

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    fitToWindow()
    term.refresh(0, term.rows - 1)
  })

  setStatus('Finding host…', 'info')
  stopWaiting = waitForHost({
    session,
    hostKey: invite.hostKey,
    tell({ status, help }) {
      setStatus(status, 'warn')
      for (const line of help) term.writeln(line)
    }
  })
  await session.connect(roomId, { displayName: await guestName(invite.seed, invite.hostKey, auth.pubkey) })
}

formEl.addEventListener('submit', (ev) => {
  ev.preventDefault()
  const seed = seedInputEl.value.trim()
  if (!seed) return
  location.hash = encodeURIComponent(seed)
  startFromSeed(seed)
})

function startFromSeed(seed) {
  if (!parseInvite(seed)) {
    setStatus('This is not a sharesies invite; ask the host for a new link', 'error')
    return
  }
  formEl.hidden = true
  termEl.hidden = false
  joinSession(seed).catch((err) => {
    setStatus('Failed to join: ' + (err && err.message ? err.message : err), 'error')
  })
}

const initialSeed = seedFromLocation()
if (initialSeed) {
  seedInputEl.value = initialSeed
  startFromSeed(initialSeed)
} else {
  setStatus('Paste an invite seed to join a session', 'info')
}
