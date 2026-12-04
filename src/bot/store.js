import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { stateDir } from '../identity.js'

const LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/
const HEX64 = /^[0-9a-f]{64}$/

export const botFile = (file, env = process.env) => file || path.join(stateDir(env), 'bot.json')

export const digestOf = (token) => createHash('sha256').update(token).digest()

export function loadBot(file) {
  let handle
  try {
    handle = fs.openSync(file, 'r')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw new Error('the bot file cannot be read: ' + file + ' (' + err.code + ')')
  }
  try {
    if (process.platform !== 'win32' && (fs.fstatSync(handle).mode & 0o077)) {
      throw new Error('the bot file holds the bot key and is open to other users; run: chmod 600 ' + file)
    }
    let bot
    try {
      bot = JSON.parse(fs.readFileSync(handle, 'utf8'))
    } catch {
      throw new Error(file + ' is not a bot file')
    }
    if (bot?.v !== 1 || !HEX64.test(bot.key ?? '') || typeof bot.hooks !== 'object') throw new Error(file + ' is not a bot file')
    return bot
  } finally {
    fs.closeSync(handle)
  }
}

export function saveBot(file, bot) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const next = file + '.' + randomBytes(6).toString('hex')
  fs.writeFileSync(next, JSON.stringify(bot, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  fs.renameSync(next, file)
}

export function newHook(bot, label, channel, { hmac = false } = {}) {
  if (!LABEL.test(label)) throw new Error('a webhook label is 1 to 32 letters, numbers, dashes or underscores')
  const token = randomBytes(32).toString('hex')
  const secret = hmac ? randomBytes(32).toString('hex') : null
  bot.hooks = { ...bot.hooks, [label]: { channel, token: digestOf(token).toString('hex'), ...(secret ? { hmac: secret } : {}) } }
  return { label, channel, token, secret }
}

export function rotateHook(file, label) {
  const bot = loadBot(file)
  const hook = bot && Object.hasOwn(bot.hooks, label) ? bot.hooks[label] : null
  if (!hook) throw new Error('no webhook named ' + label + ' in ' + file)
  const made = newHook(bot, label, hook.channel, { hmac: !!hook.hmac })
  saveBot(file, bot)
  return { ...made, listen: bot.listen }
}
