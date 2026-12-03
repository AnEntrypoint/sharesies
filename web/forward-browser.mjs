import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { chromium } from 'playwright'
import { connect, listen, makeShare } from '../src/forward/fixtures.mjs'

const SEPARATE_ORIGIN = true

const BOOT = `<!doctype html><title>bootstrap</title><body><script>
navigator.serviceWorker.addEventListener('message', async (event) => {
  event.ports[0].postMessage(await window.forward(event.data.path))
})
navigator.serviceWorker.startMessages()
;(async () => {
  await navigator.serviceWorker.register('/_sw.js')
  await navigator.serviceWorker.ready
  if (!navigator.serviceWorker.controller) await new Promise((done) => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }))
  const frame = document.createElement('iframe')
  frame.src = '/'
  document.body.append(frame)
})()
</script>`

const WORKER = `
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/_') || url.pathname === '/zellous') return
  event.respondWith((async () => {
    const pages = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })
    const boot = pages.find((page) => new URL(page.url).pathname === '/_boot.html')
    const channel = new MessageChannel()
    const answer = new Promise((done) => { channel.port1.onmessage = (m) => done(m.data) })
    boot.postMessage({ path: url.pathname + url.search }, [channel.port2])
    const r = await answer
    if (r.error) return new Response(r.error, { status: 502 })
    const body = Uint8Array.from(atob(r.body), (c) => c.charCodeAt(0))
    return new Response(body, { status: r.status, headers: r.headers })
  })())
})
`

const APP_SCRIPT = (outside) => `
const out = document.body.dataset
out.ran = 'yes'
try { out.parent = String(window.top.localStorage.getItem('zellous-secret')) } catch { out.parent = 'blocked' }
const image = new Image()
image.src = '${outside}/image'
fetch('${outside}/fetch', { mode: 'no-cors' }).then(() => { out.fetch = 'sent' }, () => { out.fetch = 'blocked' })
const script = document.createElement('script')
script.src = '/untyped'
script.onload = script.onerror = () => { out.untyped = window.sniffed ? 'ran' : 'refused' }
document.body.append(script)
`

async function serve(handler) {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, origin: 'http://127.0.0.1:' + server.address().port, close: () => { server.closeAllConnections(); server.close() } }
}

test('fwd-browser: a forwarded page on a second origin runs, cannot reach Zellous or another server, and cannot be sniffed into a script', { timeout: 90000 }, async (t) => {
  const outside = await listen((req, res) => res.end('outside'))
  t.after(outside.close)
  const outsideOrigin = 'http://127.0.0.1:' + outside.port
  const app = await listen((req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><body><script src="/app.js"></script>')
    if (req.url === '/app.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(APP_SCRIPT(outsideOrigin))
    if (req.url === '/untyped') return res.writeHead(200).end('window.sniffed = true')
    res.writeHead(404).end()
  })
  t.after(app.close)

  const pages = {}
  const handler = (req, res) => {
    if (req.url === '/_boot.html') return res.writeHead(200, { 'content-type': 'text/html' }).end(BOOT)
    if (req.url === '/_sw.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(WORKER)
    if (req.url === '/zellous') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><script>localStorage.setItem('zellous-secret','NSEC')</script><iframe sandbox="allow-scripts allow-forms allow-same-origin" allow="" referrerpolicy="no-referrer" src="${pages.share}/_boot.html"></iframe>`)
    res.writeHead(404).end()
  }
  const zellous = await serve(handler)
  const domain = await serve(handler)
  t.after(zellous.close)
  t.after(domain.close)
  pages.share = SEPARATE_ORIGIN ? domain.origin : zellous.origin

  const share = makeShare(app.port, { frameAncestor: "'self' " + zellous.origin })
  const guest = connect(share, { scope: 'read' })
  const forward = async (path) => {
    const r = await guest.request({ path }, 5000)
    const body = Buffer.concat(guest.of(r.id).filter((m) => m.t === 'body').map((m) => m.bytes))
    const headers = guest.of(r.id).find((m) => m.t === 'response')?.headers
    return r.error ? { error: r.error } : { status: r.status, headers, body: body.toString('base64') }
  }

  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.exposeBinding('forward', (_, path) => forward(path))
  await page.goto(zellous.origin + '/zellous')

  const deadline = Date.now() + 30000
  let seen = null
  while (Date.now() < deadline) {
    const frame = page.frames().find((f) => f.url() === pages.share + '/')
    seen = frame && await frame.evaluate(() => ({ ...document.body.dataset })).catch(() => null)
    if (seen?.ran && seen.fetch && seen.untyped) break
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(seen?.ran, 'yes', 'the forwarded page did not run')
  assert.equal(seen.parent, 'blocked', 'the page reached the Zellous storage')
  assert.deepEqual(outside.seen.map((s) => s.url), [], 'the page reached a second server')
  assert.equal(seen.untyped, 'refused', 'an untyped response ran as a script')
  assert.ok(app.seen.some((s) => s.url === '/app.js'))})
