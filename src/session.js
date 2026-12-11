// Shared TUI session.
//
// A single PTY runs the chosen app. The server's own terminal (if it is a TTY)
// and every connected client all see the same byte stream and can all write to
// the PTY. The lifecycle is modelled with an xstate state machine so that
// teardown happens exactly once no matter how many clients leave or how the app
// exits (including a race between APP_EXIT and an external TERMINATE).

import { createMachine, createActor } from 'xstate'
import { createTerminalFilter } from 'wireweave/terminal-filter'
import { LIMITS, TokenBucket, clampSize } from './limits.js'
import { spawnDrainable } from './pty-drain.js'
import { silentAudit } from './audit.js'
import { startGuard } from './guard.js'
import { createScreen } from './screen.js'
import { createPlainKeys } from './plain-keys.js'
import { forGuest } from './notices.js'

export const ROLES = Object.freeze({ view: 'view', input: 'input' })
const SLOT = { stdin: 0, stdout: 1, stderr: 2, exit: 3, resize: 4, role: 5, notice: 6 }
const MAX_TIMER_MS = 2 ** 31 - 1

const sessionMachine = createMachine({
  id: 'sharedSession',
  initial: 'spawning',
  states: {
    spawning: {
      on: { SPAWNED: 'running', EXIT: 'closing' }
    },
    running: {
      on: { EXIT: 'closing' }
    },
    closing: {
      type: 'final'
    }
  }
})

function quoteWindowsArg(arg) {
  if (arg !== '' && !/[\s"]/.test(arg)) return arg
  return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"'
}

// libuv starts the child with setsid() but never makes the PTY its controlling
// terminal. With no controlling terminal the PTY has no foreground process
// group, so Ctrl+C is echoed as ^C and never becomes SIGINT: shared shells and
// apps could not be interrupted. A session leader that opens its terminal
// without O_NOCTTY acquires it, so reopen stdin by path, then exec the command.
const CONTROLLING_TTY_PRELUDE = 'if T=$(tty 2>/dev/null); then exec 0<"$T"; fi; exec "$@"'

// libtt joins file + args on Windows without quoting, which drops arguments
// and breaks paths containing spaces; hand it one correctly quoted command line.
function ptyCommand({ command, args }) {
  if (process.platform === 'win32') {
    return { file: [command, ...args].map(quoteWindowsArg).join(' '), args: [] }
  }
  return { file: 'sh', args: ['-c', CONTROLLING_TTY_PRELUDE, 'sharesies', command, ...args] }
}

async function defaultPtyFactory(opts) {
  const PTY = (await import('tt-native')).default ?? (await import('tt-native'))
  const { file, args } = ptyCommand(opts)
  return spawnDrainable(() => PTY.spawn(file, args, {
    cwd: opts.cwd,
    env: opts.env,
    width: opts.width,
    height: opts.height
  }))
}

export class SharedSession {
  constructor({ command, args, env, cwd, width = 80, height = 24, localTTY = false, ptyFactory, limits = LIMITS, audit = silentAudit, allowInput = true, expiresAt = null, now = Date.now, reap = null, contained = false }) {
    this.ownTerminal = contained ? createTerminalFilter() : (data) => data
    this.command = command
    this.args = args || []
    this.env = env
    this.cwd = cwd
    this.width = width
    this.height = height
    this.screen = createScreen(width, height)
    this.localTTY = localTTY
    this.ptyFactory = ptyFactory || defaultPtyFactory
    this.guarded = !ptyFactory && process.platform !== 'win32'
    this.reap = reap
    this._guard = null

    this.limits = limits
    this.audit = audit
    this.allowInput = allowInput
    this.expiresAt = expiresAt
    this.now = now
    this.sharingEnded = null
    this._sharingListeners = new Set()
    this._members = new Map()
    this._expiryTimer = null
    if (expiresAt !== null) this._armExpiry()

    this.clients = new Set()
    this._nextId = 1
    this._exitCode = null
    this._exitListeners = new Set()
    this._exited = false
    this.pty = null

    this.actor = createActor(sessionMachine)
    this.actor.start()
  }

  async start() {
    try {
      if (this.guarded) this._guard = await startGuard()
      this.pty = await this.ptyFactory({
        command: this.command,
        args: this.args,
        cwd: this.cwd,
        env: this.env,
        width: this.width,
        height: this.height
      })
    } catch (err) {
      this._broadcastStderr(Buffer.from(String(err) + '\n'))
      this._handleExit(1)
      return
    }

    const plainKeys = createPlainKeys()
    const show = (output) => {
      const data = plainKeys(output)
      if (!data.length) return
      if (this.localTTY) process.stdout.write(this.ownTerminal(data))
      this._broadcastStdout(data)
    }
    this.pty.on('data', show)
    this.pty.once('exit', (code) => {
      if (!this.pty.drain) return this._handleExit(code)
      const left = this.pty.drain()
      if (left?.length) show(left)
      this._exited = true
      setTimeout(() => this._handleExit(code), 0)
    })
    this.pty.once('close', () => {})

    this._guard?.watch(this.pty.pid, this.reap)

    this.actor.send({ type: 'SPAWNED' })
  }

  addClient(client, { role = ROLES.view, invite = null, transport = null, remote = null, reserved = false } = {}) {
    const holdsPlace = reserved || role === ROLES.input
    const refusal =
      this.sharingEnded ||
      (this._expired() && 'expired') ||
      (this.clients.size >= this.limits.maxClients && 'session full') ||
      (!holdsPlace && this._viewers() >= this.limits.maxViewClients && 'no viewer place left')
    if (refusal) {
      this.audit.rejected({ transport, remote, invite, reason: refusal })
      this._send(client, SLOT.notice, forGuest(refusal))
      return false
    }
    client.id = this._nextId++
    this.clients.add(client)
    this._members.set(client, this._newMember(role, { invite, transport, remote, holdsPlace }))
    this.audit.record('join', this._describe(client))
    this._send(client, SLOT.role, this._members.get(client).role)
    // Bring the newly joined client's terminal in sync with the live PTY size.
    this._sendResize(client, this.width, this.height)
    this._showCurrentScreen(client)
    // The snapshot has no scrollback and only approximates a full-screen app.
    // Nudging the real PTY size (and back) triggers a SIGWINCH, which such apps
    // (vim, htop, less, ...) handle by redrawing exactly.
    this.redraw()
    return true
  }

  _viewers() {
    return [...this._members.values()].filter((m) => !m.holdsPlace && m.role !== ROLES.input).length
  }

  redraw() {
    if (!this.pty || this._exited) return
    try {
      this.pty.resize(Math.max(1, this.width - 1), this.height)
      this.pty.resize(this.width, this.height)
    } catch {}
  }

  removeClient(client) {
    const member = this._members.get(client)
    if (!member) return
    clearTimeout(member.resizeTimer)
    this.audit.record('leave', { ...this._describe(client), inputs: member.inputs, inputBytes: member.inputBytes, refused: member.refused })
    this._members.delete(client)
    this.clients.delete(client)
  }

  input(client, data) {
    const member = this._members.get(client)
    if (!member || !data || data.length === 0) return false
    const refusal =
      (this._expired() && 'expired') ||
      (member.role !== ROLES.input && 'read-only') ||
      (data.length > this.limits.maxInputBytes && 'input too large') ||
      (!member.messageBucket.take(1) && 'input rate') ||
      (!member.byteBucket.take(data.length) && 'input rate')
    if (refusal) {
      this._refuse(client, refusal)
      return false
    }
    member.inputs += 1
    member.inputBytes += data.length
    if (this.audit.includeContent) this.audit.record('input', { client: client.id, content: Buffer.from(data).toString('base64') })
    this.write(data)
    return true
  }

  requestResize(client, width, height) {
    const member = this._members.get(client)
    if (!member) return false
    if (member.role !== ROLES.input || this._expired()) {
      this._refuse(client, 'resize without input role', { strike: false })
      return false
    }
    const size = clampSize(width, height, this.limits)
    if (!size) {
      this._refuse(client, 'invalid size')
      return false
    }
    member.wantedSize = { width, height }
    this._applyWantedSize(client, member)
    return true
  }

  setRole(id, role) {
    const client = this._clientById(id)
    if (!client || !Object.values(ROLES).includes(role)) return false
    if (role === ROLES.input && !this.allowInput) return false
    this._members.get(client).role = role
    this.audit.record('role', this._describe(client))
    this._send(client, SLOT.role, role)
    return true
  }

  setUntil(id, until) {
    const client = this._clientById(id)
    if (client) this._members.get(client).until = until
  }

  listClients() {
    return [...this._members].map(([client, m]) => ({
      ...this._describe(client),
      until: m.until ?? this.expiresAt,
      inputs: m.inputs,
      inputBytes: m.inputBytes,
      refused: { ...m.refused }
    }))
  }

  kick(id, reason = 'kicked') {
    const client = this._clientById(id)
    if (!client) return false
    this.audit.record('kick', { ...this._describe(client), reason })
    this._disconnect(client, reason)
    return true
  }

  dropInvite(invite, reason = 'revoked') {
    const matching = [...this._members].filter(([, m]) => m.invite === invite).map(([c]) => c)
    for (const client of matching) this.kick(client.id, reason)
    return matching.length
  }

  endSharing(reason) {
    if (this.sharingEnded) return
    this.sharingEnded = reason
    clearTimeout(this._expiryTimer)
    for (const client of [...this.clients]) this._disconnect(client, reason)
    this.audit.record('sharing-ended', { reason })
    for (const cb of this._sharingListeners) {
      try {
        cb(reason)
      } catch {}
    }
  }

  onSharingEnd(cb) {
    this._sharingListeners.add(cb)
  }

  _newMember(role, details) {
    const l = this.limits
    return {
      ...details,
      role: role === ROLES.input && this.allowInput ? ROLES.input : ROLES.view,
      inputs: 0,
      inputBytes: 0,
      refused: {},
      strikes: 0,
      wantedSize: null,
      resizeTimer: null,
      messageBucket: new TokenBucket(l.inputMessagesPerSecond, l.inputBurstMessages, this.now),
      byteBucket: new TokenBucket(l.inputBytesPerSecond, l.inputBurstBytes, this.now),
      resizeBucket: new TokenBucket(l.resizesPerSecond, l.resizeBurst, this.now)
    }
  }

  _describe(client) {
    const { role, invite, transport, remote } = this._members.get(client)
    return { client: client.id, role, invite, transport, remote }
  }

  _clientById(id) {
    return [...this.clients].find((c) => c.id === id) || null
  }

  _refuse(client, reason, { strike = true } = {}) {
    const member = this._members.get(client)
    member.refused[reason] = (member.refused[reason] || 0) + 1
    if (member.refused[reason] === 1) this.audit.record('denied', { ...this._describe(client), reason })
    if (!strike) return
    member.strikes += 1
    if (member.strikes >= this.limits.refusalsBeforeKick) this.kick(client.id, 'too many refused messages')
  }

  _applyWantedSize(client, member) {
    if (member.resizeTimer || !member.wantedSize) return
    if (!member.resizeBucket.take(1)) {
      member.resizeTimer = setTimeout(() => {
        member.resizeTimer = null
        if (member.role === ROLES.input && this._members.has(client)) this._applyWantedSize(client, member)
      }, this.limits.resizeRetryMs)
      member.resizeTimer.unref?.()
      return
    }
    const { width, height } = member.wantedSize
    member.wantedSize = null
    this.resize(width, height, client)
  }

  _disconnect(client, reason) {
    this._send(client, SLOT.notice, forGuest(reason))
    this.removeClient(client)
    try {
      if (client.disconnect) client.disconnect(reason)
      else client.channel.close()
    } catch {}
  }

  _showCurrentScreen(client) {
    if (this.screen.blank) return
    this._members.get(client).pending = []
    this.screen.snapshot((text) => this._release(client, Buffer.from(text)))
  }

  _release(client, screen) {
    const member = this._members.get(client)
    if (!member?.pending) return
    const waiting = member.pending
    member.pending = null
    for (const data of [screen, ...waiting]) {
      if (data.length) this._send(client, SLOT.stdout, data)
    }
  }

  _send(client, slot, value) {
    try {
      client.channel.messages[slot]?.send(value)
    } catch {}
  }

  _expired() {
    return this.expiresAt !== null && this.now() >= this.expiresAt
  }

  _armExpiry() {
    const wait = Math.min(MAX_TIMER_MS, Math.max(0, this.expiresAt - this.now()))
    this._expiryTimer = setTimeout(() => (this._expired() ? this.endSharing('expired') : this._armExpiry()), wait)
    this._expiryTimer.unref?.()
  }

  // Input from the local terminal; remote input goes through input().
  write(buf) {
    if (!this.pty || this._exited) return
    if (buf === null) this.pty.write(Buffer.alloc(0))
    else this.pty.write(buf)
  }

  // A participant resized. The PTY follows the new size and every other
  // participant is told to match, keeping "the same view" invariant.
  resize(requestedWidth, requestedHeight, source) {
    const size = clampSize(requestedWidth, requestedHeight, this.limits)
    if (!size) return
    const { width, height } = size
    this.width = width
    this.height = height
    this.screen.resize(width, height)
    if (this.pty && !this._exited) {
      try {
        this.pty.resize(width, height)
      } catch {}
    }
    for (const client of this.clients) {
      if (client === source && width === requestedWidth && height === requestedHeight) continue
      this._sendResize(client, width, height)
    }
  }

  _sendResize(client, w, h) {
    this._send(client, SLOT.resize, { width: w, height: h })
  }

  _broadcastStdout(data) {
    this.screen.write(data)
    for (const client of this.clients) {
      const waiting = this._members.get(client)?.pending
      if (waiting) waiting.push(data)
      else this._send(client, SLOT.stdout, data)
      if (client.backlog?.() > this.limits.maxBacklogBytes) this.kick(client.id, 'too far behind')
    }
  }

  _broadcastStderr(data) {
    if (this.localTTY) process.stderr.write(data)
    for (const client of this.clients) {
      try {
        client.channel.messages[2].send(data)
      } catch {}
    }
  }

  onAppExit(cb) {
    this._exitListeners.add(cb)
  }

  _handleExit(code) {
    if (this.actor.getSnapshot().status === 'done') return
    this._exited = true
    this.actor.send({ type: 'EXIT' })

    this._exitCode = typeof code === 'number' && Number.isFinite(code) && code >= 0 ? code : 0

    for (const client of this.clients) {
      this._release(client, Buffer.alloc(0))
      try {
        client.channel.messages[3].send(this._exitCode)
      } catch {}
      try {
        client.channel.close()
      } catch {}
    }
    for (const client of [...this.clients]) this.removeClient(client)
    clearTimeout(this._expiryTimer)
    this._guard?.release()

    for (const cb of this._exitListeners) {
      try {
        cb(this._exitCode)
      } catch {}
    }
  }

  destroy() {
    clearTimeout(this._expiryTimer)
    if (this.pty) {
      try {
        this.pty.kill('SIGKILL')
      } catch {}
    }
    this._guard?.release()
  }
}

export function createSharedSession(opts) {
  return new SharedSession(opts)
}
