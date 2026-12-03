import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import PTY from 'tt-native'
import { listen } from '../forward/fixtures.mjs'
import { createWorld, startRelays } from './fixtures.mjs'
import { browser, until, zellousGuest } from './live-fixtures.mjs'

const entry = fileURLToPath(new URL('../../sharesies.mjs', import.meta.url))
const posix = { skip: process.platform === 'win32', timeout: 150000 }

async function paired(t, { world = {}, args }) {
  const net = await startRelays()
  t.after(() => net.close())
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-keys-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld(world)
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const bootstrap = testnet.bootstrap.flatMap((b) => ['--bootstrap', b.host + ':' + b.port])
  const env = { ...process.env, SHARESIES_HOME: dir, SHELL: '/bin/sh' }
  const pty = PTY.spawn(process.execPath, [entry, ...bootstrap, '--pair', page.code, ...args], { cwd: dir, env, width: 200, height: 40 })
  const term = { out: '', exited: false }
  pty.on('data', (d) => { term.out += d })
  pty.once('exit', () => { term.exited = true })
  const guests = []
  t.after(async () => {
    for (const guest of guests) await guest.close()
    if (!term.exited) pty.kill('SIGKILL')
  })
  const shows = (what, ms = 30000) => until(() => what.test(term.out), String(what), ms).catch((err) => {
    throw new Error(err.message + '\n' + JSON.stringify(term.out.slice(-1200)))
  })
  const keys = async (...strokes) => {
    for (const stroke of strokes) {
      pty.write(stroke)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
  const join = async (who) => {
    const guest = await zellousGuest(w, who, net.urls)
    guests.push(guest)
    return guest
  }
  await shows(/Type yes to continue/)
  await keys('yes\r')
  const sharer = await page.sharer()
  return { w, sharer, term, shows, keys, join }
}

test('pair-keyboard: after every prompt of a paired terminal share the sharer still types, answers and interrupts', posix, async (t) => {
  const { w, sharer, term, shows, keys, join } = await paired(t, { args: ['--input', '--danger-shell', '--shell'] })
  const typed = async (n) => {
    await keys('echo HOST_$((' + n + '000+7))\r')
    await shows(new RegExp('HOST_' + n + '007'), 10000)
  }
  await shows(/Ctrl\+\]/)
  await typed(1)

  sharer.grant(w.other, 'input')
  const refused = await join(w.other)
  await shows(/asks to type/, 60000)
  await keys('\x1d', 'n')
  await shows(/refused/, 10000)
  await typed(2)
  assert.ok(!refused.seen.roles.includes('input'))

  sharer.grant(w.guest, 'input')
  const allowed = await join(w.guest)
  await until(() => term.out.split('asks to type').length > 2, 'the second question', 60000)
  await keys('\x1d', 'y')
  await until(() => allowed.seen.roles.includes('input'), 'input after the yes')
  await typed(3)

  await keys('\x1d', 'l')
  await shows(/\d: input invite=/, 10000)
  await typed(4)
  await keys('\x1d', 'p')
  await shows(/panic: every guest dropped/, 10000)
  await typed(5)
  await keys('exit\r')
  await until(() => term.exited, 'the host to leave with its shell')
})

test('pair-keyboard-forward: after every prompt of a paired port share the sharer still answers and interrupts', posix, async (t) => {
  const app = await listen((req, res) => res.end('page'))
  t.after(app.close)
  const { w, sharer, term, shows, keys, join } = await paired(t, { world: { cap: 'forward', port: app.port }, args: ['--forward', String(app.port), '--forward-full'] })
  await shows(/Ctrl\+C stops/)
  await keys('\x1d', 'l')
  await shows(/no guests connected/, 10000)

  sharer.grant(w.guest, 'full')
  const guest = await join(w.guest)
  await shows(/asks for full access/, 60000)
  await keys('\x1d', 'y')
  await until(() => guest.seen.roles.includes('full'), 'full access after the yes')
  await keys('\x1d', 'l')
  await shows(/\d: full /, 10000)
  await keys('\x03')
  await until(() => term.exited, 'the host to stop on Ctrl+C', 20000)
})

for (const [id, stroke] of [['pair-keyboard-no', 'no\r'], ['pair-keyboard-interrupt', '\x03'], ['pair-keyboard-end', '\x04']]) {
  test(id + ': leaving the pairing question ends the program', posix, async (t) => {
    const net = await startRelays()
    t.after(() => net.close())
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-keys-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const w = createWorld()
    const page = await browser(w, net.urls)
    t.after(() => page.relays.close())
    const pty = PTY.spawn(process.execPath, [entry, '--pair', page.code, 'cat'], { cwd: dir, env: { ...process.env, SHARESIES_HOME: dir }, width: 200, height: 40 })
    const term = { out: '', exited: false, code: null }
    pty.on('data', (d) => { term.out += d })
    pty.once('exit', (code) => { Object.assign(term, { exited: true, code }) })
    t.after(() => { if (!term.exited) pty.kill('SIGKILL') })
    await until(() => /Type yes to continue/.test(term.out), 'the question')
    await new Promise((resolve) => setTimeout(resolve, 200))
    pty.write(stroke)
    await until(() => term.exited, 'the program to end', 10000).catch((err) => { throw new Error(err.message + '\n' + JSON.stringify(term.out.slice(-600))) })
    assert.notEqual(term.code, 0)
    assert.match(term.out, /pairing refused at this machine/)
  })
}
