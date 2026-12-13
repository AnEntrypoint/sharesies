import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { challengeAnswerFor, guestPassFor } from 'wireweave/capabilities'
import { createRtcTransport } from '../src/rtc-node.js'
import { restrictPeers } from '../src/rtc-peers.js'
import { roomForHost } from '../src/invite.js'
import { FRAME, encodeFrame, decodeFrame, decodeText } from '../src/rtc-protocol.js'
import { encodeMessage, readMessage } from '../src/forward/messages.js'
import { createRelaySet } from '../src/pairing/relays.js'

const LIVE = process.env.ZELLOUS_LIVE || 'https://anentrypoint.github.io/zellous/nostr-chat/'
const ROUNDS = Number(process.env.ROUNDS || 2)
const SOAK_MINUTES = Number(process.env.SOAK_MINUTES || 0)
const BEAT_MS = Number(process.env.BEAT_MS || 300000)
if (SOAK_MINUTES) process.env.ONLY = 'terminal'
const root = fileURLToPath(new URL('..', import.meta.url))
const entry = process.env.SHARESIES_ENTRY || path.join(root, 'sharesies.mjs')
const RELEASE_FILE = /^npx -y https:\/\/github\.com\/AnEntrypoint\/sharesies\/releases\/download\/v([\d.]+)\/sharesies-\1\.tgz /
const scratch = fs.mkdtempSync(path.join(process.env.SCRATCH || os.tmpdir(), 'zellous-live-'))
const hosts = []
const failed = []
let browser
let at = 'start'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (name, ok, detail = '') => {
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '  ' + String(detail).replace(/\s+/g, ' ').slice(0, 400)))
  if (!ok) failed.push(name)
  return ok
}
const eventually = async (fn, ms = 30000) => {
  const deadline = Date.now() + ms
  for (;;) {
    try { if (await fn()) return true } catch {}
    if (Date.now() > deadline) return false
    await wait(250)
  }
}
const must = async (name, fn, ms, detail) => {
  const ok = await eventually(fn, ms)
  check(name, ok, ok ? '' : await detail?.())
  if (!ok) throw new Error('stopping after: ' + name)
}
const strip = (text) => text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '')

const cleanup = async () => {
  for (const host of hosts) host.stop()
  await Promise.race([browser?.close(), wait(5000)]).catch(() => {})
  await wait(500)
  fs.rmSync(scratch, { recursive: true, force: true })
}
setTimeout(() => {
  console.log('FAIL  the live check ran out of time at ' + at)
  cleanup().finally(() => process.exit(1))
}, 600000 + SOAK_MINUTES * 60000).unref()

const REAL = process.env.SANDBOX === 'real'
const appNode = process.env.APP_NODE || process.execPath
const appDir = path.join(scratch, 'app')
fs.mkdirSync(appDir)
const appFile = path.join(appDir, 'echo-app.mjs')
const outsideFile = path.join(scratch, 'outside-the-working-directory')
fs.writeFileSync(outsideFile, 'not for guests')
fs.writeFileSync(appFile, `import { existsSync } from 'node:fs'
process.stdout.write('READY-' + (40 + 2) + '\\n')
let held = ''
process.stdin.on('data', (d) => {
  held += d
  const lines = held.split(/[\\r\\n]/)
  held = lines.pop()
  for (const line of lines) {
    if (line === 'peek') process.stdout.write('PEEK<' + (existsSync(process.argv[2]) ? 'SEEN' : 'HIDDEN') + '>\\n')
    else if (line) process.stdout.write('GOT<' + line.toUpperCase() + '>\\n')
  }
})
`)

const standIn = path.join(scratch, 'stand-in')
fs.mkdirSync(standIn)
fs.writeFileSync(path.join(standIn, 'bwrap'), '#!/bin/sh\n[ "$1" = --version ] && { echo "bubblewrap 0.11.1"; exit 0; }\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 })

const runHost = (words, { before = [], env = {} } = {}) => {
  const command = [process.execPath, entry, ...words].map((w) => "'" + w + "'").join(' ')
  const child = spawn('script', ['-qfec', command, '/dev/null'], { detached: true, cwd: scratch, env: { PATH: [...before, process.env.PATH].join(path.delimiter), HOME: scratch, SHARESIES_HOME: path.join(scratch, 'home'), TERM: 'xterm', COLUMNS: '100', LINES: '30', ...env } })
  const host = { child, text: '', exited: false }
  child.stdout.on('data', (d) => { host.text += strip(String(d)) })
  child.stderr.on('data', (d) => { host.text += strip(String(d)) })
  child.on('exit', () => { host.exited = true })
  host.type = (text) => child.stdin.write(text)
  host.tail = () => host.text.replace(/hook\/[0-9a-f]{64}/g, 'hook/(token)').slice(-500)
  host.stop = () => { if (!host.exited) try { process.kill(-child.pid, 'SIGKILL') } catch {} }
  hosts.push(host)
  return host
}

try {
  console.log('sharesies at ' + execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() + ', page ' + LIVE)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
  const errors = []
  const makeThrowawayKey = async (page) => {
    await page.locator('.ov-auth-backdrop').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
    if (!(await page.locator('.ov-auth-backdrop').isVisible().catch(() => false))) return
    const press = (text) => page.evaluate((label) => [...document.querySelectorAll('.ov-auth-backdrop button')].find((b) => b.innerText.includes(label))?.click(), text)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await press('Make a new key')
      if (await page.waitForFunction(() => [...document.querySelectorAll('.ov-auth-backdrop button')].some((b) => b.innerText.includes('Generate new key')), null, { timeout: 4000 }).then(() => true, () => false)) break
    }
    await press('Generate new key')
    for (const end = Date.now() + 30000; Date.now() < end && (await page.evaluate(() => !!document.querySelector('.ov-auth-backdrop, #firstRun, #frSkip'))); ) {
      await page.evaluate(() => document.querySelector('#frSkip')?.click())
      await page.waitForTimeout(300)
    }
    if (await page.evaluate(() => !!document.querySelector('.ov-auth-backdrop'))) throw new Error('the key prompt stayed on the page')
  }
  const open = async (who, query = '') => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => errors.push(who + ': ' + e.message))
    await page.addLocatorHandler(page.locator('#frSkip'), (skip) => skip.evaluate((button) => button.click()))
    await page.goto(LIVE + query)
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 60000 })
    await makeThrowawayKey(page)
    return page
  }
  const general = (page) => page.locator('.ca-rail-channels a', { hasText: 'general' }).first()
  const inGeneral = (page, sid) => page.waitForFunction((s) => (!s || window.state.currentServerId === s) && (window.state.channels || []).some((c) => c.name === 'general'), sid, { timeout: 60000 })
  const ids = (page) => page.evaluate(() => ({ pubkey: window.state.nostrPubkey, server: window.state.currentServerId }))

  at = 'server'
  const owner = await open('owner')
  const name = 'sharesies check ' + randomBytes(3).toString('hex')
  await owner.locator('.ca-rail-server-add:visible').first().click()
  const box = owner.getByRole('dialog', { name: /Create a server/i })
  await box.locator('input[type=text], input:not([type])').first().fill(name)
  await box.locator('input[type=text], input:not([type])').first().press('Enter')
  await owner.waitForFunction((n) => (window.state.servers || []).some((s) => s.id === window.state.currentServerId && s.name === n), name, { timeout: 60000 })
  await inGeneral(owner)
  await general(owner).click()
  const mineIds = await ids(owner)
  const guest = await open('guest', '?room=' + encodeURIComponent(mineIds.server))
  await guest.locator('#serverJoinPreviewModal button', { hasText: /join/i }).last().click({ timeout: 60000 })
  await inGeneral(guest, mineIds.server)
  await general(guest).click()
  const guestKey = (await ids(guest)).pubkey
  check('a second person joins the throwaway server from its link', true)

  if (process.env.ONLY !== 'bot') {
  const openShare = async () => {
    await general(owner).click({ button: 'right' })
    await owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: owner.locator('.ds-ep-ctxmenu-label', { hasText: /^Share a terminal$/ }) }).click({ timeout: 8000 })
    await owner.locator('#pairCommand').waitFor()
    const printed = await owner.locator('#pairCommand').inputValue()
    check('the share dialog prints the command of a release file', RELEASE_FILE.test(printed), printed)
    return printed.match(/--pair (zpair1[0-9a-z]+)/)[1]
  }
  const pairAnswered = async (words, where) => {
    const host = runHost(['--pair', await openShare(), ...words], where)
    await must('the host reads the code and asks', () => host.text.includes('Type yes to continue'), 60000, host.tail)
    host.type('yes\r')
    await must('the page shows the answer', async () => (await owner.locator('#pairWords').count()) === 1, 60000, async () => host.tail() + ' | ' + await owner.locator('#pairStatus').innerText())
    const shown = (await owner.locator('#pairWords').innerText()).trim()
    check('the six words match at both ends', host.text.includes('Fingerprint: ' + shown), shown + ' | ' + host.tail())
    const dialog = (await owner.locator('#shareTerminalModal').innerText()).replace(/\s+/g, ' ')
    return { host, dialog }
  }
  const pairWith = async (words, { typing = false, hours = 0, ...where } = {}) => {
    const { host, dialog } = await pairAnswered(words, where)
    if (typing) await owner.locator('#pairTyping').check()
    if (hours) await owner.locator('#pairHours').selectOption(String(hours))
    await owner.locator('#pairConfirm').click()
    await owner.locator('#pairEnd').waitFor()
    return { host, dialog }
  }

  at = 'typing without a sandbox'
  const bare = await pairAnswered(['--input', appNode, appFile])
  check('without a sandbox or the danger flag the page lets people watch only and says how to allow typing', await owner.locator('#pairTyping').isDisabled() && /not in a sandbox.*only watch.*--sandbox.*--danger-shell/i.test(bare.dialog), bare.dialog)
  await owner.locator('#pairClose').click()
  bare.host.stop()

  at = 'typing accepted without a sandbox'
  const accepted = await pairAnswered(['--input', '--danger-shell', appNode, appFile])
  check('with the danger flag the page offers typing and says what it means', await owner.locator('#pairTyping').isEnabled() && /not sandboxed.*acts as you/i.test(accepted.dialog), accepted.dialog)
  await owner.locator('#pairClose').click()
  accepted.host.stop()

  at = 'terminal pairing'
  console.log(REAL ? '      typing is walked with the bubblewrap of this machine' : '      typing is walked with a stand-in for bubblewrap that contains nothing')
  const contained = ['--input', '--sandbox-kind', 'bwrap', '--cwd', appDir, '--app', appNode + ' ' + appFile + ' ' + outsideFile]
  const sealLog = path.join(scratch, 'seals.jsonl')
  const taps = ['seal-tap.mjs', ...(SOAK_MINUTES ? ['soak-tap.mjs'] : [])].map((name) => '--import=' + path.join(root, 'web', name))
  const tapped = { ...(SOAK_MINUTES ? { hours: 8 } : {}), env: { SEAL_TAP: sealLog, SOAK_DIR: scratch, NODE_OPTIONS: taps.join(' ') } }
  const { host } = await pairWith(contained, { typing: true, before: REAL ? [] : [standIn], ...tapped })
  await must('the host takes the signed share and starts', () => /Ctrl\+C closes sharesies|Ctrl\+\]/.test(host.text), 60000, host.tail)
  await owner.locator('#pairClose').click()
  host.type('own-line\r')
  await must('the sharer types into the shared program', () => host.text.includes('GOT<OWN-LINE>'), 15000, host.tail)

  const bar = (page) => page.locator('.ds-g3-termbar').first()
  const barText = (page) => bar(page).innerText().catch(() => '')
  at = 'view'
  await must('the member sees the share with no access', async () => /no access yet/.test(await barText(guest)), 60000, () => barText(guest))
  await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click()
  await owner.locator('#accessPerson').fill(nip19.npubEncode(guestKey))
  await owner.locator('#accessGive').click()
  await must('the sharer gives that person viewing access', async () => (await owner.locator('#accessList [data-grantee="' + guestKey + '"]').count()) === 1, 30000, () => owner.locator('#accessStatus').innerText())
  await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click()
  await must('the member is told they may watch', async () => /You may watch/.test(await barText(guest)), 60000, () => barText(guest))
  const joined = Date.now()
  await guest.getByRole('button', { name: /^Watch the terminal/ }).click()
  const panel = guest.locator('.ds-g3-termpanel')
  const panelText = () => panel.innerText().catch(() => '')
  const screen = () => guest.locator('[data-terminal-view] .xterm-rows').innerText().catch(() => '')
  await must('the viewer connects through public relays', async () => (await panel.getAttribute('data-state')) === 'live', 90000, async () => await panelText() + ' | ' + host.tail())
  console.log('      connected in ' + (Date.now() - joined) + ' ms')
  await must('the viewer sees the screen from before joining', async () => /GOT<OWN-LINE>/.test(await screen()), 20000, screen)
  host.type('live-line\r')
  await must('the viewer sees new output', async () => /GOT<LIVE-LINE>/.test(await screen()), 20000, screen)
  const sealed = fs.readFileSync(sealLog, 'utf8').trim().split('\n').map(JSON.parse)
  const signals = (way) => sealed.filter((one) => one.what === 'signal' && one.way === way)
  const answers = sealed.filter((one) => one.what === 'answer' && one.way === 'out')
  check('the page asks for a sealed answer, and no answer on the relays names the program or how it is contained', sealed.some((one) => one.what === 'opens') && answers.length > 0 && answers.every((one) => one.keys.includes('sealed') && !one.keys.includes('label') && !one.keys.includes('sandbox')), JSON.stringify(answers))
  check('the connection signals of the host and of the page are sealed', ['out', 'in'].every((way) => signals(way).length > 0 && signals(way).every((one) => one.form === 'sealed' && !one.address)), JSON.stringify(signals('out').concat(signals('in')).slice(0, 6)))
  await guest.locator('[data-terminal-view] .xterm').click()
  await guest.keyboard.type('intruder\n')
  await wait(3000)
  check('a read only viewer types nothing into the program', !/INTRUDER/i.test(host.text), host.tail())

  at = 'ask to type'
  await panel.getByRole('button', { name: 'Ask to type' }).click()
  const asks = owner.locator('.ds-g3-termask')
  await must('the request reaches the sharer', async () => (await asks.count()) === 1, 60000, () => barText(owner))
  await wait(1100)
  await asks.getByRole('button', { name: /^Let .* type$/ }).click()
  await must('the host asks at its own terminal', () => /asks to type/.test(host.text), 60000, async () => await panelText() + ' | ' + host.tail())
  host.type('\x1d')
  await wait(500)
  host.type('y')
  await must('after the yes at the host the viewer can type', async () => /You can type/.test(await panelText()), 30000, panelText)
  await wait(1500)
  await guest.locator('[data-terminal-view] .xterm').click()
  await guest.keyboard.type('guest-line')
  await guest.keyboard.press('Enter')
  await must('what the viewer types reaches the program', async () => host.text.includes('GOT<GUEST-LINE>') && /GOT<GUEST-LINE>/.test(await screen()), 20000, host.tail)

  at = 'what the typist can reach'
  console.log('      ' + (/Sandbox: +([^\n]*)/.exec(host.text)?.[1] ?? 'no sandbox line'))
  await guest.keyboard.type('peek')
  await guest.keyboard.press('Enter')
  const reach = REAL ? 'HIDDEN' : 'SEEN'
  await must('the typist finds a file outside the working directory ' + reach.toLowerCase(), () => host.text.includes('PEEK<' + reach + '>'), 20000, host.tail)

  at = 'revoke'
  const auditLog = path.join(scratch, 'home', 'audit.log')
  const revokes = () => fs.readFileSync(auditLog, 'utf8').split('zellous-revoke').length - 1
  const pageRelayList = await owner.evaluate(() => window.__zellous.wireweave.pool.urls)
  const watching = createRelaySet(pageRelayList.slice(0, 8))
  await watching.probe([{ kinds: [30078], authors: [mineIds.pubkey], limit: 100 }], 5000)
  const waits = []
  const giveAgain = async (label) => {
    await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click()
    await wait(1100)
    await owner.locator('#accessPerson').fill(nip19.npubEncode(guestKey))
    await owner.locator('#accessGive').click()
    await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click()
    await guest.locator('.ds-g3-termpanel button[aria-label="close the remote screen"]').click()
    await guest.getByRole('button', { name: /^Watch the terminal/ }).click()
    await must(label + ': access given again, the viewer is back', async () => (await panel.getAttribute('data-state')) === 'live', 90000, panelText)
  }
  const removal = async (label, justBefore = () => {}) => {
    await watching.probe([{ kinds: [30078], authors: [mineIds.pubkey], limit: 100 }], 5000)
    await owner.getByRole('button', { name: /^Who may watch the terminal/ }).click()
    await wait(1100)
    const before = revokes()
    let since = 0
    let onRelays = null
    const unlisten = watching.listen((e) => { if (since && e.pubkey === mineIds.pubkey && e.content.includes('"revoked":true') && e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-grant:'))) onRelays ??= Date.now() - since })
    justBefore()
    since = Date.now()
    await owner.locator('#accessList [data-grantee="' + guestKey + '"] button').click()
    const atHost = eventually(() => revokes() > before, 30000).then(() => Date.now() - since)
    await must(label + ': removing access closes the remote screen', async () => (await panel.getAttribute('data-state')) === 'ended', 30000, panelText)
    const closed = Date.now() - since
    const host = await atHost
    await wait(500)
    unlisten()
    waits.push({ onRelays, host, closed })
    console.log('      ' + stamp() + 'after the click: on the relays ' + onRelays + ' ms, host dropped the viewer ' + host + ' ms, screen closed ' + closed + ' ms')
    await owner.locator('#terminalAccessModal button', { hasText: 'Close' }).click()
  }
  const shared = Date.now()
  const stamp = () => (SOAK_MINUTES ? 'minute ' + ((Date.now() - shared) / 60000).toFixed(1) + ': ' : '')
  if (!SOAK_MINUTES) {
    for (let round = 1; round <= ROUNDS; round++) {
      if (round > 1) await giveAgain('round ' + round)
      await removal('round ' + round)
    }
  } else {
    const hostPid = Number(fs.readFileSync(path.join(scratch, 'host.pid'), 'utf8'))
    const tap = () => fs.readFileSync(path.join(scratch, 'tap.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
    const held = () => {
      const open = new Map()
      for (const one of tap()) {
        if (one.what === 'open') open.set(one.url, (open.get(one.url) ?? 0) + 1)
        if (one.what === 'close') open.set(one.url, open.get(one.url) - 1)
      }
      return [...open].filter(([, count]) => count > 0)
    }
    const beats = []
    const quiet = async (until) => {
      while (Date.now() < until) {
        await wait(Math.min(BEAT_MS, Math.max(0, until - Date.now())))
        const word = 'soak-' + (beats.length + 1)
        const sent = Date.now()
        host.type(word + '\r')
        const seen = await eventually(async () => (await screen()).includes('GOT<' + word.toUpperCase() + '>'), 20000)
        beats.push(seen)
        const now = held()
        console.log('      ' + stamp() + (seen ? 'viewer saw new output after ' + (Date.now() - sent) + ' ms' : 'VIEWER SAW NOTHING, panel ' + await panel.getAttribute('data-state')) + '; host holds ' + now.length + ' relays, most on one: ' + Math.max(0, ...now.map(([, count]) => count)) + ' connections')
      }
    }
    await removal('start 1')
    await giveAgain('start 2')
    await removal('start 2')
    await giveAgain('first half')
    await quiet(shared + SOAK_MINUTES * 30000)
    const full = held().length
    let dropped = null
    await removal('middle, one relay connection just dropped by hand', () => process.kill(hostPid, 'SIGUSR2'))
    await must('the dropped relay connection comes back', () => {
      const entries = tap()
      dropped = entries.findLast((one) => one.what === 'drop')
      return dropped?.url && entries.some((one) => one.what === 'open' && one.url === dropped.url && one.at > dropped.at) && held().length >= full
    }, 90000, () => JSON.stringify(tap().slice(-5)))
    const back = tap().find((one) => one.what === 'open' && one.url === dropped.url && one.at > dropped.at)
    console.log('      ' + stamp() + 'dropped ' + dropped.url + ' holding ' + dropped.subscriptions.join(' ') + '; open again after ' + (back.at - dropped.at) + ' ms')
    await wait(65000)
    const after = tap().findLast((one) => one.what === 'status')?.sockets.find((one) => one.url === dropped.url)
    console.log('      on it again: ' + (after?.subscriptions.join(' ') ?? 'no status yet'))
    await giveAgain('middle, after it came back')
    await removal('middle, after it came back')
    await giveAgain('second half')
    await quiet(shared + SOAK_MINUTES * 60000)
    await removal('end 1')
    await giveAgain('end 2')
    await removal('end 2')
    check('every five-minute line reached the viewer', beats.length > 0 && beats.every(Boolean), beats.filter((seen) => !seen).length + ' of ' + beats.length + ' missed')
    const entries = tap()
    const closes = entries.filter((one) => one.what === 'close')
    console.log('      relay connections closed: ' + closes.length + ' (' + (closes.map((one) => one.url.replace('wss://', '') + ' ' + one.code + ' at minute ' + ((one.at - shared) / 60000).toFixed(1)).join(', ') || 'none') + ')')
    const said = new Map()
    for (const one of entries.filter((each) => each.what === 'said')) {
      const what = one.url.replace('wss://', '') + ' ' + one.text.replace(/[0-9a-f]{16,}/g, '(id)').slice(0, 140)
      said.set(what, (said.get(what) ?? 0) + 1)
    }
    console.log('      relays said no or warned: ' + (said.size ? '' : 'nothing'))
    for (const [what, count] of [...said].sort((x, y) => y[1] - x[1]).slice(0, 30)) console.log('        ' + count + 'x ' + what)
    const states = entries.filter((one) => one.what === 'status')
    console.log('      host resident MB first ' + states[0]?.residentMB + ', last ' + states.at(-1)?.residentMB + ', most ' + Math.max(...states.map((one) => one.residentMB)) + '; CPU ms a minute ' + Math.round((states.at(-1).cpuMs - states[0].cpuMs) / ((states.at(-1).at - states[0].at) / 60000)))
    if (process.env.SOAK_KEEP) fs.copyFileSync(path.join(scratch, 'tap.jsonl'), process.env.SOAK_KEEP)
  }
  watching.close()
  check('every removal closes the screen within 5 s and the host acts within 1 s of the relays having it', waits.every((w) => w.closed < 5000 && w.onRelays !== null && w.host - w.onRelays < 1000), JSON.stringify(waits))
  await guest.locator('.ds-g3-termpanel button[aria-label="close the remote screen"]').click().catch(() => {})
  at = 'end'
  await owner.getByRole('button', { name: /^End the share/ }).click()
  await must('End share stops the host sharing', () => /sharing ended/.test(host.text), 60000, host.tail)
  host.stop()

  if (!process.env.ONLY) {

  at = 'forward pairing'
  const marker = 'forwarded-' + randomBytes(6).toString('hex')
  const served = []
  const web = http.createServer((req, res) => { served.push(req.method + ' ' + req.url); res.end(marker + ' ' + req.url) })
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve))
  const port = web.address().port
  const forward = await pairWith(['--forward', String(port), '--forward-label', 'notes', '--forward-full'], { typing: true })
  check('the pairing dialog is about a web app: title, port once, full use instead of typing', /Share a local web app in #general/.test(forward.dialog) && new RegExp('Web app: notes, port ' + port + ' on your computer').test(forward.dialog) && /Allow full use/.test(forward.dialog) && !/Allow typing|Share a terminal|Program:/.test(forward.dialog), forward.dialog)
  await must('the forwarding host takes the share the live page signed', () => /Ctrl\+C stops/.test(forward.host.text), 60000, forward.host.tail)
  await owner.locator('#pairClose').click()

  at = 'forward bar'
  const buttons = async (page) => (await bar(page).getByRole('button').allInnerTexts()).join()
  await must('the sharer has a bar with who is there, access and end', async () => new RegExp('You are sharing a web app: notes \\(port ' + port + '\\)').test(await barText(owner)) && await buttons(owner) === 'Who is there,Access,End share', 60000, () => barText(owner))
  await must('a member without access is told so and offered nothing', async () => /sharing a web app/.test(await barText(guest)) && /no access yet/.test(await barText(guest)) && await buttons(guest) === '', 60000, () => barText(guest))

  at = 'forward access'
  const secret = generateSecretKey()
  const guestPub = getPublicKey(secret)
  const access = owner.locator('#terminalAccessModal')
  const openAccess = () => owner.getByRole('button', { name: /^Who may use the web app/ }).click()
  const closeAccess = () => access.locator('button', { hasText: 'Close' }).click()
  const row = (pubkey) => owner.locator('#accessList [data-grantee="' + pubkey + '"]')
  const give = async (pubkey) => {
    await wait(1100)
    await owner.locator('#accessPerson').fill(nip19.npubEncode(pubkey))
    await owner.locator('#accessGive').click()
    await must('access given by clicks reads "may read"', async () => (await row(pubkey).count()) === 1 && /may read/.test(await row(pubkey).innerText()), 30000, () => owner.locator('#accessStatus').innerText())
  }
  await openAccess()
  const words = await access.innerText()
  check('the access dialog speaks of a web app', /Who may use notes/.test(words) && /Full use/.test(words) && !/type|terminal|screen/i.test(words), words)
  await give(guestPub)
  await give(guestKey)
  await closeAccess()
  await must('the member is told they have access and that no page opens the app yet', async () => /You have access\. The page that opens the app is not available yet/.test(await barText(guest)) && await buttons(guest) === '', 60000, () => barText(guest))

  at = 'forward traffic'
  const pageRelays = await owner.evaluate(() => window.__zellous.wireweave.pool.urls)
  const relays = createRelaySet(pageRelays.slice(0, 8))
  let delegationEvent
  await must('the signed forward share is on the relays', async () => {
    await relays.probe([{ kinds: [30078], authors: [mineIds.pubkey], '#s': [mineIds.server], limit: 50 }], 3000)
    delegationEvent = relays.events().find((e) => e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-delegation:')) && JSON.parse(e.content).cap === 'forward')
    return !!delegationEvent
  }, 40000)
  const forwardGuest = async (event, secret) => {
    const delegation = { ...JSON.parse(event.content), owner: event.pubkey }
    const rtc = await createRtcTransport({ relays: delegation.relays })
    restrictPeers(rtc.session, (peer) => peer === delegation.host)
    const answers = new Map()
    const sessionKey = generateSecretKey()
    const pass = finalizeEvent(guestPassFor({ delegation, key: getPublicKey(sessionKey), now: Date.now() }), secret)
    const held = { welcomed: false, answers }
    rtc.session.addEventListener('data', (e) => {
      const frame = decodeFrame(e.detail.data)
      if (!frame || e.detail.peerPubkey !== delegation.host) return
      if (frame.type === FRAME.CHALLENGE) {
        const answer = finalizeEvent(challengeAnswerFor({ challenge: JSON.parse(decodeText(frame.payload)), delegation, peerKey: rtc.auth.pubkey, now: Date.now() }), sessionKey)
        rtc.session.send(delegation.host, encodeFrame(FRAME.AUTH, JSON.stringify({ delegation: pass, answer })))
      }
      if (frame.type === FRAME.WATCHERS) held.welcomed = true
      if (frame.type === FRAME.FORWARD) {
        const message = readMessage(frame.payload)
        const got = answers.get(message?.header.id) || { status: 0, body: '' }
        if (message?.header.t === 'response') got.status = message.header.status
        if (message?.header.t === 'body') got.body += message.bytes.toString()
        if (message?.header.t === 'error') got.refused = message.header.reason || 'refused'
        answers.set(message?.header.id, got)
      }
    })
    await rtc.session.connect(await roomForHost(delegation.host), { displayName: 'guest' })
    let sent = 0
    held.request = (method, url) => {
      const id = ++sent
      try {
        rtc.session.send(delegation.host, encodeFrame(FRAME.FORWARD, encodeMessage({ t: 'request', id, method, path: url, headers: [], length: 0 })))
        rtc.session.send(delegation.host, encodeFrame(FRAME.FORWARD, encodeMessage({ t: 'end', id })))
      } catch {}
      return () => answers.get(id) || { status: 0, body: '' }
    }
    held.untilCutOff = async (since) => {
      let answeredAt = since
      for (let i = 0; Date.now() - since < 10000; i++) {
        const probe = held.request('GET', '/after-' + i)
        await wait(500)
        if (probe().status === 200) answeredAt = Date.now()
      }
      return answeredAt - since
    }
    held.close = async () => {
      await rtc.session.disconnect().catch(() => {})
      rtc.relayPool.disconnect()
    }
    return held
  }
  const first = await forwardGuest(delegationEvent, secret)
  const request = first.request
  await must('a guest given access by clicks is admitted by the forwarding host', () => first.welcomed, 90000, forward.host.tail)
  const read = request('GET', '/live')
  await must('the forwarded port answers through the share', () => read().status === 200 && read().body.includes(marker + ' /live'), 30000, () => JSON.stringify(read()) + ' ' + forward.host.tail())
  const change = request('POST', '/change')
  await must('read access sends no change to the app', () => !!change().refused && !served.some((s) => s.startsWith('POST')), 15000, () => JSON.stringify(change()) + ' ' + served.join())

  at = 'forward who is there'
  await owner.getByRole('button', { name: /^Who is connected to the web app/ }).click()
  const there = owner.locator('.ds-g3-termpanel [data-viewer="' + guestPub + '"]')
  const ownPanel = owner.locator('.ds-g3-termpanel')
  const ownText = () => ownPanel.innerText().catch(() => '')
  await must('who is there shows the connected guest to the sharer, and no screen', async () => (await ownPanel.getAttribute('data-state')) === 'live' && /Your web app/.test(await ownText()) && (await there.count()) === 1 && (await ownPanel.locator('[data-terminal-view]').count()) === 0, 90000, ownText)
  await wait(1100)
  const kicked = Date.now()
  await there.getByRole('button', { name: /^remove / }).click({ timeout: 8000 })
  const lasted = await first.untilCutOff(kicked)
  console.log('      removed from who is there: last answered request ' + lasted + ' ms after the click')
  const last = request('GET', '/gone')
  await wait(3000)
  check('removing the guest from who is there cuts them off within 5 s', lasted < 5000 && last().status !== 200 && !served.includes('GET /gone') && (await there.count()) === 0, lasted + ' ms ' + JSON.stringify(last()) + ' ' + await ownText())
  await ownPanel.locator('.ds-g3-shhead .ds-g3-evx').click()

  at = 'forward remove access'
  await openAccess()
  check('the removed guest is gone from the access list', await eventually(async () => (await row(guestPub).count()) === 0, 15000), await owner.locator('#accessList').innerText())
  await wait(1100)
  await row(guestKey).locator('button').click()
  await closeAccess()
  await must('removing a member in the access list tells them they have none', async () => /no access yet/.test(await barText(guest)), 60000, () => barText(guest))

  at = 'forward end'
  const ending = Date.now()
  await owner.getByRole('button', { name: /^End the share of/ }).click()
  await must('End share takes the bar away at both ends and ends the forwarding host', async () => (await bar(owner).count()) === 0 && (await bar(guest).count()) === 0 && forward.host.exited, 30000, async () => forward.host.tail() + ' | ' + await barText(owner) + ' | ' + await barText(guest))
  console.log('      ended in ' + (Date.now() - ending) + ' ms')
  await first.close()

  at = 'second admin'
  const asking = 'make me an admin ' + randomBytes(4).toString('hex')
  await guest.locator('.ds-g3-comp textarea').fill(asking)
  await guest.locator('.ds-g3-comp textarea').press('Enter')
  const menuItem = (label) => owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: owner.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) })
  await owner.locator('.ds-g3-msg', { hasText: asking }).locator('.ds-g3-who').first().click({ button: 'right', timeout: 60000 })
  await menuItem('Roles').click({ timeout: 8000 })
  await menuItem('Admin').click({ timeout: 8000 })
  await must('the owner makes the member an admin by clicks', () => guest.evaluate(() => window.serverRoles.isAdmin(window.state.currentServerId)), 60000)
  await wait(2000)
  const again = await pairWith(['--forward', String(port), '--forward-label', 'notes'])
  await must('the forwarding host takes a second share', () => /Ctrl\+C stops/.test(again.host.text), 60000, again.host.tail)
  await owner.locator('#pairClose').click()
  let secondShare
  await must('the second share names the new admin', async () => {
    await relays.probe([{ kinds: [30078], authors: [mineIds.pubkey], '#s': [mineIds.server], limit: 50 }], 3000)
    secondShare = relays.events().find((e) => {
      if (!e.tags.some((t) => t[0] === 'd' && t[1].startsWith('zellous-delegation:'))) return false
      const content = JSON.parse(e.content)
      return content.cap === 'forward' && !content.revoked && content.session !== JSON.parse(delegationEvent.content).session && content.admins.includes(guestKey)
    })
    return !!secondShare
  }, 40000)
  const otherSecret = generateSecretKey()
  const otherPub = getPublicKey(otherSecret)
  await openAccess()
  await give(otherPub)
  await closeAccess()
  await must('the admin who is not the sharer has who is there, access and end', async () => await buttons(guest) === 'Who is there,Access,End share', 60000, () => barText(guest))
  const other = await forwardGuest(secondShare, otherSecret)
  await must('a second guest is admitted', () => other.welcomed, 90000, again.host.tail)
  const answered = other.request('GET', '/second')
  await must('the second share answers its guest', () => answered().status === 200, 30000, again.host.tail)

  at = 'admin kick'
  await guest.getByRole('button', { name: /^Who is connected to the web app/ }).click()
  const adminPanel = guest.locator('.ds-g3-termpanel')
  const adminText = () => adminPanel.innerText().catch(() => '')
  const listed = adminPanel.locator('[data-viewer="' + otherPub + '"]')
  await must('who is there shows the guest to the other admin, and no screen', async () => (await adminPanel.getAttribute('data-state')) === 'live' && (await listed.count()) === 1 && (await adminPanel.locator('[data-terminal-view]').count()) === 0, 90000, adminText)
  await wait(1100)
  const adminKicked = Date.now()
  await listed.getByRole('button', { name: /^remove / }).click({ timeout: 8000 })
  const held = await other.untilCutOff(adminKicked)
  console.log('      kicked by the other admin: last answered request ' + held + ' ms after the click')
  const refused = other.request('GET', '/kicked')
  await wait(3000)
  check('a kick by the other admin cuts the guest off within 5 s', held < 5000 && refused().status !== 200 && !served.includes('GET /kicked') && (await listed.count()) === 0, held + ' ms ' + JSON.stringify(refused()) + ' ' + await adminText())
  await adminPanel.locator('.ds-g3-shhead .ds-g3-evx').click()

  at = 'admin end'
  const stayingSecret = generateSecretKey()
  await openAccess()
  await give(getPublicKey(stayingSecret))
  await closeAccess()
  const staying = await forwardGuest(secondShare, stayingSecret)
  await must('a guest is connected when the other admin ends the share', () => staying.welcomed, 90000, again.host.tail)
  const before = staying.request('GET', '/before-end')
  await must('and the share answers it', () => before().status === 200, 30000, again.host.tail)
  const adminEnding = Date.now()
  await guest.getByRole('button', { name: /^End the share of/ }).click()
  const cut = await staying.untilCutOff(adminEnding)
  console.log('      ended by the other admin: last answered request ' + cut + ' ms after the click')
  const after = staying.request('GET', '/after-end')
  await wait(3000)
  check('End share by the other admin cuts every guest off within 5 s', cut < 5000 && after().status !== 200 && !served.includes('GET /after-end'), cut + ' ms ' + JSON.stringify(after()))
  await must('and it takes the bar away at both ends and ends the sharer\'s program', async () => (await bar(owner).count()) === 0 && (await bar(guest).count()) === 0 && again.host.exited, 20000, async () => again.host.tail() + ' | ' + await barText(owner) + ' | ' + await barText(guest))
  await staying.close()
  await other.close()
  relays.close()
  web.closeAllConnections()
  web.close()
  }
  }

  if (process.env.ONLY !== 'terminal') {
  at = 'bot pairing'
  const serverMenu = async (label) => {
    await owner.locator('.ca-rail-servers a[aria-label="' + name + '"]').first().click({ button: 'right' })
    await owner.locator('.ds-ep-ctxmenu .ds-ep-ctxmenu-item', { has: owner.locator('.ds-ep-ctxmenu-label', { hasText: new RegExp('^' + label + '$') }) }).click({ timeout: 8000 })
  }
  await serverMenu('Bots')
  await owner.locator('#botsModal #botChannels label', { hasText: '#general' }).locator('input').check()
  await owner.locator('#botRate').fill('2')
  await owner.locator('#botPair').click()
  const printed = await owner.locator('#botCommand').inputValue({ timeout: 15000 })
  const asked = RELEASE_FILE.test(printed) && printed.match(/\.tgz bot --pair (zpair1[0-9a-z]+) --name "Build robot"$/)
  check('the dialog prints the bot command of a release file, with the name', !!asked, printed)
  const code = asked?.[1] ?? ''
  const program = runHost(['bot', '--pair', code, '--name', 'Build robot', '--listen', '127.0.0.1:0', '--bot-file', path.join(scratch, 'bot.json')])
  await must('the bot program reads the code and asks', () => program.text.includes('Type yes to continue'), 60000, program.tail)
  program.type('yes\r')
  await must('the dialog shows the program answered', async () => (await owner.locator('#botWords').count()) === 1, 60000, async () => program.tail() + ' | ' + await owner.locator('#botsStatus').innerText())
  const botWords = (await owner.locator('#botWords').innerText()).trim()
  check('the six words match at both ends of the bot pairing', program.text.includes('Fingerprint: ' + botWords), botWords + ' | ' + program.tail())
  await owner.locator('#botConfirm').click()
  await must('the program takes the grant and listens', () => /Listening on 127\.0\.0\.1:\d+/.test(program.text), 90000, program.tail)
  await owner.locator('#botsClose').click()
  const hook = program.text.match(/http:\/\/127\.0\.0\.1:\d+\/hook\/[0-9a-f]{64}/)?.[0]
  check('the webhook address is shown once on the program\'s terminal', !!hook && program.text.split(hook).length === 2)
  const send = async (text) => (await fetch(hook, { method: 'POST', headers: { connection: 'close' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10000) })).status

  at = 'bot posting'
  const mark = randomBytes(4).toString('hex')
  const line = (page, text) => page.locator('.ds-g3-msg', { hasText: text })
  const sentAt = Date.now()
  await must('a call to the webhook is accepted', async () => (await send('build one ' + mark)) === 200, 20000, program.tail)
  await must('the post reaches the owner and a member', async () => (await line(owner, 'build one ' + mark).count()) === 1 && (await line(guest, 'build one ' + mark).count()) === 1, 60000, program.tail)
  console.log('      shown to both ' + (Date.now() - sentAt) + ' ms after the call')
  await must('the post is marked BOT with the name the grant gave', async () => /^Build robot ?BOT/.test((await line(guest, 'build one ' + mark).locator('.ds-g3-head').first().innerText()).replace(/\s+/g, ' ').trim()) && (await line(guest, 'build one ' + mark).locator('.ds-g3-botmark').count()) === 1, 30000, () => line(guest, 'build one ' + mark).innerText())
  const second = await send('build two ' + mark)
  const third = await send('build three ' + mark)
  check('past two a minute the program refuses the caller', second === 200 && third === 429, second + ' ' + third)
  await must('the second post is shown and the refused one is not', async () => (await line(guest, 'build two ' + mark).count()) === 1 && (await line(guest, 'build three ' + mark).count()) === 0, 60000, program.tail)

  at = 'bot audit'
  await wait(22000)
  await serverMenu('Audit log')
  const auditText = async () => (await owner.locator('#auditList').innerText().catch(() => '')).replace(/\s+/g, ' ')
  await must('the audit log shows the bot was added, started and hit its limit', async () => /added the bot/.test(await auditText()) && /Build robot[^.]* started/.test(await auditText()) && /hit its rate limit/.test(await auditText()), 60000, auditText)
  await owner.locator('#auditModal button', { hasText: 'Close' }).click()

  at = 'bot remove'
  await serverMenu('Bots')
  const removed = Date.now()
  await owner.locator('#botsList .bots-remove').first().click()
  await must('after Remove the webhook answers 404', async () => (await send('after removal ' + mark)) === 404, 30000, program.tail)
  console.log('      the webhook answered 404 ' + (Date.now() - removed) + ' ms after the click')
  await wait(3000)
  check('nothing sent after the removal is shown, earlier posts stay', (await line(guest, 'after removal ' + mark).count()) === 0 && (await line(guest, 'build one ' + mark).count()) === 1)
  await owner.locator('#botsClose').click()
  program.type('\x03')
  check('Ctrl+C stops the bot program', await eventually(() => program.exited, 20000), program.tail())
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  if (process.env.SCREENSHOTS) {
    let n = 0
    for (const context of browser?.contexts() || []) for (const page of context.pages()) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'live-' + n++ + '.png'), timeout: 5000 }).catch(() => {})
  }
  console.log(String(e?.message).slice(0, 2500))
  check('harness', false, at + ': ' + String(e?.message).split('\n').slice(0, 4).join(' / ') + ' ' + hosts.map((h) => h.tail().slice(-300)).join(' || '))
}
console.log(failed.length ? '[RESULT] FAIL ' + failed.length : '[RESULT] PASS')
await cleanup()
process.exit(failed.length ? 1 : 0)
