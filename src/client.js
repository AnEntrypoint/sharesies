// Client side: join one or more shared sessions created by friends.
//
// `npx github:AnEntrypoint/sharesies --connect <seed> [<seed> ...]` derives the same keypair each
// server used, connects over HyperDHT, and mirrors the shared PTY into your
// terminal. Your keystrokes go to whichever session is in the foreground.
// Other sessions stay connected in the background, buffer their output, and
// can be switched to with Ctrl+] followed by:
//   1-9   jump to session N
//   n / p next / previous session
//   q     detach from every session
//   Ctrl+] send a literal Ctrl+] to the app

import { deriveKeyPair } from './keys.js'
import { getProtocol } from './protocol.js'
import { parseInvite } from './invite.js'
import { HINT_COMMAND } from './version.js'
import { chunkInput } from './rtc-protocol.js'
import { createTerminalFilter, plainText } from 'wireweave/terminal-filter'
import { createPlainKeys } from './plain-keys.js'

const SWITCH_KEY = 0x1d
const BACKLOG_LIMIT = 256 * 1024
const CONNECT_TIMEOUT_MS = 30000
const INTERRUPT = 0x03
const UNREACHED = {
  PEER_NOT_FOUND: 'no host answers to this invite: the share has ended, or the invite is old'
}
const RESTORE_TERMINAL = '\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1006l\x1b[?1015l\x1b[?2004l\x1b[?1047l\x1b[<u\x1b[>4m\x1b>\x1b(B\x0f\x1b[!p\x1b[0m\x1b[?25h'

function once(emitter, event) {
  return new Promise((resolve, reject) => {
    const onEvent = (value) => {
      cleanup()
      resolve(value)
    }
    const onError = (err) => {
      cleanup()
      reject(err)
    }
    const cleanup = () => {
      emitter.removeListener(event, onEvent)
      emitter.removeListener('error', onError)
    }
    emitter.once(event, onEvent)
    emitter.once('error', onError)
  })
}

function termSize() {
  return { width: process.stdout.columns || 80, height: process.stdout.rows || 24 }
}

// A bounded byte log of what a session has printed, so switching back to a
// session can replay its recent screen output.
class Backlog {
  constructor(limit) {
    this.limit = limit
    this.chunks = []
    this.size = 0
  }

  push(buf) {
    this.chunks.push(buf)
    this.size += buf.length
    while (this.size - this.chunks[0].length > this.limit) {
      this.size -= this.chunks.shift().length
    }
  }

  contents() {
    return Buffer.concat(this.chunks, this.size)
  }
}

function opened(socket, timeoutMs) {
  let timer
  let cause = null
  socket.once('error', (err) => { cause = err })
  const failure = (why) => new Error(why + '. Check that the host is still running and ask for a fresh invite; if it is, run this on both computers: ' + HINT_COMMAND + ' doctor')
  const explained = (otherwise) => failure(cause?.code ? UNREACHED[cause.code] ?? 'could not connect to the host (' + cause.code + ')' : otherwise)
  return Promise.race([
    once(socket, 'open').catch((err) => {
      cause = err
      throw explained()
    }),
    new Promise((_, reject) => {
      socket.once('close', () => reject(explained('the host refused or closed the connection')))
      timer = setTimeout(() => reject(failure('timed out connecting')), timeoutMs)
    })
  ]).finally(() => clearTimeout(timer))
}

export async function connectSession(node, text, { onStdout, onStderr, onExit, onRole = () => {}, onNotice = () => {}, onLost = () => {}, connectTimeoutMs = CONNECT_TIMEOUT_MS, size = termSize() }) {
  const invite = parseInvite(text)
  if (!invite) throw new Error('not a sharesies invite: expected <seed>.<host key> as printed by the host. Copy the whole line after --connect')
  const { handshakeSpawn, resize } = await getProtocol()
  const { buffer, uint, string } = (await import('compact-encoding')).default ?? (await import('compact-encoding'))
  const Protomux = (await import('protomux')).default ?? (await import('protomux'))

  const { keyPair } = await deriveKeyPair(invite.seed)
  const socket = node.connect(Buffer.from(invite.hostKey, 'hex'), { keyPair })

  try {
    await opened(socket, connectTimeoutMs)
  } catch (err) {
    socket.destroy()
    throw err
  }
  socket.on('error', () => {})
  socket.setKeepAlive(5000)
  let role = 'view'

  const mux = new Protomux(socket)
  let exitCode = null
  let closed = false
  let admitted = false
  let told = false
  let left = false
  let silence = null

  const filtered = (deliver) => {
    const filter = createTerminalFilter()
    const plainKeys = createPlainKeys()
    return (data) => {
      const safe = plainKeys(filter(data))
      if (safe.length) deliver(Buffer.from(safe))
    }
  }

  const finish = () => {
    if (closed) return
    closed = true
    clearTimeout(silence)
    try { socket.end() } catch {}
    if (exitCode === null && !told && !left) {
      onLost(admitted ? 'the connection to the host was lost: run the same command again to rejoin' : 'the host never answered (timed out or closed before letting you in): ask whether the share is still running, and for a fresh invite')
    }
    onExit(exitCode)
  }

  const channel = mux.createChannel({
    protocol: 'hypershell',
    id: null,
    handshake: handshakeSpawn,
    onopen() {},
    onclose: finish,
    messages: [
      { encoding: buffer },
      { encoding: buffer, onmessage: filtered(onStdout) },
      { encoding: buffer, onmessage: filtered(onStderr) },
      { encoding: uint, onmessage: (code) => { exitCode = code } },
      { encoding: resize },
      { encoding: string, onmessage: (r) => { admitted = true; clearTimeout(silence); role = r === 'input' ? 'input' : 'view'; onRole(role) } },
      { encoding: string, onmessage: (reason) => { told = true; onNotice(plainText(reason)) } }
    ]
  })

  channel.open({ command: '', args: [], ...size })

  socket.once('close', finish)
  silence = setTimeout(() => {
    finish()
    socket.destroy()
  }, connectTimeoutMs)

  return {
    seed: text,
    get role() { return role },
    send(buf) {
      if (role !== 'input') return false
      try {
        for (const chunk of chunkInput(buf)) channel.messages[0].send(chunk)
      } catch {}
      return true
    },
    resize(width, height) {
      if (role !== 'input') return
      try { channel.messages[4].send({ width, height }) } catch {}
    },
    close() {
      left = true
      try { channel.close() } catch {}
      finish()
    }
  }
}

// Ask the app to repaint: a size change of one column then back forces a
// SIGWINCH, which full-screen apps answer by redrawing their current screen.
function nudgeRedraw(session) {
  const { width, height } = termSize()
  session.resize(Math.max(1, width - 1), height)
  session.resize(width, height)
}

export async function runClient(seeds, { bootstrap, connectTimeoutMs, io = process } = {}) {
  const list = Array.isArray(seeds) ? seeds : [seeds]
  const multi = list.length > 1

  // One DHT node serves every session: a single bootstrap and UDP socket
  // instead of one of each per session.
  const DHT = (await import('hyperdht')).default ?? (await import('hyperdht'))
  const node = new DHT(bootstrap ? { bootstrap } : {})

  const sessions = []
  let foreground = null
  let exiting = false
  let lastExitCode = 0
  let cutOff = false
  let armed = false
  let restoreStdin = () => {}

  const titleFor = (s) => `sharesies ${sessions.indexOf(s) + 1}/${sessions.length}`
  const setTitle = () => {
    if (multi && foreground) io.stdout.write(`\x1b]0;${titleFor(foreground)}\x07`)
  }

  const restoreScreen = () => {
    if (io.stdout.isTTY) io.stdout.write(RESTORE_TERMINAL)
  }

  const teardown = (code) => {
    if (exiting) return
    exiting = true
    try { restoreStdin() } catch {}
    for (const entry of [...sessions]) entry.session?.close()
    try { restoreScreen() } catch {}
    try { node.destroy() } catch {}
    io.exit(code)
  }

  const shouldExitWhenEmpty = () => {
    if (sessions.length === 0) teardown(cutOff ? 1 : lastExitCode)
  }

  const removeSession = (entry, code) => {
    const idx = sessions.indexOf(entry)
    if (idx === -1 || exiting) return
    sessions.splice(idx, 1)
    if (code !== null && code !== undefined) lastExitCode = code
    if (foreground === entry) {
      foreground = null
      if (sessions.length) switchTo(Math.min(idx, sessions.length - 1))
    }
    if (multi && sessions.length) setTitle()
    shouldExitWhenEmpty()
  }

  const say = (text) => io.stderr.write(`\r\n[sharesies] ${text}\r\n`)

  const makeEntry = (seed) => {
    const entry = { seed, backlog: new Backlog(BACKLOG_LIMIT), unseen: 0, session: null }
    return entry
  }

  const onOutput = (entry, stream = 'stdout') => (d) => {
    entry.backlog.push(d)
    if (entry === foreground) io[stream].write(d)
    else {
      entry.unseen += 1
      if (multi) io.stdout.write(`\x1b]0;${titleFor(foreground)} [${entry.unseen} new in ${sessions.indexOf(entry) + 1}]\x07`)
    }
  }

  const switchTo = (index) => {
    if (sessions.length === 0) return
    const next = sessions[((index % sessions.length) + sessions.length) % sessions.length]
    if (next === foreground) return
    foreground = next
    next.unseen = 0
    restoreScreen()
    io.stdout.write('\x1b[2J\x1b[H')
    io.stdout.write(next.backlog.contents())
    if (next.session) nudgeRedraw(next.session)
    setTitle()
  }

  const attach = async (seed) => {
    const entry = makeEntry(seed)
    const session = await connectSession(node, seed, {
      connectTimeoutMs,
      onLost: (why) => {
        cutOff = true
        say(why)
      },
      onStdout: onOutput(entry),
      onStderr: onOutput(entry, 'stderr'),
      onExit: (code) => removeSession(entry, code),
      onRole: (role) => {
        say(role === 'input' ? 'you can type in this session' : 'read-only: you can watch, not type. Ctrl+C leaves')
        if (role === 'input') entry.session?.resize(termSize().width, termSize().height)
      },
      onNotice: (reason) => {
        cutOff = true
        say('the host ended your access: ' + reason)
      }
    })
    entry.session = session
    // Sessions connect in whatever order the network answers, but Ctrl+] 1..9
    // and the initial foreground follow the order the seeds were given.
    sessions.push(entry)
    sessions.sort((a, b) => list.indexOf(a.seed) - list.indexOf(b.seed))
    if (!foreground) switchTo(0)
    else setTitle()
    return entry
  }

  const handleInput = (d) => {
    let start = 0
    for (let i = 0; i < d.length; i++) {
      if (armed) {
        armed = false
        const b = d[i]
        if (b >= 0x31 && b <= 0x39) {
          if (start < i - 1) forward(d.subarray(start, i - 1))
          if (b - 0x31 < sessions.length) switchTo(b - 0x31)
          start = i + 1
        } else if (b === 0x6e || b === 0x70) { // n / p
          if (start < i - 1) forward(d.subarray(start, i - 1))
          switchTo(sessions.indexOf(foreground) + (b === 0x6e ? 1 : -1))
          start = i + 1
        } else if (b === 0x71) { // q
          teardown(0)
          return
        } else if (b === SWITCH_KEY) {
          // Literal Ctrl+]: this byte starts the next forwarded run.
          start = i
        } else {
          start = i
        }
      } else if (d[i] === SWITCH_KEY) {
        if (start < i) forward(d.subarray(start, i))
        armed = true
        start = i + 1
      }
    }
    if (!armed && start < d.length) forward(d.subarray(start))
  }

  const forward = (buf) => {
    if (!foreground || !foreground.session) return
    if (foreground.session.role !== 'input' && buf.includes(INTERRUPT)) return teardown(0)
    foreground.session.send(buf)
  }

  if (io.stdin.isTTY) io.stdin.setRawMode(true)
  const wasRaw = io.stdin.isTTY
  restoreStdin = () => {
    if (wasRaw && io.stdin.isTTY) io.stdin.setRawMode(false)
    io.stdin.pause()
    io.stdin.removeAllListeners('data')
  }

  io.stdin.on('data', handleInput)
  io.stdin.resume()

  io.stdout.on('resize', () => {
    if (foreground && foreground.session) {
      const { width, height } = termSize()
      foreground.session.resize(width, height)
    }
  })

  io.on('SIGINT', () => teardown(130))

  const results = await Promise.allSettled(list.map(attach))
  // Once every attach has settled, the first seed on the command line is in front.
  if (sessions.length) switchTo(0)
  const failed = results.filter((r) => r.status === 'rejected')
  if (failed.length === results.length) {
    throw failed[0].reason
  }
  for (const f of failed) {
    cutOff = true
    io.stderr.write(`sharesies: could not join a session: ${f.reason && f.reason.message ? f.reason.message : f.reason}\n`)
  }

  return { sessions, switchTo, teardown }
}
