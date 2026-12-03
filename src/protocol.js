import c from 'compact-encoding'

const stringArray = c.array(c.string)

const handshakeSpawn = {
  preencode(state, s) {
    c.string.preencode(state, s.command || '')
    stringArray.preencode(state, s.args || [])
    c.uint.preencode(state, s.width)
    c.uint.preencode(state, s.height)
  },
  encode(state, s) {
    c.string.encode(state, s.command || '')
    stringArray.encode(state, s.args || [])
    c.uint.encode(state, s.width)
    c.uint.encode(state, s.height)
  },
  decode(state) {
    return {
      command: c.string.decode(state),
      args: stringArray.decode(state),
      width: c.uint.decode(state),
      height: c.uint.decode(state)
    }
  }
}

const resize = {
  preencode(state, r) {
    c.uint.preencode(state, r.width)
    c.uint.preencode(state, r.height)
  },
  encode(state, r) {
    c.uint.encode(state, r.width)
    c.uint.encode(state, r.height)
  },
  decode(state) {
    return {
      width: c.uint.decode(state),
      height: c.uint.decode(state)
    }
  }
}

const protocol = { handshakeSpawn, resize }

export async function getProtocol() {
  return protocol
}
