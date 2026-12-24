import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createTestnet from 'hyperdht/testnet.js'
import PTY from 'tt-native'
import { createWorld, startRelays } from './fixtures.mjs'
import { browser, until, zellousGuest } from './live-fixtures.mjs'

export const entry = fileURLToPath(new URL('../../sharesies.mjs', import.meta.url))

export async function paired(t, { world = {}, args, environment = {}, prepare = () => {} }) {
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
  prepare(dir)
  const env = { ...process.env, SHARESIES_HOME: dir, SHELL: '/bin/sh', ...environment }
  const pty = PTY.spawn(process.execPath, [entry, ...bootstrap, '--pair', page.code, ...args], { cwd: dir, env, width: 200, height: 40 })
  const term = { out: '', exited: false, code: null }
  pty.on('data', (d) => { term.out += d })
  pty.once('exit', (code) => { Object.assign(term, { exited: true, code }) })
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
  const join = async (who, options) => {
    const guest = await zellousGuest(w, who, net.urls, options)
    guests.push(guest)
    return guest
  }
  await shows(/Type yes to continue/)
  await keys('yes\r')
  const sharer = await page.sharer()
  return { w, dir, sharer, term, shows, keys, join }
}

