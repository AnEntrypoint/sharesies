import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import createTestnet from 'hyperdht/testnet.js'
import { WebSocket, WebSocketServer } from 'ws'
import { verifyEvent } from 'nostr-tools'
import { EphemeralRelay } from 'wireweave/ephemeral-relay'
import { runServer } from '../src/server.js'
import { guestName, parseInvite } from '../src/invite.js'

const dir = path.dirname(fileURLToPath(import.meta.url))
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json' }
const STEP_MS = 40000

setTimeout(() => {
  console.log('[RESULT] FAIL: the browser check ran out of time')
  process.exit(1)
}, 240000).unref()

const pages = http.createServer((req, res) => {
  const name = req.url.split('?')[0]
  const file = path.join(dir, name === '/' ? 'index.html' : name.slice(1))
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }).end(data)
  })
})
await new Promise((resolve) => pages.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + pages.address().port + '/'
const relay = new EphemeralRelay({ WebSocketServer, verifyEvent })
while (!relay.port) await new Promise((resolve) => setTimeout(resolve, 25))
const testnet = await createTestnet(3)
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-browser-'))
const host = await runServer({ command: 'sh', input: true, dangerShell: true, web: true, localTTY: false, bootstrap: testnet.bootstrap, relays: [relay.url], iceServers: [], webBase: base, auditLog: path.join(scratch, 'audit.log') })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })

function blockDirectPath({ hostKey }) {
  const bare = (description) => ({ type: description.type, sdp: String(description.sdp).replace(/^a=candidate:.*\r?\n/gm, '') })
  let held
  Object.defineProperty(window, '__sharesiesDebugSession', {
    configurable: true,
    get: () => held,
    set(session) {
      held = session
      const publish = session._publishSignal.bind(session)
      session._publishSignal = (to, type, data, ...rest) => {
        if (to !== hostKey) return publish(to, type, data, ...rest)
        if (type === 'ice') return Promise.resolve()
        return publish(to, type, type === 'offer' || type === 'answer' ? bare(data) : data, ...rest)
      }
      const apply = session._applySignal.bind(session)
      session._applySignal = (from, data) => {
        if (from !== hostKey || String(data.type).startsWith('carry-')) return apply(from, data)
        if (data.type === 'ice') return
        return apply(from, data.type === 'offer' || data.type === 'answer' ? { ...data, data: bare(data.data) } : data)
      }
    }
  })
}

async function join(invite, { blocked = false } = {}) {
  const context = await browser.newContext()
  await context.routeWebSocket(/^wss?:/, (route) => {
    const upstream = new WebSocket(relay.url)
    const waiting = []
    upstream.on('open', () => waiting.splice(0).forEach((m) => upstream.send(m)))
    upstream.on('message', (data) => route.send(data.toString()))
    route.onMessage((m) => (upstream.readyState === WebSocket.OPEN ? upstream.send(m) : waiting.push(m)))
    route.onClose(() => upstream.close())
  })
  const page = await context.newPage()
  if (blocked) await page.addInitScript(blockDirectPath, { hostKey: parseInvite(invite).hostKey })
  await page.goto(base)
  await page.fill('#seed-input', invite)
  await page.getByRole('button', { name: 'Join session' }).click()
  return page
}

const status = (page, text) => page.waitForFunction((wanted) => document.getElementById('status').textContent.includes(wanted), text, { timeout: STEP_MS })
const screen = (page) => page.evaluate(() => {
  const buffer = window.__sharesiesTerm.buffer.active
  return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '').join('\n')
})
const shows = (page, text) => page.waitForFunction((wanted) => {
  const buffer = window.__sharesiesTerm?.buffer.active
  return !!buffer && Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '').join('\n').includes(wanted)
}, text, { timeout: STEP_MS })

async function typeLine(page, line) {
  await page.bringToFront()
  await page.locator('#terminal').click()
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}

let code = 1
try {
  const [view, input] = host.invites.map((i) => i.webUrl.split('#')[1])
  const typist = await join(input)
  await status(typist, 'Connected')
  const { seed, hostKey } = parseInvite(input)
  const named = await Promise.all(relay.events.map(async (event) => JSON.parse(event.content || '{}').name === await guestName(seed, hostKey, event.pubkey)))
  if (!named.includes(true)) throw new Error('the page did not announce itself with a proof of its invite')
  console.log('PASS the page announces itself with a proof of its invite')
  await typeLine(typist, 'echo EARLIER_$((20+3))')
  await shows(typist, 'EARLIER_23')
  console.log('PASS a guest with an input invite joins from the first screen and runs a command')

  const viewer = await join(view)
  await status(viewer, 'Connected (read-only)')
  await shows(viewer, 'EARLIER_23')
  console.log('PASS a late read-only guest sees the current screen')

  await typeLine(viewer, 'echo VIEWER_$((1+1))')
  await typeLine(typist, 'echo LIVE_$((4+4))')
  await shows(viewer, 'LIVE_8')
  if ((await screen(viewer)).includes('VIEWER_2')) throw new Error('read-only typing reached the shell')
  console.log('PASS the read-only guest sees live output and its typing goes nowhere')

  const lost = await join('1'.repeat(64) + '.' + '2'.repeat(64))
  await lost.waitForFunction(() => document.getElementById('status').textContent.includes('No host found yet'), null, { timeout: 45000 })
  await shows(lost, 'Ask whether sharing is still running there')
  console.log('PASS a guest whose host is not there is told what to check')

  const stranded = await join(input, { blocked: true })
  await status(stranded, 'Connected, through another guest')
  await shows(stranded, 'LIVE_8')
  await typeLine(stranded, 'echo PASSED_$((5+5))')
  await shows(stranded, 'PASSED_10')
  await shows(typist, 'PASSED_10')
  const passers = await Promise.all([typist, viewer].map((page) => page.getAttribute('#pass-on-row', 'data-carrying')))
  if (!passers.includes('1')) throw new Error('no other page says it is passing the connection on: ' + passers)
  console.log('PASS a guest with no direct path watches and types through another guest')
  await stranded.close()

  for (const page of [typist, viewer]) await page.uncheck('#pass-on')
  const unreached = await join(input, { blocked: true })
  await status(unreached, 'cannot reach each other')
  await shows(unreached, 'block a direct connection')
  console.log('PASS with nobody passing it on, the page says that this pair cannot connect and why')
  await unreached.close()

  host.revoke('view')
  await status(viewer, 'The host ended your access: revoked')
  await new Promise((resolve) => setTimeout(resolve, 2000))
  await status(viewer, 'The host ended your access: revoked')
  console.log('PASS revoking the invite drops the guest and the reason stays on screen')
  code = 0
  console.log('[RESULT] PASS')
} catch (err) {
  console.log('[RESULT] FAIL: ' + err.message)
} finally {
  await browser.close()
  await host.stop()
  await testnet.destroy()
  relay.close()
  pages.close()
  fs.rmSync(scratch, { recursive: true, force: true })
  process.exit(code)
}
