import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { natOf } from './guest-nat.mjs'

const SECRETS = ['invite_web', 'invite_cli', 'key', 'identity']
const PAGE = 'https://anentrypoint.github.io/sharesies/'
const SEEN = /BEAT-\d+/
const ATTEMPTS = 3
const ATTEMPT_MS = 60000
const HOST_MS = 10 * 60000
const [part, payload, entry, folder] = process.argv.slice(2)
const inputs = JSON.parse(readFileSync(payload, 'utf8')).inputs

const scrub = (text) => text
  .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '')
  .replace(/[0-9a-f]{16,}/gi, '(hex)')
  .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '(address)')
  .replace(/\b([0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}\b/gi, '(address)')
const say = (line) => console.log(scrub(line))
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

if (part === 'mask') {
  for (const name of SECRETS) {
    const value = inputs[name]
    if (!value) continue
    for (const piece of new Set([value, ...value.split('.')])) console.log('::add-mask::' + piece)
  }
  process.exit(0)
}

mkdirSync(path.join(folder, 'home'), { recursive: true })
const env = { ...process.env, HOME: path.join(folder, 'home'), SHARESIES_HOME: path.join(folder, 'home', 'state') }

if (part === 'host') await hosting()
else if (part === 'guest') await guesting()
else throw new Error('usage: guest-network.mjs mask|host|guest <inputs> <sharesies.mjs> <folder>')

async function hosting() {
  say('host NAT: ' + JSON.stringify(await natOf()))
  const identity = path.join(folder, 'identity')
  writeFileSync(identity, inputs.identity + '\n', { mode: 0o600 })
  const app = path.join(folder, 'beat.cjs')
  writeFileSync(app, "let n = 0; setInterval(() => console.log('BEAT-' + (n += 1)), 1000)")
  const host = spawn(process.execPath, [entry, '--web', '--key', inputs.key, '--identity', identity, '--expires', '15m', '--audit-log', path.join(folder, 'audit.log'), '--app', process.execPath + ' ' + app], { cwd: folder, env, detached: true })
  let text = ''
  let told = 0
  let matched = false
  const hear = (data) => {
    text += data
    if (!matched && text.includes(inputs.invite_web) && text.includes(inputs.invite_cli)) {
      matched = true
      say('the host prints the two invites the guest was given')
    }
    const lines = text.split('\n')
    for (const line of lines.slice(told, -1)) if (/connected |guest|kick|refus|fail|error/i.test(line) && !/invite|--connect|https:|Warning|manages/i.test(line)) say(new Date().toISOString().slice(11, 19) + ' ' + line.trim())
    told = lines.length - 1
  }
  host.stdout.on('data', hear)
  host.stderr.on('data', hear)
  const ended = new Promise((resolve) => host.on('exit', resolve))
  await Promise.race([ended, wait(HOST_MS)])
  const early = host.exitCode !== null
  try { process.kill(-host.pid, 'SIGKILL') } catch {}
  const audit = readFileSync(path.join(folder, 'audit.log'), 'utf8').trim().split('\n').map(JSON.parse)
  const counts = {}
  for (const one of audit) counts[one.event] = (counts[one.event] ?? 0) + 1
  say('host audit: ' + JSON.stringify(counts))
  if (early) {
    say('the host ended by itself: ' + text.slice(-600))
    process.exit(1)
  }
  process.exit(0)
}

async function guesting() {
  say('guest NAT: ' + JSON.stringify(await natOf()))
  const web = await browserGuest()
  const cli = []
  for (let n = 1; n <= ATTEMPTS; n += 1) cli.push(await terminalGuest(n))
  say('RESULT browser ' + web.filter(Boolean).length + '/' + ATTEMPTS + ', terminal ' + cli.filter(Boolean).length + '/' + ATTEMPTS)
  process.exit(web.some(Boolean) || cli.some(Boolean) ? 0 : 1)
}

async function browserGuest() {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/google-chrome' })
  const results = []
  for (let n = 1; n <= ATTEMPTS; n += 1) {
    const context = await browser.newContext()
    await context.addInitScript(() => { window.__sharesiesDebug = true })
    const page = await context.newPage()
    let route = null
    page.on('console', (message) => {
      const found = /connection path: (.*)/.exec(message.text())
      if (found) route = found[1]
    })
    const began = Date.now()
    try {
      await page.goto(PAGE + '#' + inputs.invite_web, { timeout: 30000 })
      if (await page.locator('#seed-input').isVisible().catch(() => false)) {
        if (!(await page.inputValue('#seed-input'))) await page.fill('#seed-input', inputs.invite_web)
        await page.getByRole('button', { name: 'Join session' }).click({ timeout: 5000 }).catch(() => {})
      }
      await page.waitForFunction((source) => {
        const buffer = window.__sharesiesTerm?.buffer.active
        return !!buffer && Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '').some((line) => new RegExp(source).test(line))
      }, SEEN.source, { timeout: ATTEMPT_MS, polling: 200 })
      const took = Date.now() - began
      const until = Date.now() + 8000
      while (!route && Date.now() < until) await wait(200)
      say('browser guest ' + n + ': saw the screen after ' + took + ' ms, ' + (route ?? 'path not reported'))
      results.push(true)
    } catch (err) {
      const status = await page.locator('#status').innerText().catch(() => 'no status')
      say('browser guest ' + n + ': no screen in ' + ATTEMPT_MS + ' ms, page says: ' + status + ' (' + String(err.message).split('\n')[0].slice(0, 120) + ')')
      results.push(false)
    }
    say('browser guest ' + n + ' link: ' + JSON.stringify(await page.evaluate(() => window.__sharesiesDebugSession?.linkOutcomes?.() ?? null).catch(() => null)))
    await context.close()
    await wait(3000)
  }
  await browser.close()
  return results
}

async function terminalGuest(n) {
  const began = Date.now()
  const child = spawn(process.execPath, [entry, '--connect', inputs.invite_cli], { cwd: folder, env, detached: true })
  let text = ''
  const seen = await new Promise((resolve) => {
    const timer = setTimeout(resolve, ATTEMPT_MS, false)
    const give = (value) => {
      clearTimeout(timer)
      resolve(value)
    }
    const hear = (data) => {
      text += data
      if (SEEN.test(text)) give(true)
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    child.on('exit', () => give(SEEN.test(text)))
  })
  say('terminal guest ' + n + ': ' + (seen ? 'saw the screen after ' + (Date.now() - began) + ' ms' : 'no screen: ' + text.trim().slice(-300)))
  try { process.kill(-child.pid, 'SIGKILL') } catch {}
  await wait(3000)
  return seen
}
