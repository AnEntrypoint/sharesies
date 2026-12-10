import path from 'node:path'
import { createAuditLog } from '../audit.js'
import { stateDir } from '../identity.js'
import { createHostConsole, takeKeyboard } from '../host-console.js'
import { attachRtcTransport } from '../rtc-server.js'
import { refuseProxy } from '../rtc-node.js'
import { plainText } from 'wireweave/terminal-filter'
import { HINT_COMMAND, VERSION } from '../version.js'
import { pairHost } from '../pairing/pair.js'
import { confirmOnTerminal, describeSubject } from '../pairing/prompts.js'
import { createZellousHost } from '../pairing/host.js'
import { checkPort, extraHeader } from './rules.js'
import { TAKEN, createForwardShare } from './share.js'
import { watchPortOwner } from './port-owner.js'
import { createForwardTarget } from './target.js'

const DEFAULT_EXPIRY_MS = 60 * 60 * 1000
const MAX_EXPIRY_MS = 24 * 60 * 60 * 1000
const AUDIT_BATCH_MS = 10000
const AUDIT_BATCH_ENTRIES = 50
const OWNER_CHECK_MS = 2000
const DEFAULT_ICE = [{ urls: 'stun:stun.l.google.com:19302' }]
const DEFAULT_ANCESTORS = "'self' https://anentrypoint.github.io"

export async function runForward(opts) {
  refuseProxy(opts.rtcProxy)
  if (!opts.pair) throw new Error('forwarding is shared only through Zellous: add --pair <code>')
  if (opts.command || opts.input || opts.invites?.length || opts.key) throw new Error('--forward shares one local port and nothing else; drop the app, --input, --invite and --key')
  const port = checkPort(Number(opts.forward), { sensitive: !!opts.forwardSensitive })
  const headers = (opts.forwardHeaders ?? []).map(extraHeader)
  const expiresMs = opts.expiresMs ?? DEFAULT_EXPIRY_MS
  if (expiresMs > MAX_EXPIRY_MS) throw new Error('a forwarding share lasts at most 24 hours')
  const print = opts.print ?? ((line) => console.log(line))
  const label = plainText(String(opts.forwardLabel ?? 'port ' + port)).slice(0, 80)
  const audit = createAuditLog({
    file: opts.auditLog || path.join(stateDir(), 'audit.log'),
    onError: (err) => console.error('sharesies: audit log write failed: ' + err.message)
  })

  const address = opts.forwardIpv6 ? '::1' : '127.0.0.1'
  const portOwner = watchPortOwner({ address, port })

  const paired = await pairHost({
    code: opts.pair, cap: 'forward', label, port,
    scopes: opts.forwardFull ? ['read', 'full'] : ['read'],
    confirm: opts.confirmPairing ?? confirmOnTerminal,
    print
  })

  let batch = []
  const share = createForwardShare({
    port,
    address,
    portOwner,
    onTaken: () => setImmediate(taken),
    label,
    headers,
    websockets: !!opts.forwardWebsockets,
    frameAncestor: opts.forwardOrigin ? "'self' " + new URL(opts.forwardOrigin).origin : DEFAULT_ANCESTORS,
    limits: opts.forwardLimits,
    audit: (entry) => {
      audit.record('forward-request', entry)
      batch.push(entry)
    }
  })
  const target = createForwardTarget(share)
  const taken = () => {
    if (stopping) return
    audit.record('port-taken', { port })
    print('sharesies: ' + TAKEN + '; the share is over')
    stop(TAKEN)
  }
  const localTTY = opts.localTTY ?? !!process.stdin.isTTY
  let askHost = null
  const confirm = opts.confirmInput ?? (localTTY
    ? async ({ subject }) => !!askHost && askHost(`${await describeSubject(paired.relays, paired.delegation, subject)} asks for full access to the app on port ${port}`)
    : null)

  let rtc = null
  let stopping = null
  const timers = []
  let restore = () => {}

  const flush = () => {
    if (!batch.length) return
    const entries = batch.splice(0, AUDIT_BATCH_ENTRIES)
    const omitted = batch.length
    batch = []
    rtc?.host?.record('requests', { entries, omitted })
  }

  function stop(reason = 'host closed') {
    stopping ??= (async () => {
      for (const timer of timers) clearTimeout(timer)
      restore()
      flush()
      rtc?.host?.end(reason)
      audit.record('forward-end', { reason })
      await new Promise((resolve) => setTimeout(resolve, 500))
      if (rtc) await Promise.race([rtc.close(), new Promise((resolve) => setTimeout(resolve, 1500))]).catch(() => {})
      paired.relays.close()
      opts.onStopped?.(reason)
    })()
    return stopping
  }

  try {
    rtc = await attachRtcTransport(target.shared, {
      audit,
      relays: paired.delegation.relays,
      iceServers: opts.iceServers ?? DEFAULT_ICE,
      zellous: {
        sessionKey: paired.sessionKey,
        sockets: paired.sockets,
        createSurface: target.createSurface,
        createHost: (surface) => createZellousHost({
          ...opts.zellousTiming,
          delegation: paired.delegation,
          sessionKey: paired.sessionKey,
          relays: paired.relays,
          surface,
          confirm,
          localAudit: audit,
          onEnd: (reason) => setImmediate(() => stop(reason))
        })
      }
    })
  } catch (err) {
    paired.relays.close()
    throw new Error('the forwarding share could not start: ' + (err?.message ?? err) + '. Check this computer with: ' + HINT_COMMAND + ' doctor . Then make a new code in Zellous')
  }

  audit.record('forward-start', { version: VERSION, port, label })
  timers.push(setInterval(flush, AUDIT_BATCH_MS))
  if (portOwner.supported) timers.push(setInterval(() => portOwner.check() === 'taken' && taken(), OWNER_CHECK_MS))
  const lifetime = Math.max(0, Math.min(expiresMs, paired.delegation.exp * 1000 - Date.now()))
  timers.push(setTimeout(() => stop('expired'), lifetime))
  for (const timer of timers) timer.unref?.()

  const panic = () => {
    audit.record('panic')
    rtc.host.panic()
  }

  print('')
  print(`sharesies ${VERSION}: forwarding 127.0.0.1 port ${port} ("${label}") to people your Zellous grants name`)
  print('Scopes:    ' + paired.delegation.scopes.join(' and '))
  print('Expires:   ' + new Date(Date.now() + lifetime).toISOString())
  print('Audit log: ' + audit.file)
  print('The app sees every forwarded request as coming from this computer.')
  print(portOwner.supported
    ? 'Takeover:  the share ends if another process takes the port' + (portOwner.reason ? ' (' + portOwner.reason + ')' : '')
    : 'Takeover:  NOT detected here: ' + portOwner.reason)
  if (localTTY && process.stdin.isTTY) {
    const peerOf = (id) => target.list().find((c) => c.client === id)?.peerKey
    const console_ = createHostConsole({
      session: {
        listClients: target.list,
        kick: (id) => rtc.host.kick(peerOf(id)),
        setRole: (id, role) => role === 'view' && rtc.host.readOnly(peerOf(id))
      },
      revoke: () => false,
      panic,
      forward: () => {},
      quit: () => stop('host closed'),
      print: (line) => process.stderr.write(`\r\nsharesies: ${line}\r\n`)
    })
    askHost = console_.ask
    restore = takeKeyboard(process.stdin, (d) => console_.feed(d))
    print('Ctrl+] then: l list, k<n> kick, r<n> read only, p panic. Ctrl+C stops.')
  }

  return { port, host: rtc.host, usage: share.usage, panic, stop, audit }
}
