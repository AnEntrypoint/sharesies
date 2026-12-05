import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from '../sharesies.mjs'
import { RUN_COMMAND } from './server.js'
import { VERSION } from './version.js'
import { TURN_FILE, TURN_PASSWORD, TURN_USERNAME, turnSetting } from './turn.js'

const guide = readFileSync(new URL('../docs/guide.md', import.meta.url), 'utf8')

test('guide-flags: every flag the user guide names is one the command accepts', () => {
  const ours = guide.replace(/^ *(npm|systemctl|journalctl|loginctl|curl|sudo (useradd|install|npm|systemctl|journalctl)) .*$/gm, '').replace(/`(--prefix|systemctl [^`]*)`/g, '')
  const flags = [...new Set(ours.match(/(?<![\w-])--[a-z][a-z-]*/g))]
  assert.ok(flags.length > 15)
  for (const flag of flags) assert.doesNotThrow(() => parseArgs([flag, flag === '--invite' ? 'a' : '1h']), flag + ' is not a flag of the command')
})

test('guide-quickstart: the guide opens with three commands that mean what their headings say', () => {
  const start = guide.indexOf('## Quickstart')
  assert.ok(start > 0 && start < guide.indexOf('## 1. Install'))
  const section = guide.slice(start, guide.indexOf('## 1. Install'))
  const commands = [...section.matchAll(/```bash\n([\s\S]*?)\n```/g)].map(([, line]) => {
    assert.ok(line.startsWith(RUN_COMMAND + ' '), line)
    return parseArgs(line.slice(RUN_COMMAND.length + 1).replace('<code>', 'zpair1code').split(' '))
  })
  assert.equal(commands.length, 3)
  const [watch, typed, forwarded] = commands
  assert.deepEqual([!!watch.input, watch.invites.length, !!watch.pair, watch.positionals], [false, 0, false, ['htop']])
  assert.deepEqual([!!typed.input, !!typed.sandbox, !!typed.dangerShell, typed.positionals], [true, true, false, ['bash']])
  assert.deepEqual([!!forwarded.input, forwarded.pair, forwarded.forward, forwarded.positionals], [false, 'zpair1code', '3000', []])
  assert.match(section, /Nobody can open\nthe app yet/)
})

test('guide-start: the first page shares for watching only, with the release file that needs no git, and quotes messages the program really says', () => {
  const section = guide.slice(guide.indexOf('## Start here'), guide.indexOf('## Quickstart'))
  assert.ok(section.length > 500 && guide.indexOf('## Start here') < guide.indexOf('## Quickstart'))
  const printed = /releases\/download\/\S+\.tgz/.exec(guide.slice(guide.indexOf('### The release file')))[0]
  const commands = [...section.matchAll(/```bash\n([\s\S]*?)\n```/g)].map(([, line]) => {
    const [npx, yes, file, ...args] = line.split(' ')
    assert.deepEqual([npx, yes, file.endsWith(printed)], ['npx', '-y', true], line)
    return parseArgs(args)
  })
  const [share, check] = commands
  assert.deepEqual([commands.length, !!share.web, !!share.shell, !!share.input, !!share.dangerShell, share.invites.length, check.positionals], [2, true, true, false, false, 0, ['doctor']])
  const said = ['web/src/client.js', 'web/index.html', 'src/notices.js', 'src/server.js', 'src/session.js', 'src/rtc-server.js'].map((name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')).join('\n')
  const quoted = section.split('### When something refuses')[1].split('\n').filter((line) => line.startsWith('| `')).flatMap((line) => line.split('|')[1].match(/`[^`]+`/g)).map((one) => one.slice(1, -1))
  assert.ok(quoted.length >= 9, quoted.join())
  for (const message of quoted.filter((one) => one !== 'spawn git ENOENT')) assert.ok(said.includes(message), 'nothing says: ' + message)
  assert.ok(said.includes('Connected (read-only)'))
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

test('guide-unit: when a service command refuses, the commands of the guide write no unit file and start nothing, and otherwise write exactly what it printed', { skip: process.platform === 'win32' }, (t) => {
  const blocks = [...guide.matchAll(/```bash\n([\s\S]*?)```/g)].map((found) => found[1])
  const writers = blocks.filter((block) => /store (system-)?service\b/.test(block))
  assert.equal(writers.length, 2)
  const printed = '[Service]\nExecStart="a\\nb"'
  for (const block of writers) {
    for (const refuses of [true, false]) {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'sharesies-guide-'))
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      const stub = (name, body) => writeFileSync(path.join(dir, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
      const answers = 'case "$*" in *"store service"|*"store system-service") ' + (refuses ? 'exit 78' : "printf '%s\\n' '" + printed + "'") + ';; '
      stub('node', answers + 'esac')
      stub('sudo', answers + '"tee "*) cat > "$STUBS/system.service";; *) echo "$*" >> "$STUBS/ran";; esac')
      for (const name of ['systemctl', 'loginctl', 'journalctl']) stub(name, 'echo "' + name + ' $*" >> "$STUBS/ran"')
      spawnSync('bash', ['-c', block], { cwd: dir, env: { PATH: dir + ':/usr/bin:/bin', HOME: dir, STUBS: dir }, timeout: 10000 })
      const written = [path.join(dir, '.config/systemd/user/sharesies-store.service'), path.join(dir, 'system.service')].filter((one) => existsSync(one))
      const ran = existsSync(path.join(dir, 'ran')) ? readFileSync(path.join(dir, 'ran'), 'utf8') : ''
      if (refuses) {
        assert.deepEqual(written, [], block)
        assert.doesNotMatch(ran, /enable --now|daemon-reload/, block)
      } else {
        assert.equal(written.length, 1, block)
        assert.equal(readFileSync(written[0], 'utf8'), printed + '\n')
        assert.match(ran, /enable --now sharesies-store\.service/)
      }
    }
  }
})
