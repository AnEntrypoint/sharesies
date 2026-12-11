// Server side: run a single app in the current terminal and share it.
//
// `npx github:AnEntrypoint/sharesies <app>` spawns THAT app directly (no shell
// wrapper), mirrors it to your own terminal, and advertises the session on
// HyperDHT under this host's own key. Every guest joins the SAME session and
// sees the same view; only guests holding an input invite can type. When the app
// exits the whole thing closes. Pass `--shell` to share your login shell.

import path from 'node:path'
import { deriveKeyPair } from './keys.js'
import { getProtocol } from './protocol.js'
import { createSharedSession, ROLES } from './session.js'
import { attachRtcTransport } from './rtc-server.js'
import { refuseProxy } from './rtc-node.js'
import { createAccess, defaultGrants, parseGrant } from './access.js'
import { createAuditLog } from './audit.js'
import { createHostIdentity, masterKey, stateDir } from './identity.js'
import { checkFolder, checkProgram, createJail, isShellCommand, resolveCommand, scrubbedEnv } from './sandbox.js'
import { createHostConsole, takeKeyboard } from './host-console.js'
import { formatInvite } from './invite.js'
import { HINT_COMMAND, RUN_COMMAND, VERSION } from './version.js'
import { pairHost } from './pairing/pair.js'
import { confirmOnTerminal, describeSubject } from './pairing/prompts.js'
import { createZellousHost } from './pairing/host.js'
import { findSandbox, sandboxReport, sandboxWarning } from './contain.js'
import { DEFAULT_EXPIRY_MS, LIMITS, checkExpiry } from './limits.js'

// The command a friend runs to join. sharesies is not on the npm registry (an
// unrelated package named `sharesies` is), so invites must name the GitHub repo.
export { HINT_COMMAND, RUN_COMMAND }

export const SHELL_WARNING = 'without a sandbox, sharing a shell with input lets every holder of an input invite run any command as you'

const MAX_PAIRED_MS = 24 * 60 * 60 * 1000

function zellousConsole(session, rtc) {
  const peerOf = (id) => [...rtc.wired.clients].find(([, client]) => client.id === id)?.[0]
  return {
    listClients: () => session.listClients(),
    kick: (id) => rtc.host.kick(peerOf(id)),
    setRole: (id, role) => role === ROLES.view && rtc.host.readOnly(peerOf(id))
  }
}

export function defaultShell() {
  if (process.platform === 'win32') return process.env.COMSPEC || 'cmd.exe'
  return process.env.SHELL || 'bash'
}

export async function runServer(opts = {}) {
  if (!opts.command) {
    throw new Error('runServer requires opts.command — the specific app to share')
  }
  refuseProxy(opts.rtcProxy)
  const extra = (opts.invites || []).map((g) => (typeof g === 'string' ? parseGrant(g) : g))
  const pairing = opts.pair ?? null
  if (pairing && (extra.length || opts.key || opts.seed)) throw new Error('--pair takes access from Zellous grants; drop --invite and --key')
  const grants = pairing ? [] : defaultGrants({ input: opts.input, extra })
  const shell = isShellCommand(opts.command) && (pairing ? !!opts.input : grants.some((g) => g.role === ROLES.input))
  if (shell && !opts.sandbox && !opts.dangerShell) {
    throw new Error(SHELL_WARNING + '; use --sandbox, or accept this with --danger-shell (SDK: sandbox or dangerShell)')
  }
  const expiresMs = checkExpiry(opts.expiresMs ?? DEFAULT_EXPIRY_MS)
  const sandbox = opts.sandbox ? findSandbox(opts.sandbox === true ? 'auto' : opts.sandbox, { image: opts.sandboxImage }) : null
  if (opts.cwd) checkFolder(opts.cwd)
  if (!sandbox) checkProgram(resolveCommand(opts.command))
  const key = opts.key ?? opts.seed
  const master = masterKey(key)
  const identity = createHostIdentity({ file: opts.identity ?? (key ? path.join(stateDir(), 'identity') : null) })
  const access = createAccess({ master, grants })
  const limits = opts.limits || LIMITS

  const { handshakeSpawn, resize } = await getProtocol()
  const { buffer, uint, string } = (await import('compact-encoding')).default ?? (await import('compact-encoding'))
  const Protomux = (await import('protomux')).default ?? (await import('protomux'))
  const DHT = (await import('hyperdht')).default ?? (await import('hyperdht'))

  const guestKeys = new Map()
  for (const invite of access.invites()) {
    const { keyPair } = await deriveKeyPair(invite.seed)
    guestKeys.set(keyPair.publicKey.toString('hex'), invite)
  }

  const audit = createAuditLog({
    file: opts.auditLog || path.join(stateDir(), 'audit.log'),
    includeContent: !!opts.auditContent,
    onError: (err) => console.error('sharesies: audit log write failed, so what follows is not recorded: ' + err.message + '. Free space or fix the file, and start the share again')
  })
  const command = resolveCommand(opts.command)
  const args = opts.args && opts.args.length ? opts.args : []
  const localTTY = opts.localTTY ?? !!process.stdout.isTTY
  const jail = createJail({ cwd: opts.cwd })
  const keyPair = DHT.keyPair(identity.dhtSeed)
  const hostKey = keyPair.publicKey.toString('hex')
  const reported = sandboxReport(sandbox, { shell: isShellCommand(opts.command), dangerShell: opts.dangerShell })
  const paired = pairing
    ? await pairHost({
      code: pairing,
      cap: 'terminal',
      label: path.basename(command),
      scopes: opts.input ? ['view', 'input'] : ['view'],
      sandbox: reported,
      confirm: opts.confirmPairing ?? confirmOnTerminal,
      print: (line) => console.log(line)
    })
    : null
  const expiresAt = Math.min(Date.now() + (paired && !opts.expiresMs ? MAX_PAIRED_MS : expiresMs), paired ? paired.delegation.exp * 1000 : Infinity)
  const allowsInput = paired ? paired.delegation.scopes.includes('input') : access.allowsInput
  const node = pairing ? null : new DHT(opts.bootstrap ? { bootstrap: opts.bootstrap } : {})

  const width = process.stdout.columns || 80
  const height = process.stdout.rows || 24

  const env = scrubbedEnv(process.env, { home: jail.home, cwd: jail.cwd, pass: opts.passEnv })
  const run = sandbox ? sandbox.wrap({ command, args, home: jail.home, cwd: jail.cwd, env }) : { command, args }

  const session = createSharedSession({
    command: run.command,
    args: run.args,
    reap: run.reap,
    contained: !!sandbox,
    cwd: jail.cwd,
    env,
    width,
    height,
    localTTY,
    limits,
    audit,
    allowInput: allowsInput,
    expiresAt
  })

  const inviteFor = (remoteKey) => {
    const invite = remoteKey && guestKeys.get(remoteKey.toString('hex'))
    return invite && !invite.revoked && !session.sharingEnded ? invite : null
  }
  const shortKey = (remoteKey) => remoteKey?.toString('hex').slice(0, 12)

  const server = node && node.createServer({
    firewall: (remoteKey) => {
      if (inviteFor(remoteKey)) return false
      audit.rejected({ transport: 'hyperdht', remote: shortKey(remoteKey), reason: session.sharingEnded || 'no live invite' })
      return true
    }
  })

  const sockets = new Map()
  server?.on('connection', (socket) => {
    const invite = inviteFor(socket.remotePublicKey)
    socket.on('error', (err) => {
      if (err.code !== 'ECONNRESET' && err.code !== 'ETIMEDOUT') console.error('connection error:', err.message)
    })
    const crowded = invite?.role === ROLES.view && [...sockets.values()].filter((held) => held.role === ROLES.view).length >= limits.maxViewClients * 2
    if (!invite || crowded || sockets.size >= limits.maxClients * 2) {
      audit.rejected({ transport: 'hyperdht', remote: shortKey(socket.remotePublicKey), reason: invite ? 'too many connections' : 'no live invite' })
      return socket.destroy()
    }
    sockets.set(socket, invite)
    socket.on('close', () => sockets.delete(socket))
    socket.setKeepAlive(5000)

    const mux = new Protomux(socket)
    const end = () => {
      socket.end()
      setTimeout(() => socket.destroy(), 1000).unref()
    }
    const unopened = setTimeout(() => socket.destroy(), limits.openTimeoutMs)
    unopened.unref()
    socket.on('close', () => clearTimeout(unopened))

    const client = {
      channel: null,
      backlog: () => socket._writableState.buffered,
      disconnect() {
        client.channel.close()
        end()
      }
    }

    client.channel = mux.createChannel({
      protocol: 'hypershell',
      id: null,
      handshake: handshakeSpawn,
      onopen(handshake) {
        clearTimeout(unopened)
        const details = { role: invite.role, invite: invite.name, transport: 'hyperdht', remote: shortKey(socket.remotePublicKey) }
        if (invite.revoked || !session.addClient(client, details)) return client.disconnect()
        // Honour the connecting client's initial terminal size.
        if (invite.role === ROLES.input && handshake && handshake.width && handshake.height) {
          session.requestResize(client, handshake.width, handshake.height)
        }
      },
      onclose() {
        session.removeClient(client)
        end()
      },
      messages: [
        { encoding: buffer, onmessage: (d) => session.input(client, d) },
        { encoding: buffer },
        { encoding: buffer },
        { encoding: uint },
        { encoding: resize, onmessage: (r) => session.requestResize(client, r.width, r.height) },
        { encoding: string },
        { encoding: string }
      ]
    })

    client.channel.open({ width, height })
  })

  await server?.listen(keyPair)

  // Spawn the PTY only once every transport that should receive its initial
  // draw is ready to accept connections. A late-joining client only ever
  // sees the *live* stream (no replay/history), so if the PTY started first,
  // anyone still negotiating a connection — RTC's ICE handshake in
  // particular routinely takes seconds — would silently miss the app's
  // startup screen.
  let rtc = null
  let rtcError = null
  let askHost = null
  const confirmInput = opts.confirmInput ?? (localTTY && process.stdin.isTTY
    ? async ({ subject }) => !!askHost && askHost(`${await describeSubject(paired.relays, paired.delegation, subject)} asks to type into this session`)
    : null)
  const zellous = paired && {
    sessionKey: paired.sessionKey,
    sockets: paired.sockets,
    createHost: (surface) => createZellousHost({
      ...opts.zellousTiming,
      delegation: paired.delegation,
      sessionKey: paired.sessionKey,
      relays: paired.relays,
      sandbox: reported,
      surface,
      confirm: confirmInput,
      localAudit: audit,
      onEnd: (reason) => session.endSharing(reason)
    })
  }
  if (opts.web || paired) {
    try {
      rtc = await attachRtcTransport(session, {
        access,
        identity,
        zellous,
        audit,
        limits,
        relays: paired ? paired.delegation.relays : opts.relays,
        iceServers: opts.iceServers,
        portRangeBegin: opts.rtcPortRangeBegin,
        portRangeEnd: opts.rtcPortRangeEnd,
        udpMux: opts.rtcUdpMux,
        carry: !opts.noCarry,
        onCarried: (guest, carrier) => console.log(`sharesies: browser peer ${guest.slice(0, 12)} has no direct path; passed on, sealed, by browser peer ${carrier.slice(0, 12)}`),
        onPeerConnected: (peerPubkey, desc) => {
          const path = desc.relayed ? 'via TURN relay' : `direct (${desc.localType}/${desc.remoteType})`
          console.log(`sharesies: browser peer ${peerPubkey.slice(0, 12)} connected ${path}`)
        }
      })
    } catch (err) {
      rtcError = err && err.message ? err.message : String(err)
      console.error('sharesies: --web failed to start RTC transport: ' + rtcError)
      if (paired) {
        paired.relays.close()
        jail.cleanup()
        throw new Error('the Zellous share could not start: ' + rtcError + '. Check this computer with: ' + HINT_COMMAND + ' doctor . Then make a new code in Zellous')
      }
    }
  }

  const webBase = opts.webBase || 'https://anentrypoint.github.io/sharesies/'
  const invites = access.invites().map(({ name, role, seed }) => ({
    name,
    role,
    invite: formatInvite(seed, hostKey),
    webUrl: rtc ? `${webBase}#${formatInvite(seed, rtc.hostKey)}` : null
  }))

  audit.record('session-start', {
    version: VERSION,
    sandbox: sandbox?.kind ?? null,
    sandboxVersion: sandbox?.version ?? null,
    app: path.basename(command),
    host: hostKey,
    webHost: rtc?.hostKey ?? null,
    invites: invites.map(({ name, role }) => ({ name, role })),
    expiresAt: new Date(expiresAt).toISOString()
  })

  console.log('')
  console.log(`sharesies ${VERSION} — sharing a terminal session ${paired ? 'through Zellous' : 'over HyperDHT'}`)
  console.log('------------------------------------------------------')
  console.log('App:       ' + (args.length ? `${command} ${args.join(' ')}` : command))
  console.log('Directory: ' + jail.cwd)
  console.log('Sandbox:   ' + (sandbox ? [sandbox.title, sandbox.version].filter(Boolean).join(' ') : 'none (guests with input act as you on this machine)'))
  if (!paired) console.log('Host key:  ' + hostKey)
  console.log('Expires:   ' + new Date(expiresAt).toISOString())
  console.log('Audit log: ' + audit.file)
  if (paired) console.log(`Zellous:   shared by ${paired.delegation.owner.slice(0, 12)}, scopes ${paired.delegation.scopes.join(' and ')}`)
  for (const i of invites) {
    console.log('')
    console.log(`Invite "${i.name}" (${i.role === ROLES.input ? 'CAN TYPE' : 'read-only'}):`)
    console.log('  Terminal guest:')
    console.log(`  ${HINT_COMMAND} --connect ${i.invite}`)
    if (i.webUrl) {
      console.log('  Browser guest (opens a link, installs nothing):')
      console.log('  ' + i.webUrl)
    }
  }
  if (invites.some((i) => i.webUrl)) console.log('Send each guest only their own invite, and keep this terminal open while sharing.')
  else if (opts.web && !paired) console.log('Browser access is unavailable: ' + rtcError + '. The --connect line above still works; run ' + HINT_COMMAND + ' doctor to see why, and add --web <app> to print a browser link when it works.')
  else if (!paired) console.log('Guests without a terminal: start again with --web <app> added, and sharesies also prints a browser link that needs no install.')
  console.log('')
  if (allowsInput && !sandbox) console.log('Warning: whoever holds an input invite acts as you inside this app.')
  const untried = sandboxWarning(sandbox)
  if (untried) console.log('Warning: ' + untried + '.')
  console.log('The session ends when the app exits. Ctrl+C closes sharesies.')
  if (localTTY) console.log('Ctrl+] manages guests (list, kick, revoke, panic).')
  console.log('')

  let transportsClosed = null
  const closeTransports = () => {
    transportsClosed ??= (async () => {
      if (paired) {
        rtc?.host?.end(session.sharingEnded || 'host closed')
        await new Promise((resolve) => setTimeout(resolve, 500))
        paired.relays.close()
      }
      if (rtc) {
        await Promise.race([rtc.close(), new Promise((resolve) => setTimeout(resolve, 1500))]).catch(() => {})
      }
      // End the client sockets cleanly so they see a close now, rather than
      // waiting on a keepalive timeout after this process has gone.
      for (const socket of sockets.keys()) {
        try {
          socket.end()
        } catch {}
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
      try {
        await Promise.race([server?.close(), new Promise((resolve) => setTimeout(resolve, 1500))])
      } catch {}
    })()
    return transportsClosed
  }

  const revoke = (name) => {
    if (!access.revoke(name)) return false
    audit.record('revoke', { invite: name })
    session.dropInvite(name)
    for (const [socket, invite] of sockets) if (invite.name === name) socket.end()
    return true
  }

  const panic = () => {
    audit.record('panic')
    rtc?.host?.panic()
    for (const invite of access.live()) access.revoke(invite.name)
    session.endSharing('panic')
  }

  let closed = false
  let restoreTerminal = () => {}

  async function stop(code = 0) {
    if (closed) return
    closed = true
    restoreTerminal()
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onTerminate)
    process.off('SIGHUP', onHangup)
    session.endSharing('host closed')
    await closeTransports()
    try {
      session.destroy()
    } catch {}
    try {
      await Promise.race([node?.destroy(), new Promise((resolve) => setTimeout(resolve, 1500))])
    } catch {}
    const leftBehind = jail.cleanup()
    if (leftBehind) console.log('sharesies: files the app left are in ' + leftBehind)
    audit.record('session-end', { code, host: hostKey })
  }

  async function shutdown(code = 0) {
    if (closed) return
    const exitCode = typeof code === 'number' ? code : 0
    await stop(exitCode)
    process.exit(exitCode)
  }

  const onInterrupt = () => shutdown(130)
  const onTerminate = () => shutdown(143)
  const onHangup = () => shutdown(129)

  session.onSharingEnd((reason) => {
    if (closed) return
    if (!localTTY) return shutdown(0)
    process.stderr.write(`\r\nsharesies: sharing ended (${reason}); the app keeps running here\r\n`)
    closeTransports()
  })
  session.onAppExit((code) => shutdown(code))
  process.on('SIGINT', onInterrupt)
  process.on('SIGTERM', onTerminate)
  process.on('SIGHUP', onHangup)

  // Start the app only after the join info is printed, so a full-screen app's
  // first draw cannot scroll the links out of view.
  session.start()

  if (localTTY && process.stdin.isTTY) {
    const hostConsole = createHostConsole({
      session: rtc?.host ? zellousConsole(session, rtc) : session,
      revoke,
      panic,
      forward: (d) => session.write(d),
      quit: () => shutdown(130),
      print: (line) => process.stderr.write(`\r\nsharesies: ${line}\r\n`)
    })
    askHost = hostConsole.ask
    const onSize = () => session.resize(process.stdout.columns || 80, process.stdout.rows || 24)
    // Raw mode so each keystroke reaches the app immediately, instead of the
    // terminal line-buffering it until Enter.
    const releaseKeyboard = takeKeyboard(process.stdin, (d) => hostConsole.feed(d))
    process.stdout.on('resize', onSize)
    restoreTerminal = () => {
      releaseKeyboard()
      process.stdout.off('resize', onSize)
    }
  }

  return {
    node,
    server,
    session,
    hostKey,
    webHostKey: rtc?.hostKey ?? null,
    zellous: rtc?.host ?? null,
    publicKey: hostKey,
    invites,
    audit,
    cwd: jail.cwd,
    revoke,
    panic,
    kick: (id) => session.kick(id),
    clients: () => session.listClients(),
    stop,
    shutdown
  }
}
