import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRelayPool } from 'wireweave/relay-pool'
import { getIceServers } from 'wireweave/data'
import { parseArgs } from '../sharesies.mjs'

const root = new URL('../', import.meta.url)
const read = (file) => readFileSync(new URL(file, root), 'utf8')
const note = read('docs/notes/maturity-2026-12.md')
const rows = (heading) => note.split('## ' + heading)[1].split('\n## ')[0].split('\n').filter((line) => line.startsWith('|')).slice(2).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
const quoted = (text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1])
const SKIPPED = new Set(['node_modules', '.git', 'dist'])
const walk = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) => (SKIPPED.has(entry.name) ? [] : entry.isDirectory() ? walk(dir + entry.name + '/') : [dir + entry.name]))

test('inventory-features: every flag and command of the help text has a row, and every witness exists', () => {
  const help = spawnSync(process.execPath, [fileURLToPath(new URL('sharesies.mjs', root)), '--help'], { encoding: 'utf8', timeout: 30000 }).stdout
  const offered = new Set(help.match(/(?<![\w-])--[a-z][a-z0-9-]*/g))
  const listed = rows('Feature manifest')
  const named = listed.flatMap((row) => quoted(row[1]))
  const flags = named.filter((name) => name.startsWith('--'))
  assert.deepEqual([...offered].filter((flag) => !flags.includes(flag)), [], 'flags without a row')
  assert.deepEqual(flags.filter((flag) => !offered.has(flag)), ['--help', '--version'], 'rows naming a flag that is not offered')
  const sample = { '--invite': 'a', '--expires': '1h', '--rtc-port-range': '1-2', '--rtc-proxy': 'socks5://host:1' }
  for (const flag of flags) assert.notDeepEqual(parseArgs([flag, sample[flag] ?? 'x']), parseArgs(['x']), flag + ' changes nothing')
  for (const command of named.filter((name) => !name.startsWith('--'))) assert.ok(help.includes(command.split(' ').at(-1)), command + ' is not in the help text')
  for (const command of ['bot rotate', 'bot service', 'bot system-service', 'store service', 'store system-service', 'doctor', 'webrtc-binary']) assert.ok(named.includes(command), command + ' has no row')

  const tests = ['src/', 'web/src/', 'scripts/release/'].flatMap(walk).filter((file) => file.endsWith('.test.mjs'))
  const ids = new Set(tests.flatMap((file) => [...read(file).matchAll(/test\(\s*['"`]([a-z0-9-]+):/g)].map((match) => match[1])))
  const files = ['.github/', 'web/', 'src/'].flatMap(walk)
  for (const [feature, , witnesses] of listed) {
    assert.ok(quoted(witnesses).length, feature + ' has no witness')
    for (const witness of quoted(witnesses)) {
      const found = /\.(mjs|yml)$/.test(witness) ? files.some((file) => file === witness || file.endsWith('/' + witness)) && (witness.includes('/') ? existsSync(new URL(witness, root)) : true) : ids.has(witness)
      assert.ok(found, feature + ': there is no witness ' + witness)
    }
  }
})

test('inventory-destinations: the outside hosts of the note are those the code and its libraries name', () => {
  const shipped = ['sharesies.mjs', ...['src/', 'web/src/'].flatMap(walk).filter((file) => /\.(js|html)$/.test(file))]
  const addresses = (text) => [...text.matchAll(/(?:wss|https?|stun|turns?):(?:\/\/)?([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi)].map((match) => match[1])
  const library = read('node_modules/wireweave/src/relay-pool.js')
  const fallbacks = /const FALLBACK_RELAYS = \[([^\]]*)\]/.exec(library)[1]
  const bootstrap = [...read('node_modules/hyperdht/lib/constants.js').matchAll(/@([a-z0-9.-]+\.org):\d+/g)].map((match) => match[1])
  const used = new Set([
    ...shipped.flatMap((file) => addresses(read(file))),
    ...addresses(createRelayPool({}).defaultRelays().join(' ')),
    ...addresses(fallbacks),
    ...addresses(getIceServers().map((server) => server.urls).join(' ')),
    ...bootstrap
  ])
  used.delete('turn.example.org')
  const written = new Set(rows('Network destinations').flatMap((row) => quoted(row[0])))
  assert.deepEqual([...used].sort(), [...written].sort())
})
