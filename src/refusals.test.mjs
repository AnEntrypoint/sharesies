import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { encodePairCode } from './zellous/pairing.js'

const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
const posix = { skip: process.platform === 'win32', timeout: 60000 }
const NOWHERE = 'ws://127.0.0.1:9'
const code = () => encodePairCode({ nonce: Buffer.alloc(16, 1), user: '7e'.repeat(32), expiry: Math.floor(Date.now() / 1000) + 200, relays: [NOWHERE] })

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-refusals-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function run(t, args, { env = {}, home = folder(t) } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: home, env: { ...process.env, SHARESIES_HOME: home, ...env } })
    let said = ''
    child.stdout.on('data', (data) => { said += data })
    child.stderr.on('data', (data) => { said += data })
    const timer = setTimeout(() => child.kill('SIGKILL'), 30000)
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, said })
    })
    child.stdin.end()
  })
}

const pairing = (file, name, options) => ['--input-type=module', '-e', 'const { ' + name + " } = await import(" + JSON.stringify(new URL(file, import.meta.url).href) + '); await ' + name + '({ code: process.argv[1], confirm: async () => true, ' + options + ' })', code()]

test('pair-unreachable: when no relay of the pairing code answers, pairing says so and fails instead of ending without a word', posix, async (t) => {
  const runs = await Promise.all([
    run(t, [entry, '--pair', code(), 'cat']),
    run(t, pairing('./bot/pair.js', 'pairBot', "name: 'ana'")),
    run(t, pairing('./store/pair.js', 'pairStore', "name: 'files'"))
  ])
  for (const { status, said } of runs) {
    assert.equal(status, 1, said)
    assert.match(said, /nothing was paired: none of the relays in the pairing code answered \(ws:\/\/127\.0\.0\.1:9\).*doctor --relay ws:\/\/127\.0\.0\.1:9/s)
  }
})
