export const CHUNK_BYTES = 16 * 1024
const MAX_HEADER_BYTES = 48 * 1024

export function encodeMessage(header, bytes = null) {
  const head = Buffer.from(JSON.stringify(header))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(head.length)
  return Buffer.concat(bytes ? [length, head, bytes] : [length, head])
}

const SHAPES = {
  request: ['id', 'method', 'path', 'headers', 'length'],
  body: ['id'],
  end: ['id'],
  abort: ['id'],
  'socket-open': ['id', 'path', 'protocols'],
  'socket-data': ['id', 'binary', 'more'],
  'socket-close': ['id', 'code']
}
const WITH_BYTES = new Set(['body', 'socket-data'])

export function readMessage(payload) {
  const buffer = Buffer.from(payload)
  if (buffer.length < 4) return null
  const length = buffer.readUInt32BE(0)
  if (length > MAX_HEADER_BYTES || 4 + length > buffer.length) return null
  try {
    return { header: JSON.parse(buffer.subarray(4, 4 + length)), bytes: buffer.subarray(4 + length) }
  } catch {
    return null
  }
}

export function parseGuestMessage(payload) {
  const message = readMessage(payload)
  const header = message?.header
  const fields = header && typeof header.t === 'string' && Object.hasOwn(SHAPES, header.t) ? SHAPES[header.t] : null
  if (!fields) return null
  if (Object.keys(header).some((k) => k !== 't' && !fields.includes(k))) return null
  if (!Number.isSafeInteger(header.id) || header.id < 1) return null
  if (message.bytes.length > (WITH_BYTES.has(header.t) ? CHUNK_BYTES : 0)) return null
  return message
}
