import { createHash } from 'node:crypto'
import { policy } from 'wireweave'
import { quorum, REDUCED_AFTER_MS, PROBE_MS } from 'wireweave/capabilities'
import { createVerifier } from '../zellous/events.js'

export const PRIVATE_SHAPE = /^[0-9a-f]{32}$/

export const grantFilter = (bot) => ({ kinds: [30078], '#r': [bot], '#t': [policy.BOT_TAG], limit: 50 })

export const channelHex = (server, channel) => createHash('sha256').update(server + ':' + channel).digest('hex')

export function createBotPolicy({ relays, server, bot, admin, now = Date.now, probeMs = PROBE_MS, staleMs = REDUCED_AFTER_MS, onChange = () => {} }) {
  const verify = createVerifier()
  let held = null
  let lastGoodRead = null
  let closed = false
  let timer = null
  let asked = ''

  const state = () => (held ??= policy.resolve({ events: relays.events(), server, now: now(), verify }))

  const unlisten = relays.listen(() => {
    held = null
    queueMicrotask(onChange)
  })

  async function probe() {
    for (let pass = 0; pass < 3 && !closed; pass++) {
      const wanted = [...policy.filters({ server, state: state() }), grantFilter(bot)]
      const text = JSON.stringify(wanted)
      if (pass && text === asked) return
      asked = text
      const answered = await relays.probe(wanted, Math.min(5000, staleMs))
      held = null
      if (answered >= quorum(relays.size)) lastGoodRead = now()
      onChange()
    }
  }

  const loop = async () => {
    await probe()
    if (closed) return
    timer = setTimeout(loop, probeMs)
    timer.unref?.()
  }

  const windows = (channel, atS) => {
    const current = state()
    const line = policy.lineOf(current, channel)
    return (current.bots.get(bot)?.windows ?? []).filter((w) => w.by === admin && atS >= w.from && atS < w.to && line.some((id) => w.channels.includes(id)))
  }

  function permit(channel) {
    if (lastGoodRead === null || now() - lastGoodRead >= staleMs) return 'unreadable'
    held = null
    const atS = Math.floor(now() / 1000)
    if (PRIVATE_SHAPE.test(channel)) return 'private'
    if (!policy.botAllows(state(), bot, channel, atS) || !windows(channel, atS).length) return 'not granted'
    return policy.decide({ state: state(), subject: bot, permission: 'send', channel, now: now() }).allow ? 'ok' : 'not allowed'
  }

  return {
    state,
    readable: () => lastGoodRead !== null && now() - lastGoodRead < staleMs,
    permit,
    perMinute: (channel) => windows(channel, Math.floor(now() / 1000)).sort((a, b) => b.made - a.made)[0]?.perMinute ?? 0,
    slowmode: (channel) => policy.slowmodeFor(state(), bot, channel) || 0,
    channels: () => [...new Set((state().bots.get(bot)?.windows ?? []).filter((w) => w.by === admin && w.to > now() / 1000).flatMap((w) => w.channels))],
    start: loop,
    close() {
      closed = true
      clearTimeout(timer)
      unlisten()
    }
  }
}
