import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SUPERVISOR = fileURLToPath(new URL('./supervisor.js', import.meta.url))

export function startGuard() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SUPERVISOR], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
    child.once('error', reject)
    child.stdin.on('error', () => {})
    child.once('spawn', () => {
      child.unref()
      child.stdin.unref?.()
      resolve({
        watch: (pid, reap = null) => child.stdin.write(JSON.stringify({ pid, reap }) + '\n'),
        release: () => child.stdin.end()
      })
    })
  })
}
