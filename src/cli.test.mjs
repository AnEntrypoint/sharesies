import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))

// npx and bunx start the bin through a symlink in node_modules/.bin. The CLI
// must still run then, or `npx github:AnEntrypoint/sharesies` silently does nothing.
test('bin launched through a symlink (how npx runs it) prints help', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sharesies-bin-'))
  const link = path.join(dir, 'sharesies')
  symlinkSync(entry, link)
  const r = spawnSync(process.execPath, [link, '--help'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /realtime shared TUI/)
})

test('--version tells a fixed build from 1.0.6 and the changelog names the exposure', () => {
  const r = spawnSync(process.execPath, [entry, '--version'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim().split('.')[0], '2')
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  assert.ok(changelog.includes('## ' + r.stdout.trim()))
  assert.match(changelog, /watching public Nostr relays could join/)
})

test('--connect with no invite fails with usage instead of joining', () => {
  const r = spawnSync(process.execPath, [entry, '--connect'], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /needs an invite/)
})
