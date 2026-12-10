import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { digestProblems, runProblems } from './checks.mjs'
import { download, installed, serving } from './install.mjs'
import { watched } from './watched.mjs'
import { APP, quoted, screenText } from './terminal.mjs'

const STEP_MS = 90000
const [url, expected, out] = process.argv.slice(2)
const version = url?.match(/sharesies-(\d+\.\d+\.\d+)\.tgz$/)?.[1]
if (!version || !/^[0-9a-f]{64}$/.test(expected ?? '') || !out) {
  console.error('usage: node scripts/release/share-check.mjs <url> <sha256> <work directory>')
  process.exit(2)
}

const work = path.resolve(out)
if (!process.env.SHARE_WORKER) await watched({ tidy: () => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) })
mkdirSync(work, { recursive: true })
const started = []
let browser = null
let at = 'download'

const secrets = (text) => text.replace(/[0-9a-f]{64}/gi, '<64 hex>')

const mark = (text) => writeSync(1, 'cleanup: ' + text + '\n')

async function finish(code) {
  mark('terminals')
  for (const terminal of started) terminal.kill()
  mark('browser')
  await Promise.race([browser?.close(), new Promise((resolve) => setTimeout(resolve, 5000))]).catch(() => {})
  mark('exit')
  process.exit(code)
}

function fail(why) {
  console.log('FAIL  at ' + at + ': ' + secrets(why))
  for (const terminal of started) console.log('--- ' + terminal.name + ' ---\n' + secrets(terminal.text().slice(-1500)))
  return finish(1)
}

setTimeout(() => fail('the check ran out of time'), 420000).unref()

async function until(what, ready) {
  at = what
  const deadline = Date.now() + STEP_MS
  for (;;) {
    const found = await ready()
    if (found) {
      console.log('ok    ' + what)
      return found
    }
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

try {
  const bytes = await download(url)
  const swapped = digestProblems(bytes, expected)
  if (swapped.length) throw new Error(swapped.join())
  const tried = /^https:/.test(url) ? await installed(url, work) : await serving('sharesies-' + version + '.tgz', bytes, (local) => installed(local, work))
  const unusable = runProblems(version, tried.version, tried.doctor)
  if (unusable.length || !tried.directory) throw new Error(unusable.join() || 'no single installed tree')
  console.log('ok    the released file is installed')

  const folder = path.join(tried.directory, 'node_modules', 'sharesies')
  const PTY = createRequire(path.join(folder, 'package.json'))('tt-native')
  const app = path.join(work, 'app.mjs')
  writeFileSync(app, APP)
  const home = path.join(work, 'home')

  const terminal = (name, args) => {
    const command = [process.execPath, path.join(folder, 'sharesies.mjs'), ...args]
    const windows = process.platform === 'win32'
    const pty = (PTY.default ?? PTY).spawn(windows ? command.map(quoted).join(' ') : command[0], windows ? [] : command.slice(1), {
      cwd: work,
      env: { ...process.env, HOME: home, USERPROFILE: home, SHARESIES_HOME: path.join(home, name) },
      width: 400,
      height: 50
    })
    let output = ''
    let ended = null
    pty.on('data', (data) => { output += data.toString() })
    pty.once('exit', (code) => { ended = code })
    const made = {
      name,
      text: () => screenText(output),
      ended: () => ended,
      type: (line) => pty.write(Buffer.from(line + '\r')),
      kill: () => { if (ended === null) try { pty.kill() } catch {} }
    }
    started.push(made)
    return made
  }

  const host = terminal('host', ['--input', '--web', process.execPath, app])
  const invite = await until('the sharer is given an invite and a browser link', () => host.text().match(/Invite "input" \(CAN TYPE\):[\s\S]*?--connect\s+([0-9a-f]{64}\.[0-9a-f]{64})[\s\S]*?(https:\/\/\S+#[0-9a-f]{64}\.[0-9a-f]{64})/))
  await until('the shared app runs in the sharer\'s terminal', () => host.text().includes('APP_READY'))
  host.type('local 1 2')
  await until('the sharer types into it', () => host.text().includes('LOCAL_3'))

  const friend = terminal('friend', ['--connect', invite[1]])
  await until('a guest joins from another terminal and sees the screen', () => friend.text().includes('LOCAL_3'))
  friend.type('friend 3 4')
  await until('what the terminal guest types reaches the app, and both see it', () => friend.text().includes('FRIEND_7') && host.text().includes('FRIEND_7'))

  browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' }), args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
  const page = await browser.newPage()
  await page.goto(invite[2], { timeout: STEP_MS })
  const shows = (text) => page.evaluate((wanted) => {
    const buffer = window.__sharesiesTerm?.buffer.active
    return !!buffer && Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '').join('\n').includes(wanted)
  }, text)
  await until('a guest opens the browser link and sees the screen', () => shows('FRIEND_7'))
  console.log('link  ' + JSON.stringify(await page.evaluate(() => window.__sharesiesDebugSession.linkOutcomes?.() ?? 'this page counts nothing')))
  await page.locator('#terminal').click()
  await page.keyboard.type('browser 5 6')
  await page.keyboard.press('Enter')
  await until('what the browser guest types reaches the app, and all see it', async () => host.text().includes('BROWSER_11') && friend.text().includes('BROWSER_11') && await shows('BROWSER_11'))

  host.type('quit 0 0')
  await until('the share ends with the app, for the sharer and the terminal guest', () => host.ended() !== null && friend.ended() !== null)
  await until('the browser guest is told it ended', () => page.evaluate(() => document.getElementById('status').textContent.includes('Session ended')))
  console.log('SHARE_OK ' + process.platform + ' ' + process.arch + ' node ' + process.versions.node)
  await finish(0)
} catch (err) {
  await fail(err.message)
}
