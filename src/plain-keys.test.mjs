import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createPlainKeys } from './plain-keys.js'
import { SharedSession } from './session.js'

const ESC = '\x1b'

test('plain-keys: a request for the Windows keyboard mode reaches no terminal, so Ctrl+] and Ctrl+C stay plain bytes', async (t) => {
  const pty = Object.assign(new EventEmitter(), { pid: 0, write() {}, resize() {}, kill() {} })
  const session = new SharedSession({ command: 'app', localTTY: true, ptyFactory: async () => pty })
  await session.start()
  const local = []
  const sent = []
  session.addClient({ channel: { messages: [null, { send: (data) => sent.push(Buffer.from(data)) }, null, null, null, null, null] } })
  const write = t.mock.method(process.stdout, 'write', (data) => { local.push(Buffer.from(data)); return true })
  pty.emit('data', Buffer.from(ESC + '[?9001h' + ESC + '[?1004hready'))
  write.mock.restore()
  session.destroy()
  for (const seen of [local, sent]) assert.equal(Buffer.concat(seen).toString(), ESC + '[?1004hready')
})

test('plain-keys-split: the request is found when it arrives in pieces or with other modes, and nothing else changes', () => {
  const strip = createPlainKeys()
  const fed = (...pieces) => pieces.map((piece) => strip(Buffer.from(piece)).toString('utf8')).join('')
  assert.equal(fed('a' + ESC, '[?90', '01hb'), 'ab')
  assert.equal(fed(ESC + '[?25;9001;1004l'), ESC + '[?25;1004l')
  assert.equal(fed(ESC + '[31mred ' + ESC + '[?25h é €'), ESC + '[31mred ' + ESC + '[?25h é €')
  const euro = Buffer.from('€')
  assert.equal(Buffer.concat([strip(euro.subarray(0, 1)), strip(euro.subarray(1))]).toString(), '€')
})
