const MAX_COOKIES = 100
const MAX_COOKIE_BYTES = 4096

const within = (path, scope) => path === scope || (path.startsWith(scope) && (scope.endsWith('/') || path[scope.length] === '/'))

export function createCookieJar({ now = Date.now } = {}) {
  const cookies = new Map()
  return {
    store(headers = []) {
      for (const line of headers) {
        const [pair, ...attributes] = String(line).split(';')
        const at = pair.indexOf('=')
        if (at < 1 || pair.length > MAX_COOKIE_BYTES) continue
        const name = pair.slice(0, at).trim()
        const value = pair.slice(at + 1).trim()
        const options = new Map(attributes.map((a) => {
          const [k, ...v] = a.split('=')
          return [k.trim().toLowerCase(), v.join('=').trim()]
        }))
        const path = options.get('path')?.startsWith('/') ? options.get('path') : '/'
        const maxAge = options.has('max-age') ? Number(options.get('max-age')) : null
        const expires = maxAge !== null ? now() + maxAge * 1000 : options.has('expires') ? Date.parse(options.get('expires')) : null
        const key = name + ' ' + path
        cookies.delete(key)
        if (expires !== null && !(expires > now())) continue
        cookies.set(key, { name, value, path, expires })
        if (cookies.size > MAX_COOKIES) cookies.delete(cookies.keys().next().value)
      }
    },
    header(requestPath) {
      const path = requestPath.split('?')[0]
      return [...cookies.values()]
        .filter((c) => (c.expires === null || c.expires > now()) && within(path, c.path))
        .map((c) => c.name + '=' + c.value)
        .join('; ')
    }
  }
}
