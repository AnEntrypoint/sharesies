import { fork, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import * as nostrTools from 'nostr-tools'
import { WebSocket } from 'ws'
import * as xstate from 'xstate'
import { createFSM, createTerminalGuest } from 'wireweave'
import { sign } from '../../src/zellous/events.js'
import { createWorld, person } from '../../src/zellous/fixtures.mjs'
import { browser, zellousGuest } from '../../src/zellous/live-fixtures.mjs'

const MINUTES = Number(process.env.MINUTES ?? 60)
const EVERY = Number(process.env.EVERY ?? 10)
const RATE = Number(process.env.RATE ?? 5)
const ENTRY = path.resolve(process.env.SHARESIES_DIR ?? fileURLToPath(new URL('../../', import.meta.url)))
const JOIN_MS = 30000
const BOUND = { join: 3000, dropped: 1000, closed: 5000 }
const self = fileURLToPath(import.meta.url)
const flooder = fileURLToPath(new URL('./flood.mjs', import.meta.url))
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function reaching(check, limit) {
  const began = Date.now()
  while (!(await check())) {
    if (Date.now() - began > limit) return null
    await wait(10)
  }
  return Date.now() - began
}

async function hosting() {
  const { runServer } = await import(pathToFileURL(path.join(ENTRY, 'src/server.js')).href)
  console.log = () => {}
  process.once('message', async (options) => {
    const host = await runServer({ command: 'sh', args: ['-c', 'while :; do date +%T; sleep 1; done'], localTTY: false, iceServers: [], confirmPairing: async () => true, expiresMs: 7200000, ...options })
    process.send({ ready: true })
    process.on('message', (what) => {
      if (what === 'memory') globalThis.gc()
      const used = process.cpuUsage()
      const memory = process.memoryUsage()
      process.send({ clients: host.clients().length, residentMB: Math.round(memory.rss / 1048576), heapMB: Math.round(memory.heapUsed / 1048576), cpuMs: (used.user + used.system) / 1000 })
    })
  })
  process.on('disconnect', () => process.exit(0))
}

async function measure() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-hour-'))
  const testnet = await createTestnet(3)
  const relay = spawn(process.execPath, [flooder, 'relay'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const urls = await new Promise((resolve) => relay.stdout.once('data', (data) => resolve(String(data).trim().split(' '))))
  const w = createWorld()
  const page = await browser(w, urls, undefined, { lasts: MINUTES * 60 + 1800 })
  const host = fork(self, ['host'], { execArgv: ['--expose-gc'], env: { ...process.env, SHARESIES_HOME: path.join(dir, 'home') }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const answer = () => new Promise((resolve) => host.once('message', resolve))
  const ready = answer()
  host.send({ pair: page.code, bootstrap: testnet.bootstrap, auditLog: path.join(dir, 'audit.log') })
  const sharer = await page.sharer()
  await ready
  const sample = (what = 'clients') => {
    const said = answer()
    host.send(what)
    return said
  }

  const watch = new WebSocket(urls[0])
  await new Promise((resolve) => watch.once('open', resolve))
  const presence = await new Promise((resolve) => {
    watch.on('message', (data) => {
      const [verb, , event] = JSON.parse(String(data))
      if (verb === 'EVENT' && event.tags.some((tag) => tag[0] === 'room')) resolve(event)
    })
    watch.send(JSON.stringify(['REQ', 'w', { kinds: [30078], authors: [w.host] }]))
  })
  watch.close()
  const tag = (name) => presence.tags.find((one) => one[0] === name)[1]
  const flood = spawn(process.execPath, [flooder, 'flood', urls[0], 'paired presence', String(RATE), w.host, tag('d').split(':')[1], tag('room'), tag('ns')], { stdio: ['ignore', 'pipe', 'inherit'] })
  let sent = '0 sent'
  flood.stdout.on('data', (data) => { sent = String(data).trim().split('\n').at(-1) })
  const started = Date.now()

  async function unclaimed() {
    const who = person()
    sharer.grant(who, 'view')
    const began = Date.now()
    const joined = await zellousGuest(w, who, urls)
    const got = await reaching(() => joined.seen.roles.length, JOIN_MS - (Date.now() - began))
    const took = got === null ? null : Date.now() - began
    if (took !== null) {
      sharer.kick(who)
      await reaching(async () => (await sample()).clients === 0, 10000)
    }
    await joined.close()
    return took
  }

  async function claimed() {
    const who = person()
    sharer.grant(who, 'view')
    await wait(1000)
    const guest = createTerminalGuest({ delegation: { host: w.host, session: w.session, server: w.server, cap: 'terminal', relays: urls, exp: w.seconds(600) }, nostrTools, xstate, fsm: createFSM(xstate), sign: async (t) => sign(who.secret, { kind: t.kind, createdAt: t.created_at, tags: t.tags, content: t.content }), joinMs: JOIN_MS })
    let shown = 0
    guest.addEventListener('output', () => { shown += 1 })
    const began = Date.now()
    guest.join().catch(() => {})
    await reaching(() => ['live', 'ended'].includes(guest.state), JOIN_MS)
    const row = { join: guest.state === 'live' ? Date.now() - began : null, output: null, dropped: null, closed: null }
    if (row.join !== null) {
      row.output = (await reaching(() => shown > 0, 10000)) === null ? null : Date.now() - began
      const at = Date.now()
      sharer.kick(who)
      await Promise.all([
        reaching(async () => (await sample()).clients === 0, 20000).then((ms) => { row.dropped = ms === null ? null : Date.now() - at }),
        reaching(() => guest.state === 'ended', 20000).then((ms) => { row.closed = ms === null ? null : Date.now() - at })
      ])
    }
    guest.leave()
    return row
  }

  const marks = [1, ...Array.from({ length: Math.floor(MINUTES / EVERY) }, (_, n) => (n + 1) * EVERY)]
  const shown = (ms) => (ms === null ? 'out' : ms)
  let held = true
  let last = { at: Date.now(), cpuMs: (await sample('memory')).cpuMs }
  console.log('| Minute | Strangers announced by the end of the row | Join with a claim, ms | Screen shows output, ms | Join without a claim, ms | Host dropped the removed guest, ms | Guest screen closed, ms | Host resident MB | Host heap after a collection MB | Host CPU, % of a core |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const minute of marks) {
    await wait(Math.max(0, started + minute * 60000 - Date.now()))
    const without = await unclaimed()
    const row = await claimed()
    const now = await sample('memory')
    const busy = Math.round((now.cpuMs - last.cpuMs) / (Date.now() - last.at) * 100)
    last = { at: Date.now(), cpuMs: now.cpuMs }
    held = held && row.join !== null && row.join <= BOUND.join && row.output !== null && row.dropped !== null && row.dropped <= BOUND.dropped && row.closed !== null && row.closed <= BOUND.closed
    console.log('| ' + [minute, parseInt(sent, 10), shown(row.join), shown(row.output), shown(without), shown(row.dropped), shown(row.closed), now.residentMB, now.heapMB, busy].join(' | ') + ' |')
  }
  console.log('flood: ' + sent + ' over ' + Math.round((Date.now() - started) / 60000) + ' minutes')
  console.log((held ? 'PASS' : 'FAIL') + ': every guest with a claim in within ' + BOUND.join + ' ms, dropped by the host within ' + BOUND.dropped + ' ms of its removal and its screen closed within ' + BOUND.closed + ' ms')
  flood.kill('SIGKILL')
  host.kill('SIGKILL')
  relay.kill('SIGKILL')
  page.relays.close()
  await testnet.destroy()
  fs.rmSync(dir, { recursive: true, force: true })
  process.exit(held ? 0 : 1)
}

if (process.argv[2] === 'host') await hosting()
else await measure()
