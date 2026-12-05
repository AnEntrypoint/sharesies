import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { generateSecretKey, getPublicKey, nip19, nip44, verifyEvent } from 'nostr-tools'
import { fileTemplate, policy, removeTemplate } from 'wireweave'
import { createPairing, guestPassFor, challengeAnswerFor } from 'wireweave/capabilities'
import { createRelaySet } from '../zellous/relays.js'
import { person, startRelays } from '../zellous/fixtures.mjs'
import { sign } from '../zellous/events.js'
import { until } from '../zellous/live-fixtures.mjs'
import { encodeMessage, readMessage } from '../forward/messages.js'
import { createStorePolicy } from './policy.js'
import { openDisk } from './disk.js'
import { createStoreAudit } from './audit.js'
import { createStoreHost } from './serve.js'
import { sweep } from './removal.js'
import { storeAddress } from './grant.js'

export const contentFor = (text) => {
  const bytes = Buffer.from(text)
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
}

export async function storeWorld(t) {
  const net = await startRelays()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-store-'))
  const owner = person()
  const admin = person()
  const member = person()
  const other = person()
  const stranger = person()
  const server = owner.pubkey + ':srv'
  const app = createRelaySet(net.urls)
  const closing = []
  t.after(async () => {
    for (const close of closing.reverse()) await close()
    app.close()
    net.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const everything = () => net.relays.flatMap((relay) => relay.events)
  const state = () => policy.resolve({ events: everything(), server, now: Date.now(), verify: verifyEvent })
  const stamp = () => Math.floor(Date.now() / 1000)
  const publish = async (who, { kind = 30078, created_at = stamp(), tags, content }) => {
    const event = sign(who.secret, { kind, createdAt: created_at, tags, content })
    app.publish(event)
    await until(() => everything().some((e) => e.id === event.id), 'the relays to take an event')
    return event
  }
  const role = (who, roles, at = stamp() - 100) => publish(owner, { created_at: at, tags: [['d', 'zellous-member:' + server + ':' + who.pubkey], ['s', server]], content: { roles } })
  await role(admin, ['admin'])

  const grantTemplate = (store, over = {}, at = stamp()) => ({
    created_at: at,
    tags: [['d', storeAddress(server, store)], ['s', server], ['r', store], ['t', policy.STORE_TAG]],
    content: { v: 1, cap: 'store', name: 'Shelf', channels: ['general'], scopes: ['read', 'deposit'], total: 1000000, perFile: 100000, perPerson: 500000, deposit: { server: true }, since: at, exp: at + 3600, revoked: false, ...over }
  })

  async function record(who, content, { channel = 'general', id = randomBytes(16).toString('hex'), stores = [], urls = ['https://files.example/' + content.sha256] } = {}) {
    const template = await fileTemplate({ server, channel, id, name: 'notes.txt', size: content.size, sha256: content.sha256, urls, stores })
    const event = await publish(who, template)
    return { ...content, id, channel, event }
  }
  const unlist = async (who, file, author = who) => publish(who, await removeTemplate({ server, channel: file.channel, id: file.id, author: author.pubkey }))

  async function open({ grant = {}, settings = {}, limits, floor = 0, free, keepMs, key = generateSecretKey(), paired = admin, healthAt, backlog, diskDir = path.join(dir, 'files') } = {}) {
    const store = getPublicKey(key)
    if (grant !== null) await publish(admin, grantTemplate(store, grant))
    const relays = createRelaySet(net.urls)
    const said = []
    const dropped = []
    const faults = []
    const kept = { settings }
    let host = null
    const rules = createStorePolicy({ relays, key, server, admin: paired.pubkey, guests: () => host?.guests() ?? [], probeMs: 500, healthAt })
    await rules.start()
    const disk = openDisk(diskDir, { running: true, floor, ...(free ? { free } : {}) })
    const localLines = []
    const audit = createStoreAudit({ key, server, state: rules.state, publish: (event) => relays.publish(event), local: { record: (type, fields) => localLines.push(JSON.stringify([type, fields])) } })
    const hostKey = store
    host = createStoreHost({ policy: rules, disk, audit, hostKey, settings: () => kept.settings, limits, send: (peerKey, payload) => said.push({ peerKey, ...readMessage(payload) }), drop: (peerKey, reason) => dropped.push({ peerKey, reason }), backlog, relayAdd: (event) => relays.add(event), onFault: (request, code) => faults.push(request + ' ' + code) })
    closing.push(() => {
      host.close()
      rules.close()
      relays.close()
    })

    let peers = 0
    function guest(who, { session = store, host: namedHost = hostKey, answerPeer = null } = {}) {
      const peerKey = getPublicKey(generateSecretKey())
      const sessionKey = generateSecretKey()
      const delegation = { session, server, host: namedHost, exp: stamp() + 3600 }
      const pass = sign(who.secret, asSign(guestPassFor({ delegation, key: getPublicKey(sessionKey), now: Date.now() })))
      const challenge = host.challenge(peerKey)
      const answer = sign(sessionKey, asSign(challengeAnswerFor({ challenge: { ...challenge, session }, delegation, peerKey: answerPeer ?? peerKey, now: Date.now() })))
      const result = host.answer(peerKey, JSON.stringify({ delegation: pass, answer }))
      let n = peers++ * 1000
      const mine = (id) => said.filter((m) => m.peerKey === peerKey && m.header.id === id)
      const send = (header, bytes) => host.message(peerKey, encodeMessage(header, bytes))
      async function deposit(file, bytes = file.bytes, over = {}) {
        const id = ++n
        await send({ t: 'deposit', id, channel: file.channel, file: file.id, sha256: file.sha256, size: file.size, ...over })
        if (mine(id).some((m) => m.header.t === 'accept')) {
          for (let at = 0; at < bytes.length; at += 16384) await send({ t: 'body', id }, bytes.subarray(at, at + 16384))
          await send({ t: 'end', id })
        }
        return mine(id).at(-1)?.header
      }
      async function fetch(file, over = {}) {
        const id = ++n
        await send({ t: 'fetch', id, channel: file.channel, sha256: file.sha256, ...over })
        const got = mine(id)
        const last = got.at(-1)?.header
        return last?.t === 'end' ? { t: 'end', bytes: Buffer.concat(got.filter((m) => m.header.t === 'body').map((m) => m.bytes)) } : last
      }
      return { peerKey, result, send, deposit, fetch, mine, next: () => ++n, sessionKey }
    }

    const settle = async () => {
      await rules.probe()
      await host.evaluate()
    }
    const tidy = () => sweep({ policy: rules, disk, keepMs })
    return { key, store, rules, relays, disk, host, audit, guest, said, dropped, faults, kept, localLines, settle, tidy, dir: diskDir }
  }

  const seen = (opened, event) => until(async () => {
    await opened.rules.probe()
    return opened.rules.events().some((e) => e.id === event.id)
  }, 'the store to read an event')

  const audits = (store) => [...new Map(everything().filter((e) => e.kind === 4400 && e.pubkey === store).map((e) => [e.id, e])).values()]
    .map((e) => JSON.parse(nip44.decrypt(JSON.parse(e.content).to[owner.pubkey], nip44.getConversationKey(owner.secret, store))))

  const pairing = () => createPairing({ user: admin.pubkey, relays: net.urls, now: Date.now(), encodeBytes: nip19.encodeBytes })

  return { net, dir, owner, admin, member, other, stranger, server, publish, role, state, everything, grantTemplate, record, unlist, open, seen, audits, pairing, closing }
}

const asSign = ({ kind, created_at, tags, content }) => ({ kind, createdAt: created_at, tags, content })
