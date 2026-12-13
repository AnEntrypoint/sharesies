import { performance } from 'node:perf_hooks'
import { carryFrame, carryCipher, throwaway } from '../../src/carry.js'
import { carryShare, until } from '../../src/carry-fixtures.mjs'
import { FRAME } from '../../src/rtc-protocol.js'

const cleanups = []
const t = { after: (fn) => cleanups.push(fn) }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (check, ms = 120000) => {
  const end = performance.now() + ms
  while (!check()) {
    if (performance.now() > end) throw new Error('timed out')
    await sleep(1)
  }
}
const sorted = (list) => [...list].sort((a, b) => a - b)
const pick = (list, p) => sorted(list)[Math.min(list.length - 1, Math.floor(p * list.length))]
const r2 = (n) => Math.round(n * 100) / 100

const alice = await throwaway()
const bob = await throwaway()
const room = 'cost'
const hostKey = 'h'.repeat(64)
const guestKey = 'g'.repeat(64)
const sealer = await carryCipher({ mine: alice, theirs: bob.key, room, hostKey, guestKey, side: 'host' })
const opener = await carryCipher({ mine: bob, theirs: alice.key, room, hostKey, guestKey, side: 'guest' })
const body = new Uint8Array(1024).fill(65)
const boxes = []
let sealMs = 0
for (let i = 0; i < 4000; i += 1) {
  const began = performance.now()
  boxes.push(await sealer.seal(body))
  sealMs += performance.now() - began
}
let openMs = 0
for (const box of boxes) {
  const began = performance.now()
  const plain = await opener.open(box)
  openMs += performance.now() - began
  if (!plain || plain.length !== body.length) throw new Error('a sealed frame did not open')
}
const frameBytes = carryFrame(guestKey, boxes[0]).length
const cipher = {
  frames: boxes.length,
  bytesPerFrame: body.length,
  sealUsPerFrame: r2((sealMs / boxes.length) * 1000),
  openUsPerFrame: r2((openMs / boxes.length) * 1000),
  overheadBytesPerFrame: frameBytes - body.length,
  overheadPercentAt1KiB: r2(((frameBytes - body.length) / body.length) * 100)
}

const share = await carryShare(t)
const carrier = await share.join({ invite: 'view' })
await until(() => carrier.role === 'view', 'the carrier is admitted')
const direct = await share.join({ invite: 'view' })
await until(() => direct.role === 'view', 'the direct guest is admitted')
const carried = await share.join({ invite: 'view', blocked: true })
await until(() => carried.role === 'view', 'the carried guest is admitted')
await until(() => carried.through === carrier.key, 'the carried guest is passed on')

const latency = { direct: [], carried: [] }
for (let i = 0; i < 40; i += 1) {
  for (const [name, guest] of [['direct', direct], ['carried', carried]]) {
    const mark = 'LAT' + name + i + 'Z'
    const began = performance.now()
    share.app.print(mark)
    await waitFor(() => guest.screen.includes(mark))
    latency[name].push(performance.now() - began)
    await sleep(30)
  }
}

const cpuStart = process.cpuUsage()
const sustainPiece = 'x'.repeat(40000)
const sustainCount = 150
const seenBefore = carrier.seen.length
const directBefore = direct.screen.length
const carriedBefore = carried.screen.length
const lostBefore = carried.lost
const wall0 = performance.now()
for (let i = 0; i < sustainCount; i += 1) {
  share.app.print(sustainPiece)
  await sleep(200)
}
const sustainOffered = sustainPiece.length * sustainCount
await waitFor(() => direct.screen.length - directBefore >= sustainOffered)
const directMs = performance.now() - wall0
await waitFor(() => carried.screen.length - carriedBefore >= sustainOffered, 120000)
const carriedMs = performance.now() - wall0
const sustainCpu = process.cpuUsage(cpuStart)
const sustainLost = carried.lost - lostBefore
const sustainRelayed = carrier.seen.slice(seenBefore).filter((frame) => frame[0] === FRAME.CARRY).reduce((sum, frame) => sum + frame.length, 0)

const overloadPiece = 'o'.repeat(65536)
const overloadCount = 200
const carriedAtOverload = carried.screen.length
const lostAtOverload = carried.lost
const overloadWall = performance.now()
for (let i = 0; i < overloadCount && carried.lost === lostAtOverload; i += 1) {
  share.app.print(overloadPiece)
  await sleep(64)
}
await waitFor(() => carried.lost > lostAtOverload, 60000)
const overloadMs = performance.now() - overloadWall
const overloadArrived = carried.screen.length - carriedAtOverload
const cpu = sustainCpu
const cpuMs = (cpu.user + cpu.system) / 1000

const report = {
  cipher,
  latencyMs: {
    direct: { median: r2(pick(latency.direct, 0.5)), p95: r2(pick(latency.direct, 0.95)) },
    carried: { median: r2(pick(latency.carried, 0.5)), p95: r2(pick(latency.carried, 0.95)) }
  },
  sustained200KiBPerSecond: {
    offeredKiB: sustainOffered / 1024,
    directSeconds: r2(directMs / 1000),
    carriedSeconds: r2(carriedMs / 1000),
    carriedLagSeconds: r2((carriedMs - directMs) / 1000),
    carriedLost: sustainLost,
    carrierRelayedKiB: r2(sustainRelayed / 1024),
    carrierBytesPerOfferedByte: r2(sustainRelayed / sustainOffered),
    processCpuMsPerOfferedMiB: r2(cpuMs / (sustainOffered / 1024 / 1024)),
    processCpuMsTotal: r2(cpuMs),
    wallMs: r2(carriedMs)
  },
  overloadAbout1MiBPerSecond: {
    carriedArrivedKiB: r2(overloadArrived / 1024),
    secondsUntilCarriedLost: r2(overloadMs / 1000),
    carriedLost: carried.lost - lostAtOverload
  }
}
console.log(JSON.stringify(report, null, 2))
for (const fn of cleanups) await fn().catch(() => {})
process.exit(0)
