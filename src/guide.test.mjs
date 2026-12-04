import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from '../sharesies.mjs'
import { RUN_COMMAND } from './server.js'
import { VERSION } from './version.js'
import { TURN_FILE, TURN_PASSWORD, TURN_USERNAME, turnSetting } from './turn.js'

const guide = readFileSync(new URL('../docs/guide.md', import.meta.url), 'utf8')

test('guide-flags: every flag the user guide names is one the command accepts', () => {
  const ours = guide.replace(/^(npm|systemctl|journalctl|loginctl|curl|sudo (useradd|install|npm|systemctl|journalctl)) .*$/gm, '').replace(/`(--prefix|systemctl [^`]*)`/g, '')
  const flags = [...new Set(ours.match(/(?<![\w-])--[a-z][a-z-]*/g))]
  assert.ok(flags.length > 15)
  for (const flag of flags) assert.doesNotThrow(() => parseArgs([flag, flag === '--invite' ? 'a' : '1h']), flag + ' is not a flag of the command')
})

test('guide-turn: the TURN settings file the guide shows is accepted, and its names are the real ones', (t) => {
  const section = guide.split('### Your own TURN server')[1].split('\n## ')[0]
  const home = mkdtempSync(path.join(os.tmpdir(), 'sharesies-guide-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const file = path.join(home, TURN_FILE)
  writeFileSync(file, /```json\n([\s\S]*?)```/.exec(section)[1])
  chmodSync(file, 0o600)
  assert.equal(turnSetting({ env: { SHARESIES_HOME: home } }).source, file)
  for (const name of [TURN_FILE, TURN_USERNAME, TURN_PASSWORD]) assert.ok(section.includes(name), name)
})

test('guide-tag: every install command names the release being described, not main', () => {
  const tagged = 'npx github:AnEntrypoint/sharesies#v' + VERSION
  assert.equal(RUN_COMMAND, tagged)
  for (const name of ['README.md', 'docs/guide.md', 'docs/notes/supply-chain.md', 'docs/notes/bot-program.md']) {
    const text = readFileSync(new URL('../' + name, import.meta.url), 'utf8')
    const commands = text.match(/npx github:AnEntrypoint\/sharesies\S*/g)
    assert.ok(commands.length, name)
    for (const command of commands) assert.ok(command.replace(/[`).,]+$/, '') === tagged, name + ': ' + command)
    for (const [, branch] of text.matchAll(/--branch (\S+)/g)) assert.equal(branch, 'v' + VERSION, name)
  }
})
