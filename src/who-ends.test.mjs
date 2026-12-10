import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SharedSession } from './session.js'
import { createHostConsole } from './host-console.js'
import { createTerminalSurface } from './pairing/terminal-surface.js'

const SHARE_ENDS = Date.UTC(2030, 0, 1, 12)
const GRANT_ENDS = Date.UTC(2030, 0, 1, 11)
const guest = () => ({ channel: { messages: Array.from({ length: 7 }, () => ({ send() {} })), close() {} } })

test('who-ends: the list of who is here says when each one stops having access', (t) => {
  const shared = new SharedSession({ command: 'cat', expiresAt: SHARE_ENDS, ptyFactory: () => ({ on() {}, once() {}, resize() {}, write() {}, kill() {} }) })
  t.after(() => shared.destroy())
  const [invited, granted] = [guest(), guest()]
  shared.addClient(invited, { invite: 'view' })
  shared.addClient(granted, { invite: 'ana' })
  const surface = createTerminalSurface({ shared, dataSession: { send() {} }, wired: { clients: new Map([['peer', granted]]) } })
  surface.watchers('peer', { you: { until: GRANT_ENDS / 1000 } })
  const printed = []
  createHostConsole({ session: shared, print: (line) => printed.push(line) }).feed(Buffer.from('\x1dl'))
  const lines = printed.filter((line) => /^\d+:/.test(line))
  assert.match(lines[0], / invite=view .* until 2030-01-01T12:00:00\.000Z$/)
  assert.match(lines[1], / invite=ana .* until 2030-01-01T11:00:00\.000Z$/)
})
