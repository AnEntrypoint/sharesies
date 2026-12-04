import path from 'node:path'
import { forGood } from '../exit-status.js'
import { stateDir } from '../identity.js'
import { readPrivate, writePrivate } from '../private-file.js'

const HEX64 = /^[0-9a-f]{64}$/

export const storeFile = (file, env = process.env) => file || path.join(stateDir(env), 'store.json')
export const storeDir = (env = process.env) => path.join(stateDir(env), 'store-files')

export function loadStore(file) {
  const store = readPrivate(file, 'the store file holds the store key')
  if (store === null) return null
  if (store?.v !== 1 || !HEX64.test(store.key ?? '') || typeof store.dir !== 'string') throw forGood(file + ' is not a store file')
  return store
}

export const saveStore = writePrivate

const SWITCH = { on: true, off: false }

export function switched(value, held, flag) {
  if (value === undefined) return held === true
  if (!Object.hasOwn(SWITCH, value)) throw forGood(flag + ' takes on or off')
  return SWITCH[value]
}
