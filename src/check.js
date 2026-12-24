import fs from 'node:fs'
import path from 'node:path'
import { connectSession } from './client.js'
import { FAIL, OK, WARN, checkDht, checkDirect, checkRelays, checkSandboxes, checkTurn, defaultRelays, readTurn } from './doctor.js'
import { stateDir } from './identity.js'
import { guestName, parseInvite, roomForHost } from './invite.js'
import { LIMITS } from './limits.js'
import { VERSION } from './version.js'
import { createRelaySet } from './pairing/relays.js'
import { KIND, MIN_RELAYS, allowedRelay, contentOf } from './pairing/events.js'

const TERMINAL_GUEST_MS = 30000
const BROWSER_GUEST_MS = LIMITS.rtcTurnWaitMs
const SCREEN_MS = 3000
const PRESENCE_MS = 300000
const LOOK_MS = 6000

const result = (level, title, detail) => ({ level, title, detail })
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function readInvite(text) {
  const trimmed = String(text ?? '').trim()
  const link = /^https?:\/\/[^#\s]*#(\S+)$/i.exec(trimmed)
  const body = link ? link[1].replace(/%2e/gi, '.') : trimmed
  const invite = parseInvite(body)
  return invite && { ...invite, text: body, link: !!link }
}

const parsed = (line) => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

export function shareInLog(file, hostKey) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    return { unread: err.code ?? 'unreadable' }
  }
  const lines = text.split('\n')
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const record = lines[at].includes(hostKey) ? parsed(lines[at]) : null
    if (record?.event !== 'session-start' || (record.host !== hostKey && record.webHost !== hostKey)) continue
    const end = lines.slice(at + 1).map((line) => (line.includes('"session-end"') ? parsed(line) : null)).find((one) => one?.host === record.host)
    return { record, web: record.webHost === hostKey, stopped: end?.at ?? null }
  }
  return {}
}

const span = (ms) => {
  const minutes = Math.max(1, Math.round(ms / 60000))
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min'
}

export function aboutShare({ record, unread, stopped }, file, { now = Date.now(), sandboxes = checkSandboxes } = {}) {
  if (!record) {
    return [result(WARN, 'your share', (unread ? 'the log ' + file + ' could not be read (' + unread + ')' : 'the log ' + file + ' holds no share with this invite') + ', so its sandbox and end time are unknown. Run check on the computer that shares, as the same user, with the --audit-log or SHARESIES_HOME the share had')]
  }
  const invites = record.invites ?? []
  const typing = invites.filter((invite) => invite.role === 'input').map((invite) => invite.name)
  const left = Date.parse(record.expiresAt) - now
  const found = [result(OK, 'your share', record.app + ', started ' + record.at + ' by sharesies ' + record.version + (record.version === VERSION ? '' : ' (this check is ' + VERSION + ')'))]
  if (stopped) found.push(result(FAIL, 'end', 'the log says this share stopped at ' + stopped + ': start again and send the new invite'))
  else {
    found.push(left > 0
      ? result(OK, 'end', 'sharing stops by itself at ' + record.expiresAt + ', in ' + span(left))
      : result(FAIL, 'end', 'sharing ran out at ' + record.expiresAt + ': start again and send the new invite'))
  }
  found.push(result(OK, 'invites', invites.length ? invites.map((invite) => invite.name + (invite.role === 'input' ? ' (CAN TYPE)' : ' (watch only)')).join(', ') : 'none: access is given in Zellous'))
  if (record.sandbox) {
    const tried = sandboxes().find((entry) => entry.title === 'sandbox ' + record.sandbox)
    found.push(result(tried?.level ?? WARN, 'sandbox', 'the share was started inside ' + record.sandbox + '. Tried again just now: ' + (tried?.detail ?? 'this sharesies does not test that tool')))
  } else if (typing.length) {
    found.push(result(WARN, 'sandbox', 'NONE. Whoever holds ' + typing.join(' or ') + ' acts as you on this computer. If you did not mean that, press Ctrl+] then p in the sharing terminal, and start again with --sandbox or without input'))
  } else {
    found.push(result(OK, 'sandbox', 'none, and no invite lets anyone type'))
  }
  found.push(result(OK, 'confirmation', typing.length ? 'you are NOT asked before someone types: a CAN TYPE invite works the moment its holder connects' : 'nothing to confirm: no invite lets anyone type'))
  return found
}

export async function announcedOn(urls, hostKey, { now = Date.now, timeoutMs = LOOK_MS } = {}) {
  const seen = await Promise.all(urls.filter(allowedRelay).map(async (url) => {
    const set = createRelaySet([url])
    try {
      await set.probe([{ kinds: [KIND], authors: [hostKey], limit: 20 }], timeoutMs)
      return set.events().some((event) => event.pubkey === hostKey && now() - (contentOf(event)?.ts ?? 0) < PRESENCE_MS && contentOf(event)?.action !== 'leave')
    } catch {
      return false
    } finally {
      set.close()
    }
  }))
  return seen.filter(Boolean).length
}

async function checkAnnounced(urls, hostKey, options) {
  const on = await announcedOn(urls, hostKey, options)
  const needed = Math.min(MIN_RELAYS, urls.length)
  const said = 'your share announced itself in the last 5 minutes on ' + on + ' of ' + urls.length + ' relays'
  if (on >= needed) return result(OK, 'the link', said + ', so a browser can find it')
  if (on) return result(WARN, 'the link', said + ', fewer than ' + needed + ': a guest whose network blocks those will not find it. See that this computer reaches wss addresses')
  return result(FAIL, 'the link', said + ': a guest will wait at "Finding host…". See that the share still runs and this computer is online, and send the link it printed this time')
}

function outcome() {
  const seen = { role: null, notice: null, error: null, bytes: 0, ms: 0 }
  let done
  const settled = new Promise((resolve) => { done = resolve })
  return { seen, settled, done }
}

async function settle({ seen, settled }, began, timeoutMs) {
  let timer
  await Promise.race([settled, new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs) })])
  clearTimeout(timer)
  seen.ms = Date.now() - began
  for (const until = Date.now() + SCREEN_MS; seen.role && !seen.bytes && !seen.notice && Date.now() < until;) await wait(50)
  return seen
}

export async function joinTerminal(invite, { bootstrap, timeoutMs = TERMINAL_GUEST_MS } = {}) {
  const DHT = (await import('hyperdht')).default
  const node = new DHT(bootstrap ? { bootstrap } : {})
  const state = outcome()
  const began = Date.now()
  let session = null
  try {
    session = await connectSession(node, invite.text, {
      size: { width: 0, height: 0 },
      connectTimeoutMs: timeoutMs,
      onStdout: (data) => { state.seen.bytes += data.length },
      onStderr: () => {},
      onExit: () => state.done(),
      onRole: (role) => { state.seen.role = role; state.done() },
      onNotice: (reason) => { state.seen.notice = reason; state.done() }
    })
    return await settle(state, began, timeoutMs)
  } catch (err) {
    state.seen.error = err.message
    return state.seen
  } finally {
    session?.close()
    await Promise.race([node.destroy(), wait(2000)]).catch(() => {})
  }
}

export async function joinBrowser(invite, { relays, iceServers, timeoutMs = BROWSER_GUEST_MS } = {}) {
  const [{ createRtcTransport }, { createHostLink }, { connectToHostOnly }] = await Promise.all([import('./rtc-node.js'), import('../web/src/host-link.js'), import('./rtc-peers.js')])
  const { session, relayPool, auth } = await createRtcTransport({ relays, ...(iceServers ? { iceServers } : {}) })
  connectToHostOnly(session, invite.hostKey)
  const state = outcome()
  const began = Date.now()
  createHostLink({
    session,
    invite,
    guestKey: auth.pubkey,
    onOutput: (data) => { state.seen.bytes += data.length },
    onRole: (role) => { state.seen.role = role; state.done() },
    onResize: () => {},
    onExit: () => state.done(),
    onNotice: (reason) => { state.seen.notice = reason; state.done() }
  })
  try {
    await session.connect(await roomForHost(invite.hostKey), { displayName: await guestName(invite.seed, invite.hostKey, auth.pubkey) })
    const seen = await settle(state, began, timeoutMs)
    return { ...seen, links: session.linkOutcomes?.() ?? null }
  } catch (err) {
    state.seen.error = err.message
    return state.seen
  } finally {
    await session.disconnect().catch(() => {})
    relayPool.disconnect()
  }
}

export function asGuest(seen) {
  if (seen.notice) return [result(FAIL, 'a guest', 'was turned away: ' + seen.notice)]
  if (seen.error) return [result(FAIL, 'a guest', 'could not get in: ' + seen.error)]
  if (!seen.role) return [result(FAIL, 'a guest', 'got no answer from your share: see that it still runs and this computer is online, and send the invite it printed this time')]
  const may = seen.role === 'input'
    ? 'and CAN TYPE: what they type happens on your computer (this check typed nothing)'
    : 'and can only watch'
  return [
    result(OK, 'a guest', 'got in from this computer in ' + (seen.ms / 1000).toFixed(1) + ' s, sees your whole terminal, including what was already on it, ' + may),
    seen.bytes
      ? result(OK, 'their screen', 'your screen reached this check (what is on it is not printed)')
      : result(WARN, 'their screen', 'nothing of your screen arrived in ' + SCREEN_MS / 1000 + ' s: if your program shows something, run check again')
  ]
}

export function fromLinks(links) {
  if (!links?.pairs?.tried) return []
  const { pairs, attempts, noPath = {} } = links
  const kinds = Object.entries(attempts.direct ?? {}).map(([kind, count]) => kind + ' ' + count).join(', ')
  if (pairs.direct) return [result(OK, 'connections', 'this computer connected to your share (' + kinds + ')')]
  if (pairs.none) {
    const shapes = Object.entries(noPath).map(([shape, count]) => (count > 1 ? shape + ' x' + count : shape)).join('; ')
    return [result(WARN, 'connections', 'this computer cannot connect to your share directly (' + shapes + '). A browser guest on such a network is passed on by another guest in the room, sealed, when one can reach both; with nobody to pass it on, a TURN server of either end is used last, after about 45 s of direct attempts, and without one its page says the two computers cannot reach each other')]
  }
  return [result(WARN, 'connections', 'this computer tried ' + attempts.started + ' connection(s) to your share and none finished' + (attempts.abandoned ? ' (' + attempts.abandoned + ' given up early)' : ''))]
}

export function fromOutside(direct, web) {
  const limit = 'this check ran on this computer, so it cannot show that someone elsewhere gets in'
  if (direct.level === OK) return result(OK, 'from outside', limit + '. Nothing on your side stands in the way; a strict company or mobile network on theirs still can')
  return result(WARN, 'from outside', limit + ', and your network is likely to stop some. ' + (web
    ? 'A browser guest then goes through another guest, or, only as a late fallback, a TURN server of yours: see Your own TURN server in the guide'
    : 'A guest with the --connect line has no middle server to fall back on: share from another network, or share with --web and a TURN server of yours'))
}

export async function runCheck(text, { auditLog, bootstrap, relays, turn, turnConfig, iceServers, timeoutMs, print = (line) => console.log(line), sandboxes, direct = checkDirect, turnCheck = checkTurn } = {}) {
  const invite = readInvite(text)
  const results = []
  const hide = (line) => (invite ? line.split(invite.seed).join('(hidden)') : line)
  const show = (...found) => {
    for (const entry of found) {
      const safe = { ...entry, detail: hide(entry.detail) }
      results.push(safe)
      print(safe.level.padEnd(5) + safe.title + ': ' + safe.detail)
    }
  }
  const finish = () => {
    const failed = results.filter((entry) => entry.level === FAIL).length
    const warned = results.filter((entry) => entry.level === WARN).length
    print(failed ? failed + ' check(s) failed: do what the FAIL lines say' : warned ? 'a guest gets in from this computer; read the ' + warned + ' warning(s)' : 'a guest gets in from this computer')
    return { results, failed, warned }
  }
  if (!invite) {
    show(result(FAIL, 'invite', 'this is not a sharesies invite or link. Copy the whole line sharesies printed, and put it in quotes'))
    return finish()
  }
  const file = auditLog || path.join(stateDir(), 'audit.log')
  const found = shareInLog(file, invite.hostKey)
  const web = invite.link || !!found.web
  show(result(OK, 'invite', web ? 'a browser link' : 'an invite for the --connect line'))
  show(...aboutShare(found, file, { sandboxes }))
  if (web) {
    const urls = relays?.length ? relays : defaultRelays()
    show(...(await checkRelays(urls)).results.filter((entry) => entry.title === 'relays' || entry.level !== OK))
    show(await checkAnnounced(urls, invite.hostKey))
  }
  print('this check now joins your share as a guest for a moment: it shows in your list of guests and your audit log')
  const joined = web ? await joinBrowser(invite, { relays: relays?.length ? relays : undefined, iceServers, timeoutMs }) : await joinTerminal(invite, { bootstrap, timeoutMs })
  show(...asGuest(joined), ...fromLinks(joined.links))
  const network = await direct()
  show({ ...network, title: 'your network' })
  if (web) {
    const setting = readTurn({ turn, turnConfig })
    show(...setting.results, ...(await turnCheck({ own: setting.own })).filter((entry) => entry.level !== OK || entry.title === 'TURN'))
  } else {
    show(await checkDht({ bootstrap }))
  }
  show(fromOutside(network, web))
  return finish()
}
