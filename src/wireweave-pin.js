import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

export const WIREWEAVE = {
  commit: '67904433733e8796e637fc736df80dcb050c6650',
  digest: '895bbfe0a583c8d182ca445bf55696d2906c8f8e65bb12cc221500e7f8381092'
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const installedSources = () => path.dirname(createRequire(import.meta.url).resolve('wireweave'))

function files(directory, prefix = '') {
  return readdirSync(path.join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? prefix + '/' + entry.name : entry.name
    return entry.isDirectory() ? files(directory, name) : [name]
  })
}

export function sourceDigest(directory = installedSources()) {
  return sha256(files(directory).sort().map((name) => name + ' ' + sha256(readFileSync(path.join(directory, name))) + '\n').join(''))
}
