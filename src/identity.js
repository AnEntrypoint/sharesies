import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'

const HEX_32_BYTES = /^[0-9a-f]{64}$/
export const MIN_KEY_LENGTH = 32

export function stateDir(env = process.env) {
  return env.SHARESIES_HOME || path.join(os.homedir(), '.sharesies')
}

const derive = (label, root) => createHash('sha256').update(label + ':' + root).digest()

function loadOrCreateRoot(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    fs.writeFileSync(file, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  const root = fs.readFileSync(file, 'utf8').trim()
  if (!HEX_32_BYTES.test(root)) throw new Error('host identity file is not 64 hex characters: ' + file)
  return root
}

export function createHostIdentity({ file = null } = {}) {
  const root = file ? loadOrCreateRoot(file) : randomBytes(32).toString('hex')
  return {
    dhtSeed: derive('sharesies-host-dht', root),
    signalingSeed: derive('sharesies-host-nostr', root).toString('hex')
  }
}

export function masterKey(key) {
  if (key === undefined || key === null) return randomBytes(32).toString('hex')
  if (String(key).length < MIN_KEY_LENGTH) {
    throw new Error(`the key must be at least ${MIN_KEY_LENGTH} characters of random text`)
  }
  return String(key)
}
