import { execFile } from 'node:child_process'
import * as nostrTools from 'nostr-tools'
import * as xstate from 'xstate'
import { createFSM, createStoreGuest } from 'wireweave'
import { contentFor } from '../../src/store/fixtures.mjs'
import { sign } from '../../src/pairing/events.js'

export const masked = (text) => String(text).replace(/[0-9a-f]{64}/gi, '<64 hex>')
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const sh = (command, args, { timeoutMs = 120000, ...options } = {}) => new Promise((resolve) => {
  execFile(command, args, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1 << 24, ...options }, (error, stdout, stderr) => resolve({ status: error ? error.code ?? 1 : 0, stdout, output: stdout + stderr }))
})

export async function must(what, command, args, options) {
  const result = await sh(command, args, options)
  if (result.status !== 0) throw new Error(what + ' failed: ' + result.output.slice(-1500))
  return result.stdout
}

export const asRoot = (...args) => must('as root: ' + args.join(' '), 'sudo', args, { cwd: '/' })

export async function until(what, ready, ms = 90000) {
  const deadline = Date.now() + ms
  let last = ''
  for (;;) {
    try {
      const found = await ready()
      if (found) {
        console.log('ok    ' + what)
        return found
      }
    } catch (err) {
      last = ': ' + err.message
    }
    if (Date.now() > deadline) throw new Error('timed out waiting until ' + what + last)
    await pause(1000)
  }
}

export function storeRoundTrips(w, pubkey) {
  let n = 0
  return (what = 'a member deposits at the running store and another fetches the file') => until(what, async () => {
    const content = contentFor('file ' + (n += 1) + ' ' + 'x'.repeat(40000))
    const record = await w.record(w.member, content, { stores: [pubkey], urls: [] })
    const guests = []
    let stage = 'the first member joins'
    const join = async (who) => {
      const guest = createStoreGuest({
        store: pubkey, server: w.server, relays: w.net.urls, exp: Math.floor(Date.now() / 1000) + 3600, nostrTools, xstate, fsm: createFSM(xstate), joinMs: 20000,
        sign: async (t) => sign(who.secret, { kind: t.kind, createdAt: t.created_at, tags: t.tags, content: t.content })
      })
      guests.push(guest)
      await guest.join()
      return guest
    }
    try {
      const member = await join(w.member)
      stage = 'it deposits'
      await member.deposit({ channel: 'general', file: record.id, sha256: content.sha256, bytes: new Uint8Array(content.bytes) })
      stage = 'the other joins'
      const other = await join(w.other)
      stage = 'it fetches'
      return Buffer.from(await other.fetch({ channel: 'general', sha256: content.sha256, size: content.size })).equals(content.bytes)
    } catch (err) {
      console.log('      attempt ' + n + ' failed: ' + masked(stage + ': ' + err.message))
      throw new Error(stage + ': ' + err.message + ' (guest states ' + guests.map((g) => g.state + ' ' + g.reason).join(', ') + ')')
    } finally {
      for (const guest of guests) await guest.leave()
    }
  }, 120000)
}

export async function confinementGaps(pid, { folders, holds, root }) {
  const status = await asRoot('cat', '/proc/' + pid + '/status')
  const field = (name) => status.match(new RegExp('^' + name + ':\\s+(\\S+)', 'm'))?.[1]
  const seen = (await Promise.all(folders.map((one) => asRoot('ls', '-A', '/proc/' + pid + '/root' + one)))).join('').split('\n').filter(Boolean)
  const mounts = (await asRoot('cat', '/proc/' + pid + '/mountinfo')).split('\n').map((line) => line.split(' '))
  const topmost = mounts.filter((m) => m[4] === '/').at(-1)
  return [
    field('NoNewPrivs') === '1' ? null : 'NoNewPrivs ' + field('NoNewPrivs'),
    field('Seccomp') === '2' ? null : 'Seccomp ' + field('Seccomp'),
    /^0+$/.test(field('CapEff')) ? null : 'CapEff ' + field('CapEff'),
    seen.join(' ') === holds ? null : 'the home folders hold: ' + seen.join(' '),
    root && !/^[1-9]/.test(field('Uid')) ? 'Uid ' + field('Uid') : null,
    topmost?.[5].split(',').includes('ro') ? null : 'its root is ' + topmost?.[5]
  ].filter(Boolean)
}
