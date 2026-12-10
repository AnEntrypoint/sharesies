import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { nip19 } from 'nostr-tools'
import { createPairing } from 'wireweave/capabilities'
import { botWorld, call } from '../../src/bot/fixtures.mjs'
import { storeWorld } from '../../src/store/fixtures.mjs'
import { installRtcGlobals } from '../../src/rtc-node.js'
import { tagOf } from '../../src/pairing/events.js'
import { digestProblems, sha256 } from './checks.mjs'
import { download } from './install.mjs'
import { filled, serviceBlocks } from './guide-commands.mjs'
import { asRoot, confinementGaps, masked, must, pause, sh, storeRoundTrips, until } from './runner.mjs'
import { screenText } from './terminal.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const [source, expected] = process.argv.slice(2)
if (!source || (source !== 'checkout' && !/^[0-9a-f]{64}$/.test(expected ?? ''))) {
  console.error('usage: node scripts/release/guide-service-check.mjs checkout | <release file url> <sha256>')
  process.exit(2)
}

const PTY = createRequire(import.meta.url)('tt-native')
const base = path.join(os.homedir(), 'sharesies-guide-check')
const afterwards = []
const world = { after: (task) => afterwards.push(task) }
const PORT = 8787

async function releaseFile() {
  if (source === 'checkout') {
    const made = path.join(base, 'packed')
    mkdirSync(made, { recursive: true })
    await must('packing the checkout', 'npm', ['pack', '--pack-destination', made, '--ignore-scripts'], { cwd: repository, timeoutMs: 300000 })
    const file = path.join(made, readdirSync(made)[0])
    return { url: pathToFileURL(file).href, name: path.basename(file), sum: sha256(readFileSync(file)) }
  }
  const wrong = digestProblems(await download(source), expected)
  if (wrong.length) throw new Error(wrong.join())
  return { url: source, name: path.basename(new URL(source).pathname), sum: expected }
}

async function asWritten(block, folder) {
  console.log(block.split('\n').map((line) => '$     ' + masked(line)).join('\n'))
  const mark = '__AFTER__'
  const result = await sh('bash', ['-e', '-c', block + '\nprintf "' + mark + '%s" "$PWD"'], { cwd: folder, timeoutMs: 400000 })
  if (result.status !== 0) throw new Error('a command of the guide failed: ' + masked(result.output.slice(-2000)))
  const at = result.stdout.lastIndexOf(mark)
  return { folder: result.stdout.slice(at + mark.length), output: result.stdout.slice(0, at) }
}

function atATerminal(command, folder) {
  console.log('$     ' + masked(command.replace(/zpair1\S+|zstore1\S+|--pair \S+/, '--pair <code>')))
  const pty = (PTY.default ?? PTY).spawn('bash', ['-c', command], { cwd: folder, cols: 400, rows: 50, env: process.env })
  let output = ''
  let ended = null
  pty.on('data', (data) => { output += data.toString() })
  pty.once('exit', (code) => { ended = code })
  const shows = (what, pattern, ms) => until(what, () => {
    const found = screenText(output).match(pattern)
    if (!found && ended !== null) throw new Error('it ended: ' + masked(screenText(output).slice(-1500)))
    return found
  }, ms)
  return {
    shows,
    type: (line) => pty.write(Buffer.from(line + '\r')),
    async stop() {
      pty.write(Buffer.from('\x03'))
      await until('Ctrl+C stops it', () => ended !== null, 30000)
    }
  }
}

async function started(kind, blocks, folder) {
  const unit = 'sharesies-' + kind + '.service'
  await asWritten(blocks.at(-1), folder)
  const shown = async () => Object.fromEntries((await must('reading the unit', 'sudo', ['systemctl', 'show', unit, '-p', 'ActiveState,MainPID'])).trim().split('\n').map((line) => line.split('=')))
  await until('the ' + kind + ' service the guide set up is running', async () => (await shown()).ActiveState === 'active')
  const gaps = async () => {
    const wrong = await confinementGaps((await shown()).MainPID, { folders: ['/home', '/root'], holds: '', root: true })
    if (wrong.length) throw new Error(kind + ' is not confined: ' + wrong.join('; '))
    console.log('ok    the running ' + kind + ' is not root, sees empty home folders, a read only system, no capability, a syscall filter')
  }
  return { unit, gaps }
}

async function installedAs(kind, release) {
  const blocks = serviceBlocks(readFileSync(path.join(repository, 'docs', 'guide.md'), 'utf8'))
  if (blocks.length !== 4) throw new Error('the guide has ' + blocks.length + ' blocks of commands, this check knows 4')
  const at = (index, code) => filled(blocks[index], { kind, url: release.url, name: release.name, code })
  let folder = path.join(base, kind)
  mkdirSync(folder, { recursive: true })
  const fetched = await asWritten(at(0), folder)
  if (!fetched.output.includes(release.sum + '  ' + release.name)) throw new Error('the sum the guide has you compare is not the release one: ' + fetched.output)
  console.log('ok    the downloaded file has the expected sum')
  folder = (await asWritten(at(1), fetched.folder)).folder
  return { folder, pairing: (code) => at(2, code), rest: [at(3)] }
}

async function store(release) {
  const guide = await installedAs('store', release)
  const w = await storeWorld(world)
  const pairing = await w.pairing()
  const terminal = atATerminal(guide.pairing(pairing.code), guide.folder)
  await terminal.shows('pairing asks to be confirmed', /Type yes to continue/, 60000)
  terminal.type('yes')
  const answer = await until('the pairing answer reaches the relays', () => w.everything().find((e) => e.kind === 30078 && tagOf(e, 'p') === w.admin.pubkey))
  await w.publish(w.admin, w.grantTemplate(answer.pubkey, { total: 100000000, perPerson: 100000000 }))
  await terminal.shows('it says what it serves', / serves: general/, 90000)
  await terminal.stop()
  const service = await started('store', guide.rest, guide.folder)
  await installRtcGlobals()
  const deposits = storeRoundTrips(w, answer.pubkey)
  await deposits()
  await service.gaps()
  await asRoot('systemctl', 'restart', service.unit)
  await deposits('right after a restart of the service a member deposits and another fetches')
}

async function bot(release) {
  const guide = await installedAs('bot', release)
  const w = await botWorld(world)
  const pairing = await createPairing({ user: w.owner.pubkey, relays: w.net.urls, now: Date.now(), encodeBytes: nip19.encodeBytes })
  const terminal = atATerminal(guide.pairing(pairing.code), guide.folder)
  await terminal.shows('pairing asks to be confirmed', /Type yes to continue/, 60000)
  terminal.type('yes')
  const answer = await w.answerFor(pairing)
  w.publish(w.owner, w.grantTemplate(w.owner, answer.offer.host))
  const [, url] = await terminal.shows('it shows the webhook address once', /(http:\/\/127\.0\.0\.1:\d+\/hook\/[0-9a-f]{64})/, 90000)
  await terminal.shows('it listens', /Listening on /, 60000)
  await terminal.stop()
  const service = await started('bot', guide.rest, guide.folder)
  let n = 0
  const posts = () => until('a call to the webhook of the bot service is posted', async () => {
    const text = 'call ' + (n += 1)
    return (await call(url, { body: { text } })).status === 200 && w.posts(answer.offer.host).some((p) => p.content === text)
  })
  await posts()
  await service.gaps()
}

async function finish(code) {
  for (const unit of ['sharesies-bot.service', 'sharesies-store.service']) await sh('sudo', ['systemctl', 'disable', '--now', unit])
  for (const task of afterwards.reverse()) await Promise.race([task(), pause(10000)])
  process.exit(code)
}

async function failed(err) {
  console.log('FAIL  ' + masked(err.message))
  for (const unit of ['sharesies-bot.service', 'sharesies-store.service']) {
    console.log('--- ' + unit)
    console.log(masked((await sh('sudo', ['journalctl', '-u', unit, '--no-pager', '-n', '30', '-o', 'cat'])).output.slice(-3000)))
  }
  await finish(1)
}

setTimeout(() => failed(new Error('the check ran out of time')), 900000).unref()

try {
  mkdirSync(base, { recursive: true })
  const release = await releaseFile()
  await store(release)
  await bot(release)
  console.log('GUIDE_OK ' + release.name + ', ' + (await must('systemd version', 'systemctl', ['--version'])).split('\n')[0])
  await finish(0)
} catch (err) {
  await failed(err)
}
