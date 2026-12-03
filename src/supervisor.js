import fs from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'

const GRACE_MS = 300
const REAP_TIMEOUT_MS = 15000

function processTable() {
  if (fs.existsSync('/proc/self/stat')) {
    return fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((name) => {
      try {
        const stat = fs.readFileSync('/proc/' + name + '/stat', 'utf8')
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        return [{ pid: Number(name), parent: Number(fields[1]), session: Number(fields[3]) }]
      } catch {
        return []
      }
    })
  }
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' }).trim().split('\n').map((line) => {
    const [pid, parent, group] = line.trim().split(/\s+/).map(Number)
    return { pid, parent, session: group }
  })
}

function members(leader) {
  const table = processTable()
  const found = new Set(table.filter((p) => p.session === leader || p.pid === leader).map((p) => p.pid))
  for (let size = -1; size !== found.size;) {
    size = found.size
    for (const p of table) if (found.has(p.parent)) found.add(p.pid)
  }
  found.delete(process.pid)
  return [...found]
}

function signal(pids, name) {
  for (const pid of pids) {
    try {
      process.kill(pid, name)
    } catch {}
  }
}

let job = null
let received = ''
let reaping = false

function reap() {
  if (reaping) return
  reaping = true
  if (!job) process.exit(0)
  const first = members(job.pid)
  signal(first, 'SIGHUP')
  setTimeout(() => {
    signal([...new Set([...first, ...members(job.pid)])], 'SIGKILL')
    if (job.reap) spawnSync(job.reap[0], job.reap.slice(1), { stdio: 'ignore', timeout: REAP_TIMEOUT_MS })
    process.exit(0)
  }, GRACE_MS)
}

for (const name of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(name, () => {})
process.stdin.on('data', (data) => {
  received += data
  const end = received.indexOf('\n')
  if (!job && end >= 0) job = JSON.parse(received.slice(0, end))
})
process.stdin.on('end', reap)
process.stdin.on('error', reap)
