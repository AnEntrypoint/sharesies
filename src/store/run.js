import path from 'node:path'
import { createAuditLog } from '../audit.js'
import { forNow, forGood, stoppingOnError } from '../exit-status.js'
import { stateDir } from '../identity.js'
import { roomForHost } from '../invite.js'
import { LIMITS } from '../limits.js'
import { leaveUnannounced, readPresence, restrictPeers } from '../rtc-peers.js'
import { FRAME, encodeFrame } from '../rtc-protocol.js'
import { createRtcTransport } from '../rtc-node.js'
import { wireRtcTransport } from '../rtc-server.js'
import { encodeMessage } from '../forward/messages.js'
import { confirmAtTerminal } from '../bot/prompts.js'
import { createRelaySet } from '../zellous/relays.js'
import { createSharedSockets } from '../zellous/shared-sockets.js'
import { MAX_RELAYS, allowedRelay, publicKeyOf } from '../zellous/events.js'
import { hostIceServers, turnSetting } from '../turn.js'
import { createStorePolicy } from './policy.js'
import { openDisk } from './disk.js'
import { createStoreAudit } from './audit.js'
import { createStoreHost } from './serve.js'
import { sweep } from './removal.js'
import { pairStore, storeSummary } from './pair.js'
import { loadStore, saveStore, storeDir, storeFile, switched } from './settings.js'
import { forGuest } from '../notices.js'

const GRANT_WAIT_MS = 20000
const EVALUATE_MS = 1000
const SWEEP_MS = 60000
const FLUSH_MS = 10000
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const confirmStore = (who, streams) => confirmAtTerminal(storeSummary(who), streams)

async function paired(opts, saved, file, print, now) {
  const name = opts.name ?? saved?.name
  if (!name) throw new Error('--pair needs --name "<what the store is called>"')
  const made = await pairStore({ code: opts.pair, name, key: saved ? Buffer.from(saved.key, 'hex') : undefined, confirm: opts.confirmPairing ?? confirmStore, print, now, retryMs: opts.retryMs })
  if (saved && (saved.admin !== made.admin || saved.server !== made.server)) throw forGood(file + ' belongs to a store paired with another admin or server; give this one its own --store-file and --store-dir')
  return { ...saved, v: 1, key: Buffer.from(made.key).toString('hex'), name, admin: made.admin, server: made.server, relays: made.relays, dir: saved?.dir ?? path.resolve(opts.storeDir ?? storeDir()) }
}

export async function runStore(opts = {}) {
  const now = opts.now ?? Date.now
  const print = opts.print ?? ((line) => console.log(line))
  const file = storeFile(opts.storeFile)
  let saved = loadStore(file)
  const settings = (held) => ({ quarantine: switched(opts.quarantine, held?.quarantine, '--quarantine'), approve: switched(opts.approveDepositors, held?.approve, '--approve-depositors') })
  settings(saved)
  if (saved && opts.storeDir !== undefined && path.resolve(opts.storeDir) !== saved.dir) throw forGood('this store keeps its files in ' + saved.dir)
  if (opts.pair !== undefined) {
    saved = await paired(opts, saved, file, print, now)
    saveStore(file, { ...saved, ...settings(saved) })
  }
  if (!saved) throw forGood('no store yet: make a code in Zellous and run: sharesies store --pair <code> --name "<name>"')
  saved = { ...saved, ...settings(saved) }
  saveStore(file, saved)

  const key = Buffer.from(saved.key, 'hex')
  const store = publicKeyOf(key)
  const own = stoppingOnError(() => turnSetting({ turn: opts.turn, turnConfig: opts.turnConfig }))
  const disk = stoppingOnError(() => openDisk(saved.dir, { running: true, ...(opts.floor === undefined ? {} : { floor: opts.floor }) }))
  const local = createAuditLog({ file: opts.auditLog || path.join(stateDir(), 'audit.log') })

  let host = null
  const sockets = createSharedSockets()
  let relays = createRelaySet(saved.relays, { WebSocketImpl: sockets })
  const watch = () => createStorePolicy({ relays, key, server: saved.server, admin: saved.admin, guests: () => host?.guests() ?? [], now, probeMs: opts.probeMs, healthAt: opts.healthAt, addressOk: opts.addressOk })
  let rules = watch()
  const deadline = Date.now() + (opts.grantWaitMs ?? GRANT_WAIT_MS)
  rules.start()
  while (!rules.grant() || rules.health() !== 'full') {
    if (Date.now() > deadline) {
      const why = rules.refusal()
      const refused = rules.health() === 'full'
      rules.close()
      relays.close()
      if (refused) throw forGood('this store cannot serve: ' + why + '; check the server settings in Zellous, or pair again')
      throw forNow('this store cannot serve: the relays cannot be read')
    }
    await pause(200)
  }
  const wanted = (rules.state().rules?.relays ?? []).filter(allowedRelay)
  const all = [...new Set([...saved.relays, ...wanted])].slice(0, MAX_RELAYS)
  if (all.length > saved.relays.length) {
    const wider = createRelaySet(all, { WebSocketImpl: sockets })
    for (const event of relays.events()) wider.add(event)
    rules.close()
    relays.close()
    relays = wider
    rules = watch()
    await rules.start()
  }

  const audit = createStoreAudit({ key, server: saved.server, state: rules.state, publish: (event) => relays.publish(event), local, now })
  const rtc = await createRtcTransport({ signalingSeed: saved.key, relays: all, sockets, ...(own ? { iceServers: hostIceServers(own) } : {}) })
  let wired = null
  host = createStoreHost({
    policy: rules,
    disk,
    audit,
    now,
    hostKey: rtc.auth.pubkey,
    secretKey: rtc.auth.privkey,
    settings: () => loadStore(file) ?? saved,
    limits: opts.limits,
    send: (peerKey, payload) => rtc.session.send(peerKey, encodeFrame(FRAME.FORWARD, payload)),
    backlog: (peerKey) => rtc.session.peers?.get(peerKey)?.dc?.bufferedAmount ?? 0,
    drop: (peerKey, reason) => {
      rtc.session.send(peerKey, encodeFrame(FRAME.NOTICE, forGuest(reason)))
      wired.drop(peerKey)
    },
    relayAdd: (event) => relays.add(event),
    onFault: (request, code) => print('store: a ' + request + ' request failed (' + code + '). Check the disk and the folder of the store, then its audit log')
  })
  const welcome = (peerKey, subject) => {
    const grant = rules.grant()
    const channels = grant.channels.filter((channel) => rules.view(subject, channel))
    rtc.session.send(peerKey, encodeFrame(FRAME.FORWARD, encodeMessage({ t: 'welcome', id: 0, channels, deposit: channels.filter((channel) => rules.mayDeposit(subject, channel)), perFile: grant.perFile })))
  }
  const gate = {
    challenge: (peerKey) => host.challenge(peerKey),
    authenticate(peerKey, text) {
      const answered = host.answer(peerKey, text)
      if (!answered.ok) return answered
      wired.admit(peerKey, { name: answered.subject.slice(0, 12), role: 'viewer' })
      welcome(peerKey, answered.subject)
      rules.probe()
      return answered
    },
    permits: (peerKey) => host.permits(peerKey),
    claimed: (peerKey, claim) => host.claimed(peerKey, claim),
    gone: (peerKey) => host.gone(peerKey)
  }
  const session = {
    addClient: () => true,
    removeClient: (client) => host.gone(client.peerPubkey),
    forward: (client, payload) => host.message(client.peerPubkey, payload),
    input() {},
    requestResize() {}
  }
  wired = wireRtcTransport(session, rtc.session, { gate, audit: local, limits: LIMITS })
  restrictPeers(rtc.session, wired.allows, wired.connecting)
  readPresence(rtc.session, wired.announced)
  leaveUnannounced(rtc.session)
  await rtc.session.connect(await roomForHost(store), { displayName: 'store' })

  const clean = async () => {
    for (const gone of await sweep({ policy: rules, disk, now, keepMs: opts.keepMs })) audit.deleted(gone)
  }
  const quietly = (task) => () => task().catch((err) => print('store: ' + err.message))
  const timers = [
    setInterval(quietly(host.evaluate), opts.evaluateMs ?? EVALUATE_MS),
    setInterval(quietly(clean), opts.sweepMs ?? SWEEP_MS),
    setInterval(audit.flush, opts.flushMs ?? FLUSH_MS)
  ]
  for (const timer of timers) timer.unref?.()
  audit.started()
  local.record('store-started', { channels: rules.grant().channels })

  print('')
  print('sharesies store "' + saved.name + '" serves: ' + rules.grant().channels.join(', '))
  print('Files are kept in ' + saved.dir + '. You keep what members deposit, and you answer for it.')
  print('New deposits: ' + (saved.quarantine ? 'held until you release them' : 'served at once') + (saved.approve ? '; each new depositor waits for your approval' : ''))

  let stopping = null
  const stop = () => {
    stopping ??= (async () => {
      for (const timer of timers) clearInterval(timer)
      host.close()
      wired.stop()
      await rtc.session.disconnect().catch(() => {})
      rtc.relayPool.disconnect()
      audit.flush()
      local.record('store-stopped', {})
      await pause(500)
      rules.close()
      relays.close()
    })()
    return stopping
  }
  return { pubkey: store, server: saved.server, file, dir: saved.dir, disk, host, policy: rules, sweep: clean, flush: audit.flush, stop }
}
