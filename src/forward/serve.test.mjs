import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runForward } from './serve.js'

test('fwd-pair-only: forwarding starts only as a Zellous share of one port and nothing else', async () => {
  await assert.rejects(runForward({ forward: 3000 }), /only through Zellous/)
  for (const extra of [{ command: 'sh' }, { input: true }, { key: 'k'.repeat(40) }]) {
    await assert.rejects(runForward({ forward: 3000, pair: 'zpair1x', ...extra }), /one local port and nothing else/)
  }
})

test('fwd-lifetime: a forwarding share cannot be asked to last more than 24 hours', async () => {
  await assert.rejects(runForward({ forward: 3000, pair: 'zpair1x', expiresMs: 25 * 3600000 }), /at most 24 hours/)
})
