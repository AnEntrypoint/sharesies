import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

export const WIREWEAVE = {
  commit: '5db9d4dded60d5c37dc01aee6b3a112e49e538da',
  digest: '33d276d1ffeb6dc5df665b461963d796d2f56f1861bcdc088211e82c79577efe'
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
