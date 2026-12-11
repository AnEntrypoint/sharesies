import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { digestProblems } from './checks.mjs'
import { download, installed, run } from './install.mjs'
import { watched } from './watched.mjs'
import { quoted, screenText } from './terminal.mjs'

const STEP_MS = 120000

async function packedCheckout() {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'sharesies-pack-'))
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const packed = await run('npm', ['pack', '--pack-destination', folder], { cwd: root, env: process.env })
  const name = readdirSync(folder).find((file) => file.endsWith('.tgz'))
  if (!name) throw new Error('the checkout could not be packed: ' + packed.output.slice(-800))
  const bytes = readFileSync(path.join(folder, name))
  const server = http.createServer((request, response) => response.end(bytes))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  server.unref()
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }))
  return { url: 'http://127.0.0.1:' + server.address().port + '/' + name, expected: createHash('sha256').update(bytes).digest('hex') }
}
const windows = process.platform === 'win32'
let [url, expected, out] = process.argv.slice(2)
if (url === 'checkout' && process.env.SHARE_WORKER) ({ url, expected } = await packedCheckout())
const released = /sharesies-\d+\.\d+\.\d+\.tgz$/.test(url ?? '') && /^[0-9a-f]{64}$/.test(expected ?? '')
if (url !== 'checkout' && !released || !out) {
  console.error('usage: node scripts/release/guide-start-check.mjs <url> <sha256> <work directory>, or checkout - <work directory>')
  process.exit(2)
}

const work = path.resolve(out)
if (!process.env.SHARE_WORKER) {
  await watched({ verdict: /^(GUIDE_OK|FAIL) /m, passed: /^GUIDE_OK /m, tidy: () => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) })
}
mkdirSync(work, { recursive: true })

const guide = readFileSync(fileURLToPath(new URL('../../docs/guide.md', import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const firstPage = guide.split('### Show someone your terminal')[1]?.split('\n### ')[0] ?? ''
const written = /```bash\nnpx -y (\S+) (.*)\n```/.exec(firstPage)

const started = []
let browser = null
let at = 'download'
const secrets = (text) => text.replace(/[0-9a-f]{64}/gi, '<64 hex>')

async function finish(code) {
  for (const terminal of started) terminal.kill()
  await Promise.race([browser?.close(), new Promise((resolve) => setTimeout(resolve, 5000))]).catch(() => {})
  process.exit(code)
}

function fail(why) {
  writeSync(1, 'FAIL  at ' + at + ': ' + secrets(why) + '\n')
  for (const terminal of started) writeSync(1, '--- ' + terminal.name + ' ---\n' + secrets(terminal.text().slice(-2500)) + '\n')
  return finish(1)
}

setTimeout(() => fail('the check ran out of time'), 450000).unref()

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

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

try {
  if (!written) throw new Error('the first page of the guide holds no command')
  const swapped = digestProblems(await download(url), expected)
  if (swapped.length) throw new Error(swapped.join())
  const tried = await installed(url, work)
  if (!tried.directory) throw new Error('no single installed tree: ' + tried.version.output.slice(-800))
  const folder = path.join(tried.directory, 'node_modules', 'sharesies')
  const PTY = createRequire(path.join(folder, 'package.json'))('tt-native')
  const home = path.join(work, 'home')
  const cwd = path.join(work, 'cwd')
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHARESIES_HOME: path.join(home, '.sharesies'), npm_config_cache: path.join(work, 'cache') }

  const terminal = (name, args) => {
    const command = ['npx', '-y', url, ...args]
    const shell = process.env.ComSpec || 'cmd.exe'
    const pty = (PTY.default ?? PTY).spawn(windows ? shell + ' /d /s /c "' + command.map(quoted).join(' ') + '"' : command[0], windows ? [] : command.slice(1), { cwd, env, width: 400, height: 50 })
    let output = ''
    let ended = null
    pty.on('data', (data) => { output += data.toString() })
    pty.once('exit', (code) => { ended = code })
    const made = {
      name,
      text: () => screenText(output),
      ended: () => ended,
      press: (text) => pty.write(Buffer.from(text)),
      kill: () => { if (ended === null) try { pty.kill() } catch {} }
    }
    started.push(made)
    return made
  }

  const host = terminal('the sharer', written[2].split(' '))
  const link = (await until('the guide command prints a link', () => host.text().match(/https:\/\/\S+#[0-9a-f]{64}\.[0-9a-f]{64}/)))[0]
  await until('and says how to manage guests', () => host.text().includes('Ctrl+]'))
  await pause(3000)
  host.press('node -p "\'GUIDE_\'+(20+3)+\'_FILES_\'+require(\'fs\').readdirSync(\'.\').length"\r')
  await until('the shell starts in a new, empty folder', () => host.text().includes('GUIDE_23_FILES_0'))

  browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' }), args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
  const page = await browser.newPage()
  await page.goto(link, { timeout: STEP_MS })
  const status = () => page.evaluate(() => document.getElementById('status').textContent)
  const shows = (text) => page.evaluate((wanted) => {
    const buffer = window.__sharesiesTerm?.buffer.active
    return !!buffer && Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '').join('\n').includes(wanted)
  }, text)
  await until('the page says Connected (read-only)', async () => (await status()) === 'Connected (read-only)')
  await until('and shows the sharer\'s window', () => shows('GUIDE_23_FILES_0'))
  await page.locator('#terminal').click()
  await page.keyboard.type('node -p 7000+77')
  await page.keyboard.press('Enter')
  await pause(2000)
  if (host.text().includes('7077')) throw new Error('a watching guest typed into the shell')
  console.log('ok    the person watching cannot type')

  const checking = terminal('the check', ['check', link])
  await until('check, run in a second terminal, ends', () => checking.ended() !== null)
  console.log(secrets(checking.text()).split('\n').filter((line) => /^(ok|warn|fail|a guest|\d+ check)/.test(line.trim())).map((line) => '      ' + line.trim().slice(0, 220)).join('\n'))
  if (checking.ended() !== 0 || !checking.text().includes('got in from this computer')) throw new Error('check did not get in, exit ' + checking.ended())

  const checked = terminal('doctor', ['doctor'])
  await until('doctor ends', () => checked.ended() !== null)
  console.log(checked.text().split('\n').filter((line) => /^(ok|warn|fail)/i.test(line.trim())).map((line) => '      ' + line.trim().slice(0, 220)).join('\n'))

  const before = host.text().length
  host.press('\x1d')
  await pause(500)
  host.press('l\r')
  const listed = await until('Ctrl+] then l lists the person, with when their access ends', () => host.text().slice(before).match(/(\d+): view invite=view via webrtc \S+ inputs=0 until \d{4}-\d\d-\d\dT/))
  host.press('\x1d')
  await pause(500)
  host.press('x' + listed[1] + '\r')
  await until('x and the number cuts them off', async () => (await status()).includes('revoked'))
  await pause(500)
  host.press('\x03')
  await until('Ctrl+C stops the share', () => {
    if (host.ended() !== null) return true
    host.press('\x03')
    return false
  })
  console.log('GUIDE_OK ' + process.platform + ' ' + process.arch + ' node ' + process.versions.node)
  await finish(0)
} catch (err) {
  await fail(err.message)
}
