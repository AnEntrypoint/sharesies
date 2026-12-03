import headless from '@xterm/headless'
import serialize from '@xterm/addon-serialize'

export function createScreen(cols, rows) {
  const terminal = new headless.Terminal({ cols, rows, scrollback: 0, allowProposedApi: true })
  const serializer = new serialize.SerializeAddon()
  terminal.loadAddon(serializer)
  let blank = true
  return {
    get blank() {
      return blank
    },
    write(data) {
      blank = false
      terminal.write(data)
    },
    resize(width, height) {
      terminal.resize(width, height)
    },
    snapshot(deliver) {
      terminal.write('', () => deliver(serializer.serialize({ scrollback: 0 })))
    },
    dispose() {
      terminal.dispose()
    }
  }
}
