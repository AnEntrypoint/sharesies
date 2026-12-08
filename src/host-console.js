const PREFIX = 0x1d
const INTERRUPT = 0x03
const ENTER = [0x0d, 0x0a]
const TARGETED = { k: 'kick', x: 'revoke invite of', r: 'make read-only', g: 'give input to' }
const HELP = 'l list, k<n> kick, x<n> revoke invite, r<n> read-only, g<n> give input (n then Enter), p panic'

export function takeKeyboard(input, feed) {
  input.setRawMode(true)
  input.on('data', feed)
  input.resume()
  return () => {
    input.setRawMode(false)
    input.off('data', feed)
    input.pause()
  }
}

export function createHostConsole({ session, revoke, panic, forward, quit, print, answerMs = 60000 }) {
  let state = null
  let question = null

  const settle = (allowed) => {
    const open = question
    if (!open) return false
    question = null
    clearTimeout(open.timer)
    open.resolve(allowed)
    print(allowed ? 'allowed' : 'refused')
    return true
  }

  const list = () => {
    const clients = session.listClients()
    if (!clients.length) return print('no guests connected')
    for (const c of clients) print(`${c.client}: ${c.role} invite=${c.invite} via ${c.transport} ${c.remote} inputs=${c.inputs}${c.until ? ' until ' + new Date(c.until).toISOString() : ''}`)
  }

  const run = (command, id) => {
    const target = session.listClients().find((c) => c.client === id)
    if (!target) return print('no guest number ' + id)
    const done = {
      k: () => session.kick(id),
      x: () => revoke(target.invite),
      r: () => session.setRole(id, 'view'),
      g: () => session.setRole(id, 'input')
    }[command]()
    print(done ? `${TARGETED[command]} ${id}: done` : `${TARGETED[command]} ${id}: not allowed in this session`)
  }

  const command = (byte) => {
    const key = String.fromCharCode(byte)
    if (byte === PREFIX) {
      state = null
      return forward(Buffer.from([PREFIX]))
    }
    if (TARGETED[key]) {
      state = { command: key, digits: '' }
      return
    }
    state = null
    if (question && (key === 'y' || key === 'n')) return settle(key === 'y')
    if (key === 'l') return list()
    if (key === 'p') {
      panic()
      return print('panic: every guest dropped and every invite revoked')
    }
    print('cancelled')
  }

  const argument = (byte) => {
    const key = String.fromCharCode(byte)
    if (/\d/.test(key)) {
      state.digits += key
      return
    }
    const pending = state
    state = null
    if (ENTER.includes(byte) && pending.digits) return run(pending.command, Number(pending.digits))
    print('cancelled')
  }

  return {
    ask(text) {
      if (question) return Promise.resolve(false)
      print(text)
      print('press Ctrl+] then y to allow, or Ctrl+] then n to refuse')
      return new Promise((resolve) => {
        question = { resolve, timer: setTimeout(() => settle(false), answerMs) }
        question.timer.unref?.()
      })
    },
    feed(data) {
      let start = 0
      const flush = (end) => {
        if (end > start) forward(data.subarray(start, end))
      }
      for (let i = 0; i < data.length; i++) {
        const byte = data[i]
        if (state === null) {
          if (byte !== PREFIX && byte !== INTERRUPT) continue
          flush(i)
          start = i + 1
          if (byte === INTERRUPT) return quit()
          state = 'armed'
          print(HELP)
          continue
        }
        start = i + 1
        if (byte === INTERRUPT) return quit()
        if (state === 'armed') command(byte)
        else argument(byte)
      }
      if (state === null) flush(data.length)
    }
  }
}
