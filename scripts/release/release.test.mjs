import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dropSourceMaps, contentProblems, digestProblems, driftProblems, runProblems, sha256 } from './checks.mjs'
import { cleanEnvironment } from './install.mjs'
import { watched } from './watched.mjs'
import { selected } from '../red-select.mjs'
import { filled, serviceBlocks } from './guide-commands.mjs'
import { ATTEMPTS, SEQUENCES, judge } from './sandbox-attempts.mjs'
import { createTerminalFilter } from 'wireweave/terminal-filter'

const lock = {
  packages: {
    '': { version: '1.0.0' },
    'node_modules/ms': { version: '2.0.0' },
    'node_modules/ms/node_modules/inner': { version: '1.1.0' },
    'node_modules/@scope/part': { version: '3.0.0' },
    'node_modules/node-datachannel': { version: '0.32.3' },
    'node_modules/builder': { version: '9.0.0', dev: true }
  }
}
const manifest = { files: ['sharesies.mjs', 'src/*.js', 'README.md'] }

function tree(t, packages) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-release-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [key, version] of Object.entries(packages)) {
    fs.mkdirSync(path.join(root, key), { recursive: true })
    fs.writeFileSync(path.join(root, key, 'package.json'), JSON.stringify({ version }))
  }
  return root
}

const bundled = (over = {}) => ({
  'node_modules/sharesies': '1.0.0',
  ...Object.fromEntries(Object.entries({ 'node_modules/ms': '2.0.0', 'node_modules/ms/node_modules/inner': '1.1.0', 'node_modules/@scope/part': '3.0.0', 'node_modules/node-datachannel': '0.32.3', ...over }).map(([k, v]) => ['node_modules/sharesies/' + k, v]))
})

test('pin-drift: an installed tree is exactly the locked runtime packages, inside sharesies', (t) => {
  assert.deepEqual(driftProblems(tree(t, bundled()), lock), [])
  assert.match(driftProblems(tree(t, bundled({ 'node_modules/ms': '2.1.3' })), lock).join(), /ms is 2\.1\.3, locked 2\.0\.0/)
  assert.match(driftProblems(tree(t, bundled({ 'node_modules/ms/node_modules/inner': '1.2.0' })), lock).join(), /inner is 1\.2\.0/)
  assert.match(driftProblems(tree(t, bundled({ 'node_modules/extra': '1.0.0' })), lock).join(), /not in the lockfile: node_modules\/extra/)
  assert.match(driftProblems(tree(t, { ...bundled(), 'node_modules/ms': '2.1.3' }), lock).join(), /resolved today: node_modules\/ms/)
  const missing = bundled()
  delete missing['node_modules/sharesies/node_modules/@scope/part']
  assert.match(driftProblems(tree(t, missing), lock).join(), /@scope\/part is missing/)
})

const good = ['package/package.json', 'package/sharesies.mjs', 'package/src/a.js', 'package/README.md', 'package/node_modules/ms/index.js', 'package/node_modules/@scope/part/x.js']

test('pin-contents: only the package files and the locked runtime packages go out', () => {
  assert.deepEqual(contentProblems(good, manifest, lock), [])
  for (const stray of ['package/.env', 'package/src/deep/a.js', 'package/src/a.jsx', 'package/node_modules/builder/index.js', 'package/node_modules/unlisted/index.js', 'elsewhere/x', 'package/../x']) {
    assert.equal(contentProblems([...good, stray], manifest, lock).length, 1, stray)
  }
})

test('pin-host-binary: a node-datachannel binary of the build machine never goes out', () => {
  assert.match(contentProblems(['package/node_modules/node-datachannel/build/Release/node_datachannel.node'], manifest, lock).join(), /fetched on this machine/)
  assert.deepEqual(contentProblems(['package/node_modules/node-datachannel/dist/index.js'], manifest, lock), [])
})

test('pin-maps: source maps are left out of the installed packages and a file that carries one is refused', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-maps-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'ms', 'dist'), { recursive: true })
  for (const name of ['dist/a.js', 'dist/a.js.map', 'dist/a.d.ts.map', 'dist/a.cjs.map', 'dist/a.mjs.map', 'dist/tiles.map', 'dist/a.d.ts']) fs.writeFileSync(path.join(root, 'ms', name), 'x')
  dropSourceMaps(root)
  assert.deepEqual(fs.readdirSync(path.join(root, 'ms', 'dist')).sort(), ['a.d.ts', 'a.js', 'tiles.map'])
  assert.match(contentProblems([...good, 'package/node_modules/ms/index.js.map'], manifest, lock).join(), /a source map/)
})

test('pin-digest: a published file that is not the checked one is refused', () => {
  const bytes = Buffer.from('the file')
  assert.deepEqual(digestProblems(bytes, sha256(bytes)), [])
  assert.equal(digestProblems(Buffer.from('another file'), sha256(bytes)).length, 1)
})

test('pin-run: a file that does not answer its version or fails its own doctor is refused', () => {
  const ok = { status: 0, stdout: '1.0.0\n', output: '1.0.0\nnpm notice\n' }
  assert.deepEqual(runProblems('1.0.0', ok, { status: 0, output: '' }), [])
  assert.equal(runProblems('1.0.1', ok, { status: 0, output: '' }).length, 1)
  assert.equal(runProblems('1.0.0', { ...ok, status: 1 }, { status: 0, output: '' }).length, 1)
  assert.equal(runProblems('1.0.0', ok, { status: 1, output: 'FAIL terminal' }).length, 1)
})

test('pin-printed: every printed release file is one file, with its sum, how to check it and the warning', () => {
  const read = (name) => fs.readFileSync(new URL('../../' + name, import.meta.url), 'utf8')
  const guide = read('docs/guide.md')
  const urls = [guide, read('README.md')].map((text) => text.match(/https:\/\/github\.com\/AnEntrypoint\/sharesies\/releases\/download\/[^\s`")]+/g) ?? [])
  assert.ok(urls.every((found) => found.length))
  const all = [...new Set(urls.flat())]
  assert.equal(all.length, 1, all.join(' '))
  const [, version, file] = all[0].match(/download\/v([\d.]+)\/(sharesies-[\d.]+\.tgz)$/)
  assert.equal(file, 'sharesies-' + version + '.tgz')
  const sum = guide.match(/SHA-256 of that file: `([0-9a-f]{64})`/)[1]
  assert.ok(guide.includes('echo "' + sum + '  ' + file + '" | sha256sum -c && npx -y -p "$PWD/' + file + '" sharesies'))
  assert.match(guide, /`npx` does not check this sum/)
})

test('pin-clean: the install is tried in an empty cache whatever this machine\'s npm settings say', () => {
  const env = cleanEnvironment('/work', { PATH: '/bin', NPM_CONFIG_CACHE: '/shared', npm_config_prefix: '/p', HOME: '/home/me' })
  assert.deepEqual(Object.keys(env).filter((k) => /^npm_config_/i.test(k)), ['npm_config_cache'])
  assert.equal(env.npm_config_cache, path.join('/work', 'cache'))
  assert.equal(env.HOME, path.join('/work', 'home'))
})

test('pin-watched: a check that hangs after its verdict is stopped and keeps that verdict, and silence is not a pass', { timeout: 30000 }, async () => {
  const judge = (script, limits = {}) => new Promise((resolve) => {
    let said = ''
    watched({ argv: ['-e', script], limitMs: 4000, graceMs: 500, write: (text) => { said += text }, leave: (code) => resolve({ code, said }), ...limits })
  })
  const hung = 'setInterval(() => {}, 1000); process.stdout.write('
  assert.equal((await judge(hung + '"SHARE_OK x\\n")')).code, 0)
  assert.match((await judge(hung + '"SHARE_OK x\\n")')).said, /did not exit by itself/)
  assert.equal((await judge(hung + '"FAIL  at y\\n")')).code, 1)
  assert.equal((await judge(hung + '"ok    a step\\n")', { limitMs: 1500 })).code, 1)
  assert.equal((await judge('process.exit(0)')).code, 1)
  let tidied = 0
  await judge(hung + '"SHARE_OK x\\n")', { tidy: () => { tidied += 1 } })
  assert.equal(tidied, 1)
  assert.equal((await judge('process.stdout.write("SHARE_OK x\\n"); process.exitCode = 3')).code, 1)
})

test('pin-red-parts: the parts of the red checks hold every row once, and a name that selects nothing is refused', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => [id]).concat([['f', '', '', '', '', '', 'browser']])
  const parts = ['1/2', '2/2'].flatMap((part) => selected(rows, [part])).map((row) => row[0])
  assert.deepEqual(parts.sort(), ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(selected(rows, []).length, 5)
  assert.deepEqual(selected(rows, ['browser']).map((row) => row[0]), ['f'])
  assert.deepEqual(selected(rows, ['b', 'f']).map((row) => row[0]), ['b', 'f'])
  for (const wanted of [['3/2'], ['nothing'], ['a', 'nothing']]) assert.throws(() => selected(rows, wanted), /there is no part|no red check is named/)
})

test('pin-red-callers: after a pin the red checks of the library and of every file that calls it are chosen', () => {
  const files = { 'src/a.js': "import { policy } from 'wireweave'", 'src/b.js': "await import('wireweave/capabilities')", 'src/c.js': "import x from './a.js' // wireweave", 'src/d.js': "import y from '" + ['wireweave', 'other'].join('-') + "'" }
  const rows = Object.keys(files).concat('node_modules/wireweave/src/e.js').map((file) => [file, file])
  rows.push(['browser-one', 'src/a.js', '', '', '', '', 'browser'])
  assert.deepEqual(selected(rows, ['pin'], (file) => files[file]).map((row) => row[0]), ['src/a.js', 'src/b.js', 'node_modules/wireweave/src/e.js'])
  assert.throws(() => selected([rows[2]], ['pin'], (file) => files[file]), /no red check touches/)
})

test('pin-service-guide: the commands of the administrator service in the guide can be filled in for a store and for a bot, and nothing is left to guess', () => {
  const blocks = serviceBlocks(fs.readFileSync(new URL('../../docs/guide.md', import.meta.url), 'utf8'))
  assert.equal(blocks.length, 4)
  const values = { url: 'https://example.org/x.tgz', name: 'x.tgz', code: 'CODE' }
  for (const kind of ['store', 'bot']) {
    const all = blocks.map((block) => filled(block, { kind, ...values })).join('\n')
    assert.ok(all.includes(' ' + kind + ' --pair CODE') && all.includes(' ' + kind + ' system-service)'), kind)
    assert.ok(!all.includes('sharesies-' + (kind === 'bot' ? 'store' : 'bot')), kind)
  }
  assert.throws(() => filled(blocks[0], { kind: 'store' }), /still holds <address/)
  assert.throws(() => serviceBlocks('# nothing'), /no commands/)
})

test('pin-sandbox-verdict: an attempt counts only when it was tried, succeeds without a sandbox and fails with one', () => {
  const all = (value) => Object.fromEntries(Object.values(ATTEMPTS).map((key) => [key, value]))
  assert.ok(judge(all(true), { contained: false }).every((one) => one.ok))
  assert.ok(judge(all(false), { contained: true }).every((one) => one.ok))
  assert.ok(judge(all(true), { contained: true }).every((one) => !one.ok && one.line.includes('ESCAPE')))
  assert.ok(judge(all(false), { contained: false }).every((one) => !one.ok && one.line.includes('PROVES NOTHING')))
  assert.ok(judge({}, { contained: true }).every((one) => !one.ok && one.line.includes('NOT TRIED')))
  assert.equal(Object.keys(ATTEMPTS).length, new Set(Object.values(ATTEMPTS)).size)
  for (const name of Object.keys(SEQUENCES)) assert.ok(Object.values(ATTEMPTS).includes('printed:' + name), name)
  const filter = createTerminalFilter()
  assert.equal(Buffer.from(filter(Object.values(SEQUENCES).join(''))).toString(), '')
})
