import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

export const WIREWEAVE = {
  commit: '0d1d97cae1372b1bbe2d7f5b1a966199590dd9ec',
  digest: '72848c96d0c4d0167ac938d1a0b4f97e203bb33fa87b80231a5aed23108d68c8'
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
