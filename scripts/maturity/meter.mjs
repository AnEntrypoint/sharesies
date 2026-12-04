import fs from 'node:fs'

function portsOf(pid) {
  const inodes = new Set(fs.readdirSync('/proc/' + pid + '/fd').flatMap((fd) => {
    try {
      return /^socket:\[(\d+)\]$/.exec(fs.readlinkSync('/proc/' + pid + '/fd/' + fd))?.[1] ?? []
    } catch {
      return []
    }
  }))
  const rows = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap((table) => fs.readFileSync(table, 'utf8').trim().split('\n').slice(1))
  return new Set(rows.map((row) => row.trim().split(/\s+/)).filter((cell) => inodes.has(cell[9])).map((cell) => parseInt(cell[1].split(':')[1], 16)))
}

const replaceable = (kind) => kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000) || (kind >= 30000 && kind < 40000)
const address = (event) => [event.kind, event.pubkey, event.tags.find((tag) => tag[0] === 'd')?.[1] ?? ''].join(' ')

function keepAsARelayWould(relay) {
  const take = relay._handleEvent.bind(relay)
  relay._handleEvent = (socket, event) => {
    take(socket, event)
    if (!replaceable(event?.kind)) return
    const same = relay.events.filter((held) => address(held) === address(event))
    const newest = same.reduce((best, held) => (held.created_at > best.created_at ? held : best))
    relay.events = relay.events.filter((held) => held === newest || !same.includes(held))
  }
}

export function meter(relays) {
  const seen = []
  let counting = false
  const note = (socket, way, data) => {
    if (!counting) return
    const text = String(data)
    seen.push({ port: socket._socket?.remotePort, way, type: /^\["([A-Z]+)"/.exec(text)?.[1] ?? 'other', bytes: Buffer.byteLength(text) })
  }
  for (const relay of relays) {
    keepAsARelayWould(relay)
    const watch = (socket) => {
      const send = socket.send.bind(socket)
      socket.send = (data, ...rest) => {
        note(socket, 'in', data)
        return send(data, ...rest)
      }
      socket.on('message', (data) => note(socket, 'out', data))
    }
    for (const socket of relay.wss.clients) watch(socket)
    relay.wss.on('connection', watch)
  }
  return {
    start() {
      seen.length = 0
      counting = true
    },
    of(pid, minutes) {
      counting = false
      const own = portsOf(pid)
      const total = { connections: own.size, messagesOutPerMinute: 0, bytesOutPerMinute: 0, messagesInPerMinute: 0, bytesInPerMinute: 0, types: {} }
      for (const one of seen.filter((each) => own.has(each.port))) {
        const way = one.way === 'out' ? 'Out' : 'In'
        total['messages' + way + 'PerMinute'] += 1 / minutes
        total['bytes' + way + 'PerMinute'] += one.bytes / minutes
        total.types[one.way + ' ' + one.type] = (total.types[one.way + ' ' + one.type] ?? 0) + 1
      }
      return total
    }
  }
}
