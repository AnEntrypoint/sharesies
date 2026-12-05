import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { forGood } from '../exit-status.js'
import { stateDir } from '../identity.js'
import { readPrivate, writePrivate } from '../private-file.js'

const LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/
const HEX64 = /^[0-9a-f]{64}$/

export const botFile = (file, env = process.env) => file || path.join(stateDir(env), 'bot.json')

export const digestOf = (token) => createHash('sha256').update(token).digest()

export function loadBot(file) {
  const bot = readPrivate(file, 'the bot file holds the bot key')
  if (bot === null) return null
  if (bot?.v !== 1 || !HEX64.test(bot.key ?? '') || typeof bot.hooks !== 'object') throw forGood(file + ' is not a bot file: move it aside and pair again, or name another with --bot-file')
  return bot
}

export const saveBot = writePrivate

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
  if (!hook) throw new Error('no webhook named ' + label + ' in ' + file + '. Check the label, or add that webhook with: sharesies bot --hook ' + label)
  const made = newHook(bot, label, hook.channel, { hmac: !!hook.hmac })
  saveBot(file, bot)
  return { ...made, listen: bot.listen }
}
