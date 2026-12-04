import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const helper = new URL('./deadline.mjs', import.meta.url).href
const run = (rest) => spawnSync(process.execPath, ['--input-type=module', '-e', 'const { dieAfter } = await import(process.argv[1]); ' + rest, helper], { timeout: 15000 })

test('deadline-blocked: a process stuck in one call is killed at its deadline', { skip: process.platform === 'win32', timeout: 20000 }, () => {
  const out = run('dieAfter(1000); for (;;) {}')
  assert.equal(out.error, undefined)
  assert.equal(out.signal, 'SIGKILL')
})

test('deadline-idle: a deadline does not keep a finished process alive', { timeout: 20000 }, () => {
  const out = run('dieAfter(600000)')
  assert.equal(out.error, undefined)
  assert.equal(out.status, 0)
})
