import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

export const WIREWEAVE = {
  commit: 'fb3d0d938efdd68a1504eba20ed2bc695fa26be2',
  digest: 'e83782439821b6d0608867c002b633753ee6f5dc5119b9a46dd1f1706cd0efd2'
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
