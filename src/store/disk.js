import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'

const MARKER = 'sharesies-store'
const HEX64 = /^[0-9a-f]{64}$/
export const FREE_FLOOR_BYTES = 1024 ** 3
export const MAX_UPLOADS = 4
export const HOST = 'host'
const LOCK_STALE_MS = 10000
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0

const empty = () => ({ v: 1, files: {}, refused: [], approved: [], waiting: [] })
const nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
const HASH_STEP_BYTES = 1024 * 1024

function holds(file, hash) {
  let handle = null
  try {
    handle = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW)
    const digest = createHash('sha256')
    const buffer = Buffer.alloc(HASH_STEP_BYTES)
    for (let got = fs.readSync(handle, buffer); got; got = fs.readSync(handle, buffer)) digest.update(buffer.subarray(0, got))
    return digest.digest('hex') === hash
  } catch {
    return false
  } finally {
    if (handle !== null) fs.closeSync(handle)
  }
}

function claim(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) throw new Error(dir + ' is not a directory of its own: name a new or empty directory with --store-dir')
  const marker = path.join(dir, MARKER)
  if (!fs.existsSync(marker)) {
    if (fs.readdirSync(dir).length) throw new Error(dir + ' already holds files; give the store a new or empty directory')
    fs.chmodSync(dir, 0o700)
    fs.writeFileSync(marker, '1\n', { flag: 'wx', mode: 0o600 })
  }
  for (const name of ['blobs', 'partial']) {
    const inner = path.join(dir, name)
    if (!fs.existsSync(inner)) fs.mkdirSync(inner, { mode: 0o700 })
    if (!fs.lstatSync(inner).isDirectory()) throw new Error(inner + ' is not a directory of its own: move it aside, or give the store a new directory with --store-dir')
  }
}

const freeBytes = (dir) => {
  const at = fs.statfsSync(dir)
  return at.bavail * at.bsize
}

export function openDisk(dir, { running = false, floor = FREE_FLOOR_BYTES, free = freeBytes, now = Date.now } = {}) {
  claim(dir)
  const indexFile = path.join(dir, 'index.json')
  const lockFile = path.join(dir, 'lock')
  const reservations = new Set()
  const blob = (hash) => {
    if (!HEX64.test(hash)) throw new Error('not a file hash')
    return path.join(dir, 'blobs', hash)
  }

  const read = () => {
    try {
      return { ...empty(), ...JSON.parse(fs.readFileSync(indexFile, 'utf8')) }
    } catch (err) {
      if (err.code === 'ENOENT') return empty()
      throw new Error('the store index cannot be read: ' + indexFile + '. Nothing was changed; restore that file from a copy, and keep the files beside it')
    }
  }

  function change(edit) {
    for (;;) {
      try {
        fs.closeSync(fs.openSync(lockFile, 'wx', 0o600))
        break
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
        const age = Date.now() - (fs.statSync(lockFile, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
        if (age > LOCK_STALE_MS) fs.rmSync(lockFile, { force: true })
        else nap()
      }
    }
    try {
      const index = read()
      const result = edit(index)
      const next = indexFile + '.' + randomBytes(6).toString('hex')
      fs.writeFileSync(next, JSON.stringify(index) + '\n', { flag: 'wx', mode: 0o600 })
      fs.renameSync(next, indexFile)
      return result
    } finally {
      fs.rmSync(lockFile, { force: true })
    }
  }

  if (running) for (const name of fs.readdirSync(path.join(dir, 'partial'))) fs.rmSync(path.join(dir, 'partial', name), { recursive: true, force: true })

  const used = (index, by = null) => Object.values(index.files).filter((f) => by === null || f.by === by).reduce((sum, f) => sum + f.size, 0)
  const pending = (by = null) => [...reservations].filter((r) => by === null || r.by === by).reduce((sum, r) => sum + r.size, 0)

  function noRoom(index, { hash, size, by, limits }) {
    if (size > limits.perFile) return 'the file is larger than this store takes'
    if (free(dir) - pending() - size < floor) return 'the computer running the store is short of space'
    if (Object.hasOwn(index.files, hash)) return null
    if (used(index) + pending() + size > limits.total) return 'the store is full'
    if (used(index, by) + pending(by) + size > limits.perPerson) return 'your room in this store is used up'
    return null
  }

  function reserve({ hash, size, by, key, limits, quarantine = false }) {
    const index = read()
    if (index.refused.includes(hash)) return { refused: 'this file is not accepted here' }
    if (reservations.size >= MAX_UPLOADS || [...reservations].some((r) => r.by === by || r.hash === hash)) return { refused: 'another upload is running; try again' }
    const refused = noRoom(index, { hash, size, by, limits })
    if (refused) return { refused }
    const partial = path.join(dir, 'partial', randomBytes(16).toString('hex'))
    const handle = fs.openSync(partial, 'wx', 0o600)
    const digest = createHash('sha256')
    const reservation = { hash, size, by }
    reservations.add(reservation)
    let written = 0
    let open = true
    const drop = () => {
      if (!open) return
      open = false
      reservations.delete(reservation)
      fs.closeSync(handle)
      fs.rmSync(partial, { force: true })
    }
    return {
      write(bytes) {
        if (!open || written + bytes.length > size) {
          drop()
          return false
        }
        fs.writeSync(handle, bytes)
        digest.update(bytes)
        written += bytes.length
        return true
      },
      finish() {
        if (!open) return { refused: 'the upload was stopped' }
        if (written !== size || digest.digest('hex') !== hash) {
          drop()
          return { refused: 'the bytes are not those of the record' }
        }
        fs.fsyncSync(handle)
        const sound = holds(blob(hash), hash)
        const kept = change((i) => {
          if (i.refused.includes(hash)) return null
          const entry = Object.hasOwn(i.files, hash) ? i.files[hash] : null
          if (!entry || !sound) fs.renameSync(partial, blob(hash))
          if (entry) {
            if (!entry.keys.includes(key)) entry.keys.push(key)
            entry.orphanedAt = null
            return entry
          }
          i.files[hash] = { size, by, at: now(), keys: [key], held: quarantine, orphanedAt: null }
          return i.files[hash]
        })
        drop()
        return kept ? { held: kept.held } : { refused: 'this file is not accepted here' }
      },
      abort: drop
    }
  }

  const forget = (index, hash) => {
    const entry = index.files[hash]
    delete index.files[hash]
    fs.rmSync(blob(hash), { force: true })
    return entry
  }

  return {
    dir,
    index: read,
    change,
    reserve,
    used: (by) => used(read(), by ?? null),
    open(hash) {
      const entry = read().files[hash]
      if (!entry || entry.held) return null
      let handle
      try {
        handle = fs.openSync(blob(hash), fs.constants.O_RDONLY | NOFOLLOW)
      } catch {
        return null
      }
      const at = fs.fstatSync(handle)
      if (!at.isFile() || at.size !== entry.size) {
        fs.closeSync(handle)
        return null
      }
      return { size: entry.size, read: (buffer, position) => fs.readSync(handle, buffer, 0, buffer.length, position), close: () => fs.closeSync(handle) }
    },
    add(file) {
      const bytes = fs.readFileSync(file)
      const hash = createHash('sha256').update(bytes).digest('hex')
      change((i) => {
        i.refused = i.refused.filter((h) => h !== hash)
        fs.rmSync(blob(hash), { force: true })
        fs.writeFileSync(blob(hash), bytes, { flag: 'wx', mode: 0o600 })
        i.files[hash] = { size: bytes.length, by: HOST, at: now(), keys: i.files[hash]?.keys ?? [], held: false, orphanedAt: null }
      })
      return { hash, size: bytes.length }
    },
    remove(hash, { refuse = false } = {}) {
      blob(hash)
      return change((i) => {
        if (refuse && !i.refused.includes(hash)) i.refused.push(hash)
        return Object.hasOwn(i.files, hash) ? forget(i, hash) : null
      })
    },
    release(hash) {
      return change((i) => {
        if (!Object.hasOwn(i.files, hash)) return false
        i.files[hash].held = false
        return true
      })
    },
    approve(pubkey) {
      change((i) => {
        if (!i.approved.includes(pubkey)) i.approved.push(pubkey)
        i.waiting = i.waiting.filter((p) => p !== pubkey)
      })
    }
  }
}
