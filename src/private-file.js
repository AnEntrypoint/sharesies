import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { forGood } from './exit-status.js'

export function readPrivate(file, holds) {
  let handle
  try {
    handle = fs.openSync(file, 'r')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw forGood(file + ' cannot be read (' + err.code + ')')
  }
  try {
    if (process.platform !== 'win32' && (fs.fstatSync(handle).mode & 0o077)) {
      throw forGood(holds + ' and is open to other users; run: chmod 600 ' + file)
    }
    try {
      return JSON.parse(fs.readFileSync(handle, 'utf8'))
    } catch {
      return undefined
    }
  } finally {
    fs.closeSync(handle)
  }
}

export function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const next = file + '.' + randomBytes(6).toString('hex')
  fs.writeFileSync(next, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  fs.renameSync(next, file)
}
