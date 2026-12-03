import { test } from 'node:test'
import assert from 'node:assert/strict'
import c from 'compact-encoding'
import { getProtocol } from './protocol.js'

const VECTORS = [
  ['handshakeSpawn', { command: 'vim', args: ['-c', 'help'], width: 120, height: 40 }, '0376696d02022d630468656c707828'],
  ['handshakeSpawn', { command: '', args: [], width: 70000, height: 1 }, '0000fe7011010001'],
  ['resize', { width: 300, height: 65536 }, 'fd2c01fe00000100']
]

test('wire-vectors: the session encodings match hypershell 0.0.15 byte for byte', async () => {
  const protocol = await getProtocol()
  for (const [name, value, hex] of VECTORS) {
    assert.equal(c.encode(protocol[name], value).toString('hex'), hex)
    assert.deepEqual(c.decode(protocol[name], Buffer.from(hex, 'hex')), value)
  }
})
