import { readFileSync, readdirSync, readlinkSync } from 'node:fs'

const LISTEN = '0A'
const ANY4 = '00000000'
const ANY6 = '0'.repeat(32)
const ACCEPTING = Object.freeze({
  '127.0.0.1': { tcp: ['0100007F', ANY4], tcp6: ['0000000000000000FFFF00000100007F', ANY6] },
  '::1': { tcp: [], tcp6: ['00000000000000000000000001000000', ANY6] }
})

function listeners(proc, address, port) {
  const wanted = port.toString(16).toUpperCase().padStart(4, '0')
  const found = new Map()
  for (const [table, addresses] of Object.entries(ACCEPTING[address])) {
    let text
    try {
      text = readFileSync(proc + '/net/' + table, 'utf8')
    } catch (error) {
      if (table === 'tcp6' && error.code === 'ENOENT') continue
      throw error
    }
    for (const line of text.split('\n').slice(1)) {
      const field = line.trim().split(/\s+/)
      if (field[3] !== LISTEN) continue
      const [host, at] = field[1].split(':')
      if (at === wanted && addresses.includes(host)) found.set(field[9], field[7])
    }
  }
  return found
}

const startTime = (proc, pid) => {
  const stat = readFileSync(proc + '/' + pid + '/stat', 'utf8')
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
}

function ownersOf(proc, inode) {
  const link = 'socket:[' + inode + ']'
  const owners = []
  for (const pid of readdirSync(proc)) {
    if (!/^\d+$/.test(pid)) continue
    try {
      const fds = proc + '/' + pid + '/fd'
      if (readdirSync(fds).some((fd) => holds(fds + '/' + fd, link))) owners.push(pid + '@' + startTime(proc, pid))
    } catch {}
  }
  return owners
}

function holds(path, link) {
  try {
    return readlinkSync(path) === link
  } catch {
    return false
  }
}

export function watchPortOwner({ address = '127.0.0.1', port, platform = process.platform, proc = '/proc' }) {
  const blind = (reason) => ({ supported: false, reason, owners: [], check: () => 'unknown' })
  if (platform !== 'linux') return blind('this system does not show which process holds a port')
  let first
  try {
    first = listeners(proc, address, port)
  } catch {
    return blind('the socket table in ' + proc + '/net cannot be read')
  }
  if (!first.size) throw new Error('nothing is listening on ' + address + ' port ' + port + '; start the app first')
  const known = new Set(first.keys())
  const original = new Set([...first.keys()].flatMap((inode) => ownersOf(proc, inode)))
  let taken = false

  const sameProcess = (inode) => ownersOf(proc, inode).some((owner) => original.has(owner))

  return {
    supported: true,
    reason: original.size ? '' : 'the owning process belongs to another user, so any new listener counts as a takeover',
    owners: [...original].map((owner) => Number(owner.split('@')[0])),
    check() {
      if (taken) return 'taken'
      let now
      try {
        now = listeners(proc, address, port)
      } catch {
        return 'unknown'
      }
      for (const inode of now.keys()) {
        if (known.has(inode)) continue
        if (sameProcess(inode)) known.add(inode)
        else taken = true
      }
      if (taken) return 'taken'
      return now.size ? 'same' : 'gone'
    }
  }
}
