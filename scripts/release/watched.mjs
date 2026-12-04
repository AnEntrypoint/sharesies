import { spawn, spawnSync } from 'node:child_process'

export function watched({ argv = process.argv.slice(1), limitMs = 480000, graceMs = 45000, tidy = () => {}, verdict = /^(SHARE_OK|FAIL) /m, passed = /^SHARE_OK /m, write = (text) => process.stdout.write(text), leave = (code) => process.exit(code) } = {}) {
  return new Promise(() => {
    const windows = process.platform === 'win32'
    const child = spawn(process.execPath, argv, { env: { ...process.env, SHARE_WORKER: '1' }, stdio: ['ignore', 'pipe', 'inherit'], detached: !windows })
    let seen = ''
    let grace = null
    let done = false
    const end = (code, why) => {
      if (done) return
      done = true
      clearTimeout(limit)
      clearTimeout(grace)
      if (why) {
        write(why + '\n')
        if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { timeout: 20000 })
        else try { process.kill(-child.pid, 'SIGKILL') } catch {}
      }
      try {
        tidy()
      } catch (err) {
        write('warn  the work directory was left behind: ' + err.code + '\n')
      }
      leave(code)
    }
    const limit = setTimeout(() => end(1, 'FAIL  the check did not finish in time'), limitMs)
    child.stdout.on('data', (data) => {
      seen += data
      write(String(data))
      if (!grace && verdict.test(seen)) grace = setTimeout(() => end(passed.test(seen) ? 0 : 1, 'warn  the checking process did not exit by itself and was stopped'), graceMs)
    })
    child.on('exit', (status) => end(status === 0 && passed.test(seen) ? 0 : 1))
  })
}
