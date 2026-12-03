import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

const GUEST_AND_BROKEN_HOST = `
  import createTestnet from 'hyperdht/testnet.js'
  import DHT from 'hyperdht'
  import Protomux from 'protomux'
  import encodings from 'compact-encoding'
  import { runClient } from './src/client.js'
  import { deriveKeyPair } from './src/keys.js'
  import { getProtocol } from './src/protocol.js'
  import { formatInvite } from './src/invite.js'

  const behaviour = process.argv[1]
  const testnet = await createTestnet(3)
  const node = new DHT({ bootstrap: testnet.bootstrap })
  const { keyPair } = await deriveKeyPair('f'.repeat(64))
  const { handshakeSpawn, resize } = await getProtocol()
  const server = node.createServer((socket) => {
    socket.on('error', () => {})
    if (behaviour === 'silent') return
    const channel = new Protomux(socket).createChannel({
      protocol: 'hypershell',
      id: null,
      handshake: handshakeSpawn,
      onopen() {
        channel.messages[5].send('view')
        setTimeout(() => socket.destroy(), 500)
      },
      messages: [{ encoding: encodings.buffer }, { encoding: encodings.buffer }, { encoding: encodings.buffer }, { encoding: encodings.uint }, { encoding: resize }, { encoding: encodings.string }, { encoding: encodings.string }]
    })
    channel.open({ width: 80, height: 24 })
  })
  await server.listen(keyPair)
  await runClient([formatInvite('a'.repeat(64), keyPair.publicKey.toString('hex'))], { bootstrap: testnet.bootstrap, connectTimeoutMs: 2500 })
`

function join(t, behaviour) {
  const proc = spawn(process.execPath, ['--input-type=module', '-e', GUEST_AND_BROKEN_HOST, behaviour], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
  t.after(() => proc.kill('SIGKILL'))
  let said = ''
  proc.stderr.on('data', (d) => { said += d })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the guest never exited: ' + said)), 20000)
    proc.once('close', (code) => {
      clearTimeout(timer)
      resolve({ code, said })
    })
  })
}

test('guest-timeout: a guest the host never answers exits with an error and says so', { timeout: 30000 }, async (t) => {
  const { code, said } = await join(t, 'silent')
  assert.equal(code, 1, said)
  assert.match(said, /the host never answered/)
})

test('guest-timeout: a guest whose connection drops exits with an error and says so', { timeout: 30000 }, async (t) => {
  const { code, said } = await join(t, 'drops')
  assert.equal(code, 1, said)
  assert.match(said, /the connection to the host was lost/)
})
