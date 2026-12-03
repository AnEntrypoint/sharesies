import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAuditLog } from './audit.js'

test('audit: records are JSON lines in a file only the owner can read, and refusals are throttled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-audit-'))
  try {
    let time = 0
    const log = createAuditLog({ file: path.join(dir, 'state', 'audit.log'), now: () => time })
    log.record('join', { client: 1 })
    for (let i = 0; i < 500; i++) log.rejected({ remote: 'abc' })
    time += 60000
    log.rejected({ remote: 'abc' })
    const lines = fs.readFileSync(log.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines[0].event, 'join')
    assert.ok(lines.length < 30, 'a flood of refusals must not fill the log')
    assert.ok(lines.at(-1).suppressedBefore > 400)
    if (process.platform !== 'win32') assert.equal(fs.statSync(log.file).mode & 0o777, 0o600)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
