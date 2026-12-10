import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { contentTypeFor, createPageServer, parseServeArgs, resolveInside } from './serve.mjs'

test('serve-page: the page server serves the index, types files, and refuses paths outside its folder', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-serve-'))
  fs.writeFileSync(path.join(dir, 'index.html'), '<h1>sharesies</h1>')
  fs.writeFileSync(path.join(dir, 'bundle.js'), 'export {}')
  const server = createPageServer(dir)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const base = 'http://127.0.0.1:' + server.address().port + '/'
  const index = await fetch(base)
  assert.equal(index.status, 200)
  assert.match(index.headers.get('content-type'), /text\/html/)
  assert.match(await index.text(), /sharesies/)
  const bundle = await fetch(base + 'bundle.js')
  assert.equal(bundle.status, 200)
  assert.match(bundle.headers.get('content-type'), /javascript/)
  assert.equal(bundle.headers.get('cache-control'), 'no-cache')
  assert.equal((await fetch(base + 'nope.js')).status, 404)
  assert.equal(resolveInside(dir, '/../secret.txt'), null)
  assert.equal(resolveInside(dir, '/%2e%2e/secret.txt'), null)
  assert.equal(resolveInside(dir, '/'), path.join(dir, 'index.html'))
  assert.equal(contentTypeFor('x.css'), 'text/css')
  assert.equal(parseServeArgs([]).port, 4173)
  assert.equal(parseServeArgs(['--port', '5000']).port, 5000)
  assert.throws(() => parseServeArgs(['--port', 'nope']), /--port needs/)
  assert.throws(() => parseServeArgs(['--bogus']), /unknown argument/)
})
