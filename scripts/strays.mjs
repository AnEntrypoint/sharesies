import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

export const MARK = 'RUN_MARK'
const SETTLE_MS = 3000

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const directoryOf = (pid) => {
  try {
    return fs.readlinkSync('/proc/' + pid + '/cwd')
  } catch {
    return ''
  }
}

export function strays(mark) {
  if (!mark || process.platform !== 'linux') return []
  const entry = MARK + '=' + mark
  return fs.readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid)
    .filter((pid) => read('/proc/' + pid + '/environ').split('\0').includes(entry))
    .map((pid) => ({ pid: Number(pid), cwd: directoryOf(pid), command: read('/proc/' + pid + '/cmdline').split('\0').join(' ').slice(0, 120) }))
}

const hold = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export function sweep(mark, { settleMs = SETTLE_MS } = {}) {
  const deadline = Date.now() + settleMs
  let found = strays(mark)
  while (found.length && Date.now() < deadline) {
    hold(100)
    found = strays(mark)
  }
  for (const { pid } of found) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  return found
}

export const describe = (found) => found.map((s) => s.pid + ' in ' + s.cwd + ': ' + s.command).join('\n')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = sweep(process.argv[2])
  console.log(found.length ? 'stopped ' + found.length + ' stray processes\n' + describe(found) : 'no stray process')
  process.exit(found.length ? 1 : 0)
}
