import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { VERSION } from '../src/version.js'

export const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' }

export const contentTypeFor = (file) => TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream'

export function resolveInside(root, urlPath) {
  let decoded
  try { decoded = decodeURIComponent(urlPath) } catch { return null }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
  const file = path.resolve(root, rel)
  if (file !== root && !file.startsWith(root + path.sep)) return null
  return file
}

export function parseServeArgs(argv) {
  const args = { host: '127.0.0.1', port: 4173 }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--host' && argv[i + 1]) args.host = argv[++i]
    else if (arg === '--port' && argv[i + 1]) {
      args.port = Number(argv[++i])
      if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error('--port needs a number from 0 to 65535, got: ' + argv[i])
    } else throw new Error('unknown argument: ' + arg + '. Usage: node web/serve.mjs [--host <address>] [--port <number>]')
  }
  return args
}

export function createPageServer(root) {
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { allow: 'GET, HEAD' }).end()
    const file = resolveInside(root, new URL(req.url, 'http://127.0.0.1').pathname)
    if (!file) return res.writeHead(404).end()
    fs.readFile(file, (err, data2) => {
      if (err) return res.writeHead(404).end()
      const name = path.basename(file)
      const cache = name === 'index.html' || name === 'bundle.js' ? 'no-cache' : 'public, max-age=3600'
      res.writeHead(200, { 'content-type': contentTypeFor(file), 'cache-control': cache })
      res.end(req.method === 'HEAD' ? undefined : data2)
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  let args
  try { args = parseServeArgs(process.argv.slice(2)) } catch (err) { console.error(err.message); process.exit(2) }
  if (!fs.existsSync(path.join(dir, 'bundle.js'))) {
    console.error('web/bundle.js is missing. Build the page first: npm run build:web')
    process.exit(1)
  }
  const origin = 'http://' + args.host + ':' + args.port + '/'
  createPageServer(dir).listen(args.port, args.host, () => {
    console.log('sharesies page: ' + origin)
    console.log('Share with this page: npx github:AnEntrypoint/sharesies#v' + VERSION + ' --web --web-base ' + origin + ' htop')
    console.log('Guests open the link it prints. Ctrl+C stops this server.')
  })
}
