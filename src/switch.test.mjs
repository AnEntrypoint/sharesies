import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import PTY from 'tt-native'

const helper = fileURLToPath(new URL('./switch-terminal.mjs', import.meta.url))
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const SWITCH = '\x1d'
const CLEAR = '\x1b[2J\x1b[H'

test('switch-keys: in a real terminal Ctrl+] with a number, n, p, itself and q moves between two joined sessions', { skip: process.platform === 'win32', timeout: 50000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-switch-'))
  const terminal = PTY.spawn(process.execPath, [helper], { cwd: dir, env: { ...process.env, SHARESIES_HOME: dir }, width: 200, height: 40 })
  let out = ''
  let exited = false
  terminal.on('data', (data) => { out += data })
  terminal.once('exit', () => { exited = true })
  t.after(() => {
    if (!exited) terminal.kill('SIGKILL')
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const until = async (check, what, ms = 8000) => {
    const deadline = Date.now() + ms
    while (!check()) {
      if (Date.now() > deadline) throw new Error('timed out: ' + what + '\n' + JSON.stringify(out.slice(-800)))
      await nap(25)
    }
  }
  const screen = () => out.slice(out.lastIndexOf(CLEAR))
  const front = () => [...out.matchAll(/\x1b\]0;sharesies (\d)\/2/g)].at(-1)?.[1]
  const typed = async (line, answer) => {
    terminal.write(line + '\r')
    await until(() => out.includes(answer), answer)
  }

  await until(() => out.split('you can type in this session').length === 3, 'two sessions joined', 25000)
  await until(() => front() === '1' && screen().includes('SCREEN-OF-ONE'), 'the first session in front')
  await typed('alpha', 'ONE got alpha')

  terminal.write(SWITCH + '2')
  await until(() => front() === '2' && screen().includes('SCREEN-OF-TWO'), 'the second session by number')
  assert.doesNotMatch(screen(), /SCREEN-OF-ONE|ONE got/)
  await typed('bravo', 'TWO got bravo')

  terminal.write(SWITCH + '1')
  await until(() => front() === '1' && screen().includes('ONE got alpha'), 'back to the first, with what it had printed')
  await typed('charlie', 'ONE got charlie')

  terminal.write(SWITCH + 'n')
  await until(() => front() === '2', 'the next session')
  await typed('delta', 'TWO got delta')
  terminal.write(SWITCH + 'p')
  await until(() => front() === '1', 'the previous session')

  await typed('echo' + SWITCH + SWITCH + 'foxtrot', 'ONE got echo^]foxtrot')
  terminal.write(SWITCH + '7')
  await typed('golf', 'ONE got golf')
  assert.doesNotMatch(out, /TWO got (alpha|charlie|golf|echo)|ONE got (bravo|delta)|got [27np]/)

  terminal.write(SWITCH + 'q')
  await until(() => exited && out.includes('CLIENT-LEFT 0 raw=false'), 'q leaves every session and gives the terminal back', 12000)
})
