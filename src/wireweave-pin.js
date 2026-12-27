import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

export const WIREWEAVE = {
  commit: 'f62fb1e93f92820de2ad51456949c1ca7d8ac4e1',
  digest: '8bdf202f38fceacb484208a5bc190694982f80a7bbe36df3622754f810300b8e'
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
