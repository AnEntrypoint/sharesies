import fs from 'node:fs'
import path from 'node:path'
import { stateDir } from './identity.js'
import { STUN_SERVERS } from './stun.js'
import { onFile } from './trouble.js'

export const TURN_FILE = 'turn.json'
export const TURN_USERNAME = 'SHARESIES_TURN_USERNAME'
export const TURN_PASSWORD = 'SHARESIES_TURN_PASSWORD'

const ADDRESS = /^turn:(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::([0-9]{1,5}))?(?:\?transport=udp)?$/
const SETTINGS = new Set(['url', 'username', 'password'])
const MAX_ADDRESSES = 4
const MAX_SECRET = 512

function address(url) {
  const text = String(url)
  if (text.includes('@')) throw new Error('a TURN address must not carry a user name or password: put them in the settings file or in ' + TURN_USERNAME + ' and ' + TURN_PASSWORD)
  if (/^turns:|transport=tcp/i.test(text)) throw new Error('the command line host reaches a TURN server over UDP only; give a turn: address without transport=tcp')
  const found = ADDRESS.exec(text)
  if (!found || Number(found[1] ?? 3478) < 1 || Number(found[1] ?? 3478) > 65535) throw new Error('a TURN address looks like turn:turn.example.org:3478')
  return text
}

function secret(value, what) {
  if (typeof value !== 'string' || !value || value.length > MAX_SECRET || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('the TURN ' + what + ' is missing or not plain text')
  return value
}

function setting(urls, username, password, source) {
  const list = [].concat(urls ?? [])
  if (!list.length || list.length > MAX_ADDRESSES) throw new Error('give 1 to ' + MAX_ADDRESSES + ' TURN addresses')
  return { urls: list.map(address), username: secret(username, 'user name'), password: secret(password, 'password'), source }
}

function fromFile(file, platform) {
  let text
  const handle = onFile('read the TURN settings file', file, 'Give the right path with --turn-config, or leave the flag out', () => fs.openSync(file, 'r'))
  try {
    if (platform !== 'win32' && fs.fstatSync(handle).mode & 0o077) throw new Error(file + ' can be read by other users of this computer; run: chmod 600 ' + file)
    text = onFile('read the TURN settings file', file, 'It must be a plain file holding url, username and password', () => fs.readFileSync(handle, 'utf8'))
  } finally {
    fs.closeSync(handle)
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(file + ' is not valid JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(file + ' must hold an object with url, username and password')
  if (Object.keys(parsed).some((key) => !SETTINGS.has(key))) throw new Error(file + ' may only hold url, username and password')
  return setting(parsed.url, parsed.username, parsed.password, file)
}

export function turnSetting({ turn, turnConfig, env = process.env, platform = process.platform } = {}) {
  if (turn?.length && turnConfig) throw new Error('use --turn or --turn-config, not both')
  if (turn?.length) {
    if (!env[TURN_USERNAME] || !env[TURN_PASSWORD]) throw new Error('--turn takes the user name and password from ' + TURN_USERNAME + ' and ' + TURN_PASSWORD)
    return setting(turn, env[TURN_USERNAME], env[TURN_PASSWORD], '--turn')
  }
  const file = turnConfig ?? path.join(stateDir(env), TURN_FILE)
  if (!turnConfig && !fs.existsSync(file)) return null
  return fromFile(file, platform)
}

export const turnNames = ({ urls }) => urls.map((url) => url.slice('turn:'.length).split('?')[0]).join(', ')

export const turnServer = ({ urls, username, password }) => ({ urls, username, credential: password })

export function hostIceServers(own) {
  return [...STUN_SERVERS, turnServer(own)]
}
