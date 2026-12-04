import { runServer } from '../../src/server.js'
import { runBot } from '../../src/bot/run.js'
import { runStore } from '../../src/store/run.js'

process.once('message', async ({ mode, options }) => {
  const quiet = { localTTY: false, iceServers: [], confirmPairing: () => true, print() {} }
  const share = { command: 'cat', ...quiet, ...options }
  const starts = {
    share: () => runServer(share),
    web: () => runServer({ ...share, web: true }),
    pair: () => runServer(share),
    bot: () => runBot({ ...quiet, reveal() {}, listen: '127.0.0.1:0', ...options }),
    store: () => runStore({ ...quiet, ...options })
  }
  try {
    const host = await starts[mode]()
    process.send({ ready: true, invites: host.invites?.map((one) => one.webUrl?.split('#')[1] ?? one.invite) ?? [] })
  } catch (err) {
    process.send({ failed: err.message })
    return
  }
  let from = null
  process.on('message', (word) => {
    if (word === 'from') from = { cpu: process.cpuUsage(), at: Date.now() }
    if (word === 'until') {
      const used = process.cpuUsage(from.cpu)
      process.send({ sample: { cpuMsPerMinute: (used.user + used.system) / 1000 / ((Date.now() - from.at) / 60000), residentMB: process.memoryUsage().rss / 1048576 } })
    }
  })
})
process.on('disconnect', () => process.exit(0))
