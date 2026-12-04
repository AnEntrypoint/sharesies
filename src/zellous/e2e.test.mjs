import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import createTestnet from 'hyperdht/testnet.js'
import { nip44 } from 'nostr-tools'
import { runServer } from '../server.js'
import { FRAME } from '../rtc-protocol.js'
import { AUDIT_KIND } from './events.js'
import { browser, until, pause, zellousGuest } from './live-fixtures.mjs'
import { auditRecords, createWorld, startRelays } from './fixtures.mjs'

const posix = { skip: process.platform === 'win32', timeout: 120000 }
test('zellous-terminal: pairing, signed grants, a forced viewer frame, input after consent, an admin kick and the signed log, with a real PTY', posix, async (t) => {
  const net = await startRelays()
  t.after(() => net.close())
  const testnet = await createTestnet(3)
  t.after(() => testnet.destroy())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-zellous-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = createWorld()
  const page = await browser(w, net.urls)
  t.after(() => page.relays.close())
  const asked = []
  const starting = runServer({ command: 'sh', input: true, dangerShell: true, pair: page.code, confirmPairing: async () => true, confirmInput: async ({ subject }) => asked.push(subject) > 0, zellousTiming: { evaluateMs: 200, probeMs: 1000 }, localTTY: false, bootstrap: testnet.bootstrap, iceServers: [], auditLog: path.join(dir, 'audit.log') })
  const sharer = await page.sharer()
  const host = await starting
  const open = []
  try {
    assert.equal(host.invites.length, 0)
    sharer.grant(w.guest, 'view')
    sharer.grant(w.other, 'input')
    await pause(500)

    const viewer = await zellousGuest(w, w.guest, net.urls)
    open.push(viewer)
    await until(() => viewer.seen.roles[0] === 'view', 'viewer admitted', 25000).catch((err) => {
      console.log('DEBUG', host.webHostKey === w.host, host.zellous?.health(), JSON.stringify(viewer.seen), fs.readFileSync(path.join(dir, 'audit.log'), 'utf8'))
      throw err
    })
    viewer.send(FRAME.STDIN, 'echo FORCED_$((3+3))\n')

    const typist = await zellousGuest(w, w.other, net.urls)
    open.push(typist)
    await until(() => typist.seen.roles.includes('input'), 'typist given input', 60000)
    assert.deepEqual(asked, [w.other.pubkey])
    typist.send(FRAME.STDIN, 'echo TYPED_$((4+4))\n')
    await until(() => viewer.seen.output.includes('TYPED_8'), 'shared output')
    assert.doesNotMatch(viewer.seen.output, /FORCED_6/)
    await until(() => viewer.seen.views.at(-1)?.watchers.length === 2, 'watcher list')

    sharer.kick(w.guest)
    await until(() => viewer.seen.notices.length, 'kick notice', 5000)
    await until(() => host.clients().length === 1, 'viewer gone', 5000)
    const before = viewer.seen.output.length
    typist.send(FRAME.STDIN, 'echo AFTER_$((5+5))\n')
    await until(() => typist.seen.output.includes('AFTER_10'), 'output after kick')
    assert.equal(viewer.seen.output.length, before)

    const key = nip44.getConversationKey(w.owner.secret, w.host)
    const signed = () => page.relays.events().filter((e) => e.kind === AUDIT_KIND).flatMap((e) => auditRecords(JSON.parse(nip44.decrypt(JSON.parse(e.content).to[w.owner.pubkey], key))))
    await until(async () => {
      await page.relays.probe([{ kinds: [AUDIT_KIND] }], 500)
      return signed().some((r) => r.type === 'revoke')
    }, 'signed audit events', 30000)
    const records = signed()
    for (const type of ['share-start', 'join', 'input-enabled', 'revoke', 'leave']) assert.ok(records.some((r) => r.type === type), type)
    assert.doesNotMatch(JSON.stringify(records), /TYPED_/)
    assert.doesNotMatch(JSON.stringify(net.relays[0].events), /TYPED_/)
  } finally {
    for (const guest of open) await guest.close()
    await host.stop()
  }
})
