import { fork, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import { nip19 } from 'nostr-tools'
import { createPairing } from 'wireweave/capabilities'
import { createHostLink } from '../../web/src/host-link.js'
import { botWorld } from '../../src/bot/fixtures.mjs'
import { storeWorld } from '../../src/store/fixtures.mjs'
import { parseInvite, roomForHost } from '../../src/invite.js'
import { createRtcTransport } from '../../src/rtc-node.js'
import { restrictPeers } from '../../src/rtc-peers.js'
import { tagOf } from '../../src/zellous/events.js'
import { createWorld, startRelays } from '../../src/zellous/fixtures.mjs'
import { browser, pause, until, zellousGuest } from '../../src/zellous/live-fixtures.mjs'
import { meter } from './meter.mjs'

const SETTLE_MS = Number(process.env.SETTLE_MS ?? 60000)
const WINDOW_MS = Number(process.env.WINDOW_MS ?? 180000)
const entry = fileURLToPath(new URL('../../sharesies.mjs', import.meta.url))
const afterwards = []
const world = { after: (task) => afterwards.push(task) }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-measure-'))
const testnet = await createTestnet(3)
const common = (name) => ({ auditLog: path.join(dir, name + '.log'), bootstrap: testnet.bootstrap })

function started(name, mode, options) {
  const child = fork(fileURLToPath(new URL('./host.mjs', import.meta.url)), [], { env: { ...process.env, SHARESIES_HOME: path.join(dir, name) }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const next = (key) => new Promise((resolve, reject) => {
    const hear = (message) => {
      if (message.failed) reject(new Error(name + ': ' + message.failed))
      if (message[key] === undefined) return
      child.off('message', hear)
      resolve(message)
    }
    child.on('message', hear)
  })
  const ready = next('ready')
  child.send({ mode, options })
  afterwards.push(() => child.kill('SIGKILL'))
  return { child, ready, async sample() {
    const answer = next('sample')
    child.send('until')
    return (await answer).sample
  } }
}

async function webGuest(invite, relays) {
  const { seed, hostKey } = parseInvite(invite)
  const { session, relayPool, auth } = await createRtcTransport({ relays, iceServers: [] })
  restrictPeers(session, (peer) => peer === hostKey)
  const roles = []
  createHostLink({ session, invite: { seed, hostKey }, guestKey: auth.pubkey, onOutput() {}, onRole: (role) => roles.push(role), onResize() {}, onExit() {}, onNotice() {} })
  await session.connect(await roomForHost(hostKey), { displayName: 'guest' })
  afterwards.push(() => relayPool.disconnect())
  await until(() => roles.length, 'the browser guest is admitted', 40000)
}

const MODES = {
  'terminal share': async () => ({ host: started('share', 'share', common('share')), relays: [] }),
  '--web, no guest': async () => {
    const net = await startRelays()
    afterwards.push(() => net.close())
    return { host: started('web', 'web', { ...common('web'), relays: net.urls }), relays: net.relays }
  },
  '--web, one guest': async () => {
    const net = await startRelays()
    afterwards.push(() => net.close())
    const host = started('webg', 'web', { ...common('webg'), relays: net.urls })
    const { invites } = await host.ready
    await webGuest(invites[0], net.urls)
    return { host, relays: net.relays }
  },
  ...Object.fromEntries([false, true].map((guest) => ['--pair, ' + (guest ? 'one guest' : 'no guest'), async () => {
    const net = await startRelays()
    afterwards.push(() => net.close())
    const w = createWorld()
    const page = await browser(w, net.urls)
    const host = started('pair' + guest, 'pair', { ...common('pair' + guest), pair: page.code })
    const sharer = await page.sharer()
    await host.ready
    if (guest) {
      sharer.grant(w.guest, 'view')
      const joined = await zellousGuest(w, w.guest, net.urls)
      afterwards.push(joined.close ?? (() => {}))
      await until(() => joined.seen.roles.length, 'the Zellous guest is admitted', 40000)
    }
    await pause(1000)
    page.relays.close()
    return { host, relays: net.relays }
  }])),
  bot: async () => {
    const w = await botWorld(world)
    const pairing = await createPairing({ user: w.owner.pubkey, relays: w.net.urls, now: Date.now(), encodeBytes: nip19.encodeBytes })
    const { auditLog } = common('bot')
    const host = started('bot', 'bot', { auditLog, botFile: path.join(dir, 'bot.json'), pair: pairing.code, name: 'Build robot' })
    const answer = await w.answerFor(pairing)
    w.publish(w.owner, w.grantTemplate(w.owner, answer.offer.host))
    return { host, relays: w.net.relays }
  },
  store: async () => {
    const w = await storeWorld(world)
    const pairing = await w.pairing()
    const { auditLog } = common('store')
    const host = started('store', 'store', { auditLog, storeFile: path.join(dir, 'store.json'), storeDir: path.join(dir, 'blobs'), pair: pairing.code, name: 'Shelf' })
    const answer = await (async () => {
      let found = null
      await until(() => (found = w.everything().find((e) => e.kind === 30078 && tagOf(e, 'p') === w.admin.pubkey)), 'the store pairing answer', 30000)
      return found
    })()
    await w.publish(w.admin, w.grantTemplate(answer.pubkey))
    return { host, relays: w.net.relays }
  }
}

async function idle(name, make) {
  const { host, relays } = await make()
  await host.ready
  const counted = meter(relays)
  await pause(SETTLE_MS)
  counted.start()
  host.child.send('from')
  await pause(WINDOW_MS)
  const sample = await host.sample()
  return [name, { ...sample, relay: counted.of(host.child.pid, WINDOW_MS / 60000) }]
}

const timed = (args, until_) => new Promise((resolve, reject) => {
  const at = Date.now()
  const child = spawn(process.execPath, [entry, ...args], { env: { ...process.env, SHARESIES_HOME: path.join(dir, 'timed') }, stdio: ['ignore', 'pipe', 'inherit'] })
  const limit = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(args.join(' ') + ' took too long')) }, 30000)
  let seen = ''
  let took = null
  child.stdout.on('data', (data) => {
    seen += data
    if (took === null && until_.test(seen)) {
      took = Date.now() - at
      child.kill('SIGKILL')
    }
  })
  child.on('exit', () => {
    clearTimeout(limit)
    if (took === null) reject(new Error(args.join(' ') + ' ended without the line: ' + seen.slice(-300)))
    else resolve(took)
  })
})

const median = async (work) => {
  const all = []
  for (let n = 0; n < 7; n += 1) all.push(await work())
  return all.sort((a, b) => a - b)[3]
}

try {
  const bootstrap = testnet.bootstrap.flatMap((node) => ['--bootstrap', node.host + ':' + node.port])
  const start = {
    versionMs: await median(() => timed(['--version'], /\d+\.\d+\.\d+/)),
    inviteShownMs: await median(() => timed([...bootstrap, 'cat'], /--connect [0-9a-f]{64}/))
  }
  const results = await Promise.all(Object.entries(MODES).map(([name, make]) => idle(name, make)))
  console.log('MEASURED ' + JSON.stringify({ node: process.versions.node, cpus: os.cpus().length, arch: process.arch, settleMs: SETTLE_MS, windowMs: WINDOW_MS, start, idle: Object.fromEntries(results) }))
} catch (err) {
  console.log('FAIL ' + err.stack)
  process.exitCode = 1
} finally {
  for (const task of afterwards.reverse()) await Promise.race([task(), pause(5000)])
  await testnet.destroy()
  fs.rmSync(dir, { recursive: true, force: true })
  process.exit()
}
