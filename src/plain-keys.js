const UNFINISHED = /\x1b(\[(\?[\d;]{0,32})?)?$/
const MODES = /\x1b\[\?([\d;]{1,32})([hl])/g
const WINDOWS_KEY_MODE = '9001'

const without = (whole, list, flag) => {
  const modes = list.split(';')
  if (!modes.includes(WINDOWS_KEY_MODE)) return whole
  const kept = modes.filter((mode) => mode !== WINDOWS_KEY_MODE)
  return kept.length ? '\x1b[?' + kept.join(';') + flag : ''
}

export function createPlainKeys() {
  let held = ''
  return (data) => {
    const text = held + Buffer.from(data).toString('latin1')
    const rest = UNFINISHED.exec(text)?.[0] ?? ''
    held = rest
    return Buffer.from(text.slice(0, text.length - rest.length).replace(MODES, without), 'latin1')
  }
}
