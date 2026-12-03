export const SENSITIVE_PORTS = Object.freeze({
  1433: 'SQL Server', 1521: 'Oracle', 2049: 'NFS', 2375: 'Docker', 2376: 'Docker', 2379: 'etcd', 2380: 'etcd', 3306: 'MySQL',
  3389: 'remote desktop', 5432: 'PostgreSQL', 5672: 'AMQP', 5900: 'VNC', 5901: 'VNC', 5902: 'VNC', 5903: 'VNC', 5904: 'VNC',
  5905: 'VNC', 5906: 'VNC', 5907: 'VNC', 5908: 'VNC', 5909: 'VNC', 5984: 'CouchDB', 6379: 'Redis', 6443: 'Kubernetes',
  8001: 'kubectl proxy', 8500: 'Consul', 9200: 'Elasticsearch', 9222: 'browser debugger', 9229: 'Node debugger',
  10250: 'kubelet', 11211: 'memcached', 11434: 'Ollama', 15672: 'RabbitMQ', 27017: 'MongoDB'
})

export const sensitiveService = (port) => SENSITIVE_PORTS[port] ?? (port < 1024 ? 'a system service' : null)

export function checkPort(port, { sensitive = false } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--forward needs one port number from 1 to 65535')
  const service = sensitiveService(port)
  if (service && !sensitive) throw new Error(`port ${port} is usually ${service}; add --forward-sensitive if you really mean to share it`)
  return port
}

export function checkAddress(address) {
  if (address !== '127.0.0.1' && address !== '::1') throw new Error('forwarding goes to 127.0.0.1 or ::1 only')
  return address
}

export const READ_METHODS = Object.freeze(['GET', 'HEAD', 'OPTIONS'])
export const WRITE_METHODS = Object.freeze(['POST', 'PUT', 'PATCH', 'DELETE'])

export const methodAllowed = (method, scope) => READ_METHODS.includes(method) || (scope === 'full' && WRITE_METHODS.includes(method))

const MAX_PATH = 8192
export const validPath = (path) => typeof path === 'string' && path.length <= MAX_PATH && /^\/(?!\/)[\x21-\x7e]*$/.test(path)

const REQUEST_HEADERS = new Set(['accept', 'accept-language', 'authorization', 'cache-control', 'content-type', 'if-modified-since', 'if-none-match', 'range', 'x-csrf-token', 'x-requested-with', 'x-xsrf-token'])
const FRAMING = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'expect', 'te', 'trailer', 'cookie', 'origin', 'accept-encoding'])
const TOKEN = /^[!#$%&'*+.^_`|~0-9a-z-]{1,100}$/
const VALUE = /^[\t\x20-\x7e\x80-\xff]*$/
const MAX_HEADERS = 100
const MAX_HEADER_BYTES = 32 * 1024

export function extraHeader(name) {
  const lower = String(name).toLowerCase()
  if (!TOKEN.test(lower) || FRAMING.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-')) throw new Error('this header cannot be forwarded: ' + name)
  return lower
}

export function requestHeaders(list, extra = []) {
  if (!Array.isArray(list) || list.length > MAX_HEADERS) return null
  const out = Object.create(null)
  let size = 0
  for (const pair of list) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') return null
    const name = pair[0].toLowerCase()
    size += name.length + pair[1].length
    if (!TOKEN.test(name) || !VALUE.test(pair[1]) || size > MAX_HEADER_BYTES) return null
    if (!REQUEST_HEADERS.has(name) && !extra.includes(name)) continue
    out[name] = name in out ? out[name] + ', ' + pair[1] : pair[1]
  }
  return out
}

export function rewriteLocation(value, port) {
  if (!validRelative(value)) {
    let url
    try {
      url = new URL(value)
    } catch {
      return null
    }
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'http:' || !local || Number(url.port || 80) !== port || url.username || url.password) return null
    if (url.pathname.startsWith('//')) return null
    return url.pathname + url.search + url.hash
  }
  return value
}

const validRelative = (value) => !/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[\\/]{2}/.test(value) && !/[\x00-\x20\\]/.test(value)

export const contentPolicy = (frameAncestor) => [
  "default-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "connect-src 'self'", "form-action 'self'", "base-uri 'self'", "object-src 'none'",
  'frame-ancestors ' + frameAncestor
].join('; ')

const HOST_DIRECTIVES = /^\s*(frame-ancestors|report-uri|report-to)(\s|$)/i
const ownDirectives = (value) => value.split(',').map((policy) => policy.split(';').filter((part) => !HOST_DIRECTIVES.test(part)).join(';')).join(',')

const RESPONSE_HEADERS = ['content-type', 'content-range', 'content-disposition', 'accept-ranges', 'etag', 'last-modified', 'cache-control', 'content-security-policy']

export function responseHeaders(headers, { frameAncestor }) {
  const out = []
  for (const name of RESPONSE_HEADERS) {
    let value = headers[name]
    if (value === undefined) continue
    if (name === 'content-security-policy') value = ownDirectives(value)
    if (name === 'cache-control' && /\bpublic\b|s-maxage/i.test(value)) value = 'no-store'
    out.push([name, value])
  }
  if (headers['content-type'] === undefined) out.push(['content-type', 'application/octet-stream'])
  out.push(['x-content-type-options', 'nosniff'])
  out.push(['content-security-policy', contentPolicy(frameAncestor)])
  return out
}
