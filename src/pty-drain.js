import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const DRAIN_MS = 200
const DRAIN_BYTES = 4 * 1024 * 1024
const DIR = '/proc/self/fd'

function masters() {
  try {
    return new Set(fs.readdirSync(DIR).filter((name) => {
      try {
        return fs.readlinkSync(DIR + '/' + name).endsWith('ptmx')
      } catch {
        return false
      }
    }).map(Number))
  } catch {
    return new Set()
  }
}

function readLeft(fd) {
  const result = spawnSync('cat', [], { stdio: [fd, 'pipe', 'ignore'], timeout: DRAIN_MS, killSignal: 'SIGKILL', maxBuffer: DRAIN_BYTES })
  return result.stdout ?? Buffer.alloc(0)
}

export function spawnDrainable(spawn) {
  const before = masters()
  const pty = spawn()
  const opened = [...masters()].filter((fd) => !before.has(fd))
  if (opened.length === 1) pty.drain = () => readLeft(opened[0])
  return pty
}
