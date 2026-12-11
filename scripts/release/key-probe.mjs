import { createRequire } from 'node:module'
import { writeFileSync, mkdtempSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const PTY = createRequire(import.meta.url)('tt-native')
const dir = mkdtempSync(path.join(os.tmpdir(), 'keys-'))
const app = path.join(dir, 'app.cjs')
writeFileSync(app, "if (process.argv[2]) process.stdout.write(process.argv[2] === '9001' ? '\\x1b[?9001h' : ''); process.stdin.setRawMode(true); process.stdin.on('data', (d) => process.stdout.write('GOT ' + d.toString('hex') + ';')); console.log('UP'); setTimeout(() => process.exit(0), 8000)")
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const windows = process.platform === 'win32'

for (const mode of ['plain', '9001']) {
  const command = [process.execPath, app, mode]
  const pty = (PTY.default ?? PTY).spawn(windows ? command.join(' ') : command[0], windows ? [] : command.slice(1), { cwd: dir, env: process.env, width: 200, height: 40 })
  let out = ''
  pty.on('data', (d) => { out += d.toString() })
  await pause(2500)
  for (const keys of ['\x1d', 'l', '\r', '\x1b[221;27;29;1;8;1_', '\x03']) {
    out = ''
    pty.write(Buffer.from(keys))
    await pause(700)
    console.log(mode, JSON.stringify(keys), '->', (out.match(/GOT [0-9a-f]+;/g) ?? []).join(' ') || JSON.stringify(out.slice(-80)))
  }
  pty.kill()
  await pause(500)
}
process.exit(0)
