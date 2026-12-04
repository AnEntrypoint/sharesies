import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { MARK, describe, sweep } from './strays.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

const CHECKS = [
  ['short-frame', 'src/rtc-protocol.js', 'if (FIXED_LENGTH[type] !== undefined && bytes.length !== FIXED_LENGTH[type]) return null', '', 'src/frames.test.mjs', 'short-frame: truncated'],
  ['rtc-auth', 'src/rtc-server.js', '    awaitProof(peerPubkey)\n  })', "    admit(peerPubkey, { name: 'any', role: 'input' })\n  })", 'src/rtc-server.test.mjs', 'rtc-auth: a peer that only knows'],
  ['rtc-auth', 'src/rtc-server.js', "return invite ? admit(peerPubkey, invite) : reject(peerPubkey, 'invite not accepted')", "return admit(peerPubkey, invite || { name: 'any', role: 'input' })", 'src/rtc-server.test.mjs', 'rtc-auth: a wrong'],
  ['viewer-input', 'src/session.js', "(member.role !== ROLES.input && 'read-only') ||", '', 'src/roles.test.mjs', 'viewer-input'],
  ['viewer-resize', 'src/session.js', 'if (member.role !== ROLES.input || this._expired()) {', 'if (this._expired()) {', 'src/roles.test.mjs', 'viewer-resize'],
  ['resize-clamp', 'src/limits.js', 'return { width: within(width, limits.minCols, limits.maxCols), height: within(height, limits.minRows, limits.maxRows) }', 'return { width, height }', 'src/roles.test.mjs', 'resize-clamp'],
  ['input-size', 'src/session.js', "(data.length > this.limits.maxInputBytes && 'input too large') ||", '', 'src/roles.test.mjs', 'input-size'],
  ['input-rate', 'src/session.js', "(!member.messageBucket.take(1) && 'input rate') ||", '', 'src/roles.test.mjs', 'input-rate'],
  ['client-cap', 'src/session.js', "(this.clients.size >= this.limits.maxClients && 'session full') ||", '', 'src/roles.test.mjs', 'client-cap'],
  ['kick', 'src/session.js', 'this._send(client, SLOT.notice, reason)\n    this.removeClient(client)', 'this._send(client, SLOT.notice, reason)', 'src/roles.test.mjs', 'kick: a kicked client'],
  ['revoke', 'src/access.js', 'return live().find(', 'return [...invites.values()].find(', 'src/rtc-server.test.mjs', 'rtc-auth: a revoked'],
  ['expiry', 'src/session.js', "(this._expired() && 'expired') ||\n      (member.role", '(member.role', 'src/roles.test.mjs', 'expiry: input is refused'],
  ['host-key', 'web/src/host-link.js', 'e.detail.peerPubkey === invite.hostKey', 'Boolean(e.detail.peerPubkey)', 'web/src/host-link.test.mjs', 'host-key'],
  ['host-key', 'src/server.js', 'const keyPair = DHT.keyPair(identity.dhtSeed)', 'const { keyPair } = await deriveKeyPair(access.invites()[0].seed)', 'src/e2e.test.mjs', 'host-key: HyperDHT'],
  ['env-scrub', 'src/sandbox.js', 'if (value !== undefined && (allowed.has(fold(name)) || name.startsWith(PASSED_PREFIX))) env[name] = value', 'env[name] = value', 'src/sandbox.test.mjs', 'env-scrub'],
  ['host-keyboard', 'src/server.js', 'takeKeyboard(process.stdin, (d) => hostConsole.feed(d))', 'takeKeyboard(process.stdin, () => {})', 'src/cli-e2e.test.mjs', 'the CLI host in a real terminal'],
  ['end-notice', 'web/src/host-link.js', 'if (fromHost(e) && !state.ended) onTrouble?.()', 'if (fromHost(e)) onTrouble?.()', 'web/src/host-link.test.mjs', 'end-notice'],
  ['killed-host', 'src/session.js', 'this._guard?.watch(this.pty.pid, this.reap)', '', 'src/supervisor.test.mjs', 'killed-host'],
  ['rtc-slots', 'src/rtc-server.js', 'restrictPeers(session, wired.allows, wired.connecting)', 'restrictPeers(session, wired.allows)', 'src/e2e.test.mjs', 'rtc-slots: squatters'],
  ['rtc-slots', 'src/rtc-peers.js', 'if (!held && session.peers?.has(peerKey)) onConnecting?.(peerKey)', '', 'src/rtc-server.test.mjs', 'rtc-slots: a peer that never'],
  ['escape-filter', 'node_modules/wireweave/src/terminal-filter.js', 'if (char === \'[\') begin(\'control\')\n    else if (STRING_OPENERS.has(char)) begin(\'string\')', 'if (char === \'[\') begin(\'control\')', 'src/e2e.test.mjs', 'escape-filter-cli'],
  ['escape-filter', 'src/client.js', '{ encoding: buffer, onmessage: filtered(onStdout) },', '{ encoding: buffer, onmessage: onStdout },', 'src/e2e.test.mjs', 'escape-filter-cli'],
  ['escape-filter', 'web/src/host-link.js', 'onOutput(filters[frame.type](frame.payload))', 'onOutput(frame.payload)', 'web/src/host-link.test.mjs', 'escape-filter-web'],
  ['guest-timeout', 'src/client.js', "onLost(admitted ? 'the connection to the host was lost' : 'the host never answered (timed out or closed before letting you in)')", '', 'src/client-lost.test.mjs', 'guest-timeout: a guest whose connection drops'],
  ['guest-timeout', 'src/client.js', `  silence = setTimeout(() => {
    finish()
    socket.destroy()
  }, connectTimeoutMs)`, '', 'src/client-lost.test.mjs', 'guest-timeout: a guest the host never'],
  ['late-screen', 'src/session.js', '    this._showCurrentScreen(client)\n', '', 'src/session.test.mjs', 'late-screen: a client'],
  ['late-screen', 'src/session.js', '    this._showCurrentScreen(client)\n', '', 'src/e2e.test.mjs', 'late-screen-e2e'],
  ['jail', 'src/sandbox.js', 'cwd: cwd ? path.resolve(cwd) : home,', 'cwd: os.homedir(),', 'src/sandbox.test.mjs', 'jail:'],
  ['shell-confirm', 'src/server.js', 'if (shell && !opts.sandbox && !opts.dangerShell) {', 'if (false) {', 'src/host-console.test.mjs', 'shell-confirm'],
  ['sandbox-missing', 'src/contain.js', "throw new Error('no usable sandbox, nothing was shared (' + reasons.join('; ') + ')')", 'return null', 'src/contain.test.mjs', 'sandbox: nothing usable'],
  ['sandbox-probe', 'src/contain.js', 'if (run.status === 0) return', 'return', 'src/contain.test.mjs', 'sandbox: one that cannot start'],
  ['audit', 'src/audit.js', 'if (!rejections.take()) {', 'if (false) {', 'src/audit.test.mjs', 'audit:'],
  ['audit-content', 'src/session.js', 'if (this.audit.includeContent) this.audit.record', 'this.audit.record', 'src/roles.test.mjs', 'audit: joins'],
  ['unknown-flag', 'sharesies.mjs', "      throw new Error(`unknown flag ", "      String(`unknown flag ", 'src/host-console.test.mjs', 'unknown-flag'],
  ['cap-health', 'src/zellous/host.js', 'if (scope === cap.strong && state !== \'full\') {', 'if (false) {', 'src/zellous/host.test.mjs', 'cap-health'],
  ['cap-withhold', 'src/zellous/host.js', 'if (answered >= quorum(relays.size)) lastGoodRead = now()', 'if (answered >= 1) lastGoodRead = now()', 'src/zellous/host.test.mjs', 'cap-withhold'],
  ['cap-grant-deadline', 'src/zellous/host.js', 'const expired = g.until <= Math.floor(now() / 1000)', 'const expired = false', 'src/zellous/host.test.mjs', 'cap-grant-deadline'],
  ['term-consent', 'src/zellous/host.js', '} else if (scope === cap.strong && !askFor(g.guest.subject, access.grant)) {', '} else if (false) {', 'src/zellous/host.test.mjs', 'term-consent:'],
  ['term-consent-bind', 'src/zellous/host.js', 'if (known === true) return true', 'if ([...consent.values()].includes(true)) return true', 'src/zellous/host.test.mjs', 'term-consent-bind'],
  ['term-nag', 'src/zellous/host.js', 'if (recent.length >= MAX_PROMPTS_PER_SUBJECT) return false', '', 'src/zellous/host.test.mjs', 'term-nag'],
  ['term-revoke', 'src/zellous/host.js', 'pendingEvaluate = null\n      evaluate()', 'pendingEvaluate = null', 'src/zellous/host.test.mjs', 'term-revoke'],
  ['term-kick', 'src/zellous/host.js', 'blocked.add(g.guest.subject)', '', 'src/zellous/host.test.mjs', 'term-kick'],
  ['cap-audit', 'src/zellous/audit.js', 'to[reader] = nip44.encrypt(plain, nip44.getConversationKey(sessionKey, reader))', 'to[reader] = plain', 'src/zellous/host.test.mjs', 'cap-audit:'],
  ['cap-audit-fields', 'src/zellous/audit.js', 'for (const name of FIELDS[type]) if (fields[name] !== undefined) body[name] = fields[name]', 'Object.assign(body, fields)', 'src/zellous/host.test.mjs', 'cap-audit-fields'],
  ['cap-audit-rate', 'src/zellous/audit.js', 'if (type === \'denied\' && !allowed(fields.subject)) return null', '', 'src/zellous/host.test.mjs', 'cap-audit-rate'],
  ['term-pair-reverse', 'src/zellous/pair.js', 'if ((await confirm(who)) !== true) throw new Error(\'pairing refused at this machine\')', '', 'src/zellous/pairing.test.mjs', 'term-pair-reverse'],
  ['pair-delegation', 'src/zellous/pairing.js', 'if (event?.kind !== KIND || event.pubkey !== owner) return { reason: \'not signed by the key in the pairing code\' }', '', 'src/zellous/pairing.test.mjs', 'pair-delegation'],
  ['host-ask', 'src/host-console.js', 'if (question && (key === \'y\' || key === \'n\')) return settle(key === \'y\')', '', 'src/host-console.test.mjs', 'host-ask'],
  ['fwd-target', 'src/forward/share.js', 'if (!validPath(header.path)) return fail(id, \'this path is not allowed\', entry)', '', 'src/forward/share.test.mjs', 'fwd-target'],
  ['fwd-redirect', 'src/forward/share.js', 'const rewritten = rewriteLocation(location, port)', 'const rewritten = location', 'src/forward/share.test.mjs', 'fwd-redirect'],
  ['fwd-loopback', 'src/forward/share.js', 'checkAddress(address)\n', '', 'src/forward/share.test.mjs', 'fwd-loopback'],
  ['fwd-framing', 'src/forward/rules.js', '|| !VALUE.test(pair[1]) ', '', 'src/forward/share.test.mjs', 'fwd-framing'],
  ['fwd-fresh', 'src/forward/share.js', 'const FRESH = Object.freeze({ agent: false, connection: \'close\' })', 'const FRESH = Object.freeze({ agent: new http.Agent({ keepAlive: true, maxSockets: 1 }), connection: \'keep-alive\' })', 'src/forward/share.test.mjs', 'fwd-fresh'],
  ['fwd-method', 'src/forward/share.js', 'if (!methodAllowed(header.method, scope)) return fail(id, \'this method is not allowed for you\', entry)', '', 'src/forward/share.test.mjs', 'fwd-method'],
  ['fwd-scope', 'src/forward/rules.js', '(scope === \'full\' && WRITE_METHODS.includes(method))', 'WRITE_METHODS.includes(method)', 'src/forward/share.test.mjs', 'fwd-scope'],
  ['fwd-sensitive', 'src/forward/rules.js', 'if (service && !sensitive) throw', 'if (false) throw', 'src/forward/share.test.mjs', 'fwd-sensitive'],
  ['fwd-headers', 'src/forward/rules.js', 'if (!REQUEST_HEADERS.has(name) && !extra.includes(name)) continue', '', 'src/forward/share.test.mjs', 'fwd-headers'],
  ['fwd-cookies', 'src/forward/share.js', 'const jar = createCookieJar({ now })', 'const jar = (share.jar ??= createCookieJar({ now }))', 'src/forward/share.test.mjs', 'fwd-cookies'],
  ['fwd-upgrade', 'src/forward/share.js', 'if (!websockets) return refuse(\'web sockets are not shared\')', '', 'src/forward/share.test.mjs', 'fwd-upgrade'],
  ['fwd-size', 'src/forward/share.js', 'if (r.sent > limits.responseBytes) return abort(id, \'the response is too large\')', '', 'src/forward/share.test.mjs', 'fwd-size'],
  ['fwd-bytes', 'src/forward/share.js', 'if (!spend(part.length, \'bytesOut\')) return abort(id, \'the share has used its byte allowance\')', 'spend(part.length, \'bytesOut\')', 'src/forward/share.test.mjs', 'fwd-bytes'],
  ['fwd-throughput', 'src/forward/share.js', 'if (!flow.take(part.length) || !share.bytes.take(part.length)) {', 'if (false) {', 'src/forward/share.test.mjs', 'fwd-throughput'],
  ['fwd-backpressure', 'src/forward/share.js', 'if (buffered() > limits.bufferedBytes) {', 'if (false) {', 'src/forward/share.test.mjs', 'fwd-backpressure'],
  ['fwd-kill', 'src/forward/share.js', '      r.upstream?.destroy()\n', '', 'src/forward/share.test.mjs', 'fwd-kill'],
  ['fwd-downgrade', 'src/forward/share.js', 'for (const [id, r] of requests) if (!methodAllowed(r.method, scope)) abort(id, \'your access changed\')', '', 'src/forward/share.test.mjs', 'fwd-downgrade'],
  ['fwd-revoke', 'src/zellous/host.js', 'pendingEvaluate = null\n      evaluate()', 'pendingEvaluate = null', 'src/forward/grants.test.mjs', 'fwd-revoke'],
  ['fwd-nosniff', 'src/forward/rules.js', 'out.push([\'x-content-type-options\', \'nosniff\'])', '', 'src/forward/share.test.mjs', 'fwd-nosniff'],
  ['fwd-policy', 'src/forward/rules.js', 'out.push([\'content-security-policy\', contentPolicy(frameAncestor)])', '', 'src/forward/share.test.mjs', 'fwd-policy'],
  ['fwd-confirm', 'src/zellous/prompts.js', '; it gives them what the app gives someone on this computer', '', 'src/forward/share.test.mjs', 'fwd-confirm'],
  ['fwd-audit', 'src/forward/share.js', 'log({ method: r.method, path: r.path.split(\'?\')[0], status: outcome ?? r.status', 'log({ method: r.method, path: r.path, status: outcome ?? r.status', 'src/forward/share.test.mjs', 'fwd-audit'],
  ['fwd-strict', 'src/forward/share.js', 'if (id <= lastId) return broken(\'reused request id\')', '', 'src/forward/share.test.mjs', 'fwd-strict'],
  ['fwd-csp', 'src/forward/rules.js', 'out.push([\'content-security-policy\', contentPolicy(frameAncestor)])', '', 'web/forward-browser.mjs', 'fwd-browser', 'browser'],
  ['fwd-sniffed', 'src/forward/rules.js', 'out.push([\'x-content-type-options\', \'nosniff\'])', '', 'web/forward-browser.mjs', 'fwd-browser', 'browser'],
  ['fwd-isolation', 'web/forward-browser.mjs', 'const SEPARATE_ORIGIN = true', 'const SEPARATE_ORIGIN = false', 'web/forward-browser.mjs', 'fwd-browser', 'browser'],
  ['fwd-redirect-path', 'src/forward/rules.js', 'if (url.pathname.startsWith(\'//\')) return null', '', 'src/forward/share.test.mjs', 'fwd-redirect'],
  ['fwd-deadline', 'src/zellous/host.js', 'g.deadline = setTimeout(evaluate, Math.max(0, verdict.until * 1000 - now()) + 50)', 'g.deadline = null', 'src/forward/grants.test.mjs', 'fwd-deadline'],
  ['fwd-concurrency', 'src/forward/share.js', 'if (requests.size >= limits.guestRequests) return fail(id, \'too many requests at once\', entry)', '', 'src/forward/share.test.mjs', 'fwd-concurrency'],
  ['fwd-stall', 'src/forward/share.js', 'r.stall = setTimeout(() => abort(id, \'the request body did not arrive in time\'), limits.responseTimeoutMs)', '', 'src/forward/share.test.mjs', 'fwd-stall'],
  ['fwd-timeout', 'src/forward/share.js', 'if (r.status === null) r.timer = setTimeout(() => abort(id, \'the app did not answer in time\'), limits.responseTimeoutMs)', '', 'src/forward/share.test.mjs', 'fwd-timeout'],
  ['fwd-share-concurrency', 'src/forward/share.js', 'if (share.active >= limits.shareRequests) return fail(id, \'the share is busy\', entry)', '', 'src/forward/share.test.mjs', 'fwd-share-concurrency'],
  ['fwd-share-rate', 'src/forward/share.js', 'if (!share.requests.take(1)) return fail(id, \'too many requests to this share\', entry)', '', 'src/forward/share.test.mjs', 'fwd-share-rate'],
  ['fwd-window', 'src/forward/share.js', 'if (r.held + bytes.length > window) return broken(\'body sent past the window\')', '', 'src/forward/share.test.mjs', 'fwd-window'],
  ['fwd-window-share', 'src/forward/share.js', 'const window = Math.min(limits.bodyWindowBytes, Math.floor(limits.shareBodyBytes / limits.shareRequests))', 'const window = limits.bodyWindowBytes', 'src/forward/share.test.mjs', 'fwd-window'],
  ['fwd-slow-body', 'src/forward/share.js', 'r.deadline = setTimeout(() => abort(id, \'the request body took too long\'), limits.bodyTimeoutMs)', '', 'src/forward/share.test.mjs', 'fwd-slow-body'],
  ['fwd-upload-rate', 'src/forward/share.js', 'if (!flow.take(bytes.length) || !share.bytes.take(bytes.length)) return abort(id, \'too much traffic\')', '', 'src/forward/share.test.mjs', 'fwd-upload-rate'],
  ['fwd-response-headers', 'src/forward/rules.js', 'for (const name of RESPONSE_HEADERS) {', 'for (const name of Object.keys(headers)) {', 'src/forward/share.test.mjs', 'fwd-response-headers'],
  ['fwd-extra-header', 'src/forward/rules.js', 'if (!TOKEN.test(lower) || FRAMING.has(lower) || lower.startsWith(\'proxy-\') || lower.startsWith(\'sec-\')) throw', 'if (false) throw', 'src/forward/share.test.mjs', 'fwd-extra-header'],
  ['fwd-sockets', 'src/forward/share.js', 'if (sockets.size >= limits.guestSockets || share.sockets >= limits.shareSockets) return refuse(\'too many web sockets\')', 'if (share.sockets >= limits.shareSockets) return refuse(\'too many web sockets\')', 'src/forward/share.test.mjs', 'fwd-sockets'],
  ['fwd-share-sockets', 'src/forward/share.js', 'if (sockets.size >= limits.guestSockets || share.sockets >= limits.shareSockets) return refuse(\'too many web sockets\')', 'if (sockets.size >= limits.guestSockets) return refuse(\'too many web sockets\')', 'src/forward/share.test.mjs', 'fwd-share-sockets'],
  ['fwd-socket-size', 'src/forward/share.js', 'if (s.size > limits.socketMessageBytes) return closeSocket(id, 1009, \'the message is too large\')', '', 'src/forward/share.test.mjs', 'fwd-socket-size'],
  ['fwd-socket-idle', 'src/forward/share.js', 's.idle = setTimeout(() => closeSocket(id, 1001, \'idle\'), limits.socketIdleMs)', '', 'src/forward/share.test.mjs', 'fwd-socket-idle'],
  ['fwd-socket-backlog', 'src/forward/share.js', 'if (s.socket.bufferedAmount > limits.socketBacklogBytes) return closeSocket(id, 1008, \'the app is not keeping up\')', '', 'src/forward/share.test.mjs', 'fwd-socket-backlog'],
  ['fwd-signed-audit', 'src/forward/serve.js', 'rtc?.host?.record(\'requests\', { entries, omitted })', '', 'src/forward/e2e.test.mjs', 'fwd-webrtc'],
  ['fwd-pair-only', 'src/forward/serve.js', 'if (!opts.pair) throw new Error(\'forwarding is shared only through Zellous: add --pair <code>\')', '', 'src/forward/serve.test.mjs', 'fwd-pair-only'],
  ['fwd-lifetime', 'src/forward/serve.js', 'if (expiresMs > MAX_EXPIRY_MS) throw new Error(\'a forwarding share lasts at most 24 hours\')', '', 'src/forward/serve.test.mjs', 'fwd-lifetime'],
  ['cap-overflow', 'src/zellous/relays.js', 'return overflowed ? 0 : results.filter(Boolean).length', 'return results.filter(Boolean).length', 'src/zellous/relays.test.mjs', 'cap-overflow'],
  ['term-sandbox-report', 'src/contain.js', 'witnessed: WITNESSED_SANDBOXES.includes(kind)', 'witnessed: !!kind', 'src/zellous/announce.test.mjs', 'term-sandbox-report'],
  ['term-sandbox-announce', 'src/zellous/host.js', ', ...(sandbox ? { sandbox } : {}) }', '  }', 'src/zellous/announce.test.mjs', 'term-sandbox-announce'],
  ['cap-challenge', 'src/zellous/handshake.js', 'if (!HEX64.test(peerKey) || answer.content !== peerKey) return { reason: \'answer from another connection\' }', '', 'src/zellous/handshake.test.mjs', 'cap-challenge'],
  ['cap-guestkey', 'src/zellous/handshake.js', 'if (event.created_at > seconds + SKEW_S || c.exp > event.created_at + MAX_GUEST_S + 60) return null', '', 'src/zellous/handshake.test.mjs', 'cap-guestkey'],
  ['fwd-grant', 'node_modules/wireweave/src/capabilities/decide.js', 'const mine = grants.filter((g) => covers(g.grantee, subject, state) && mayGrant(g, delegation, state))', 'const mine = grants', 'src/forward/grants.test.mjs', 'fwd-grant'],
  ['fwd-expiry', 'node_modules/wireweave/src/capabilities/decide.js', 'if (!Number.isInteger(c.exp) || c.exp <= seconds) return null', '', 'src/forward/grants.test.mjs', 'fwd-expiry'],
  ['fwd-takedown', 'node_modules/wireweave/src/capabilities/decide.js', 'if (block.admin || block.author === delegation.owner) return true', 'if (block.author === delegation.owner) return true', 'src/forward/grants.test.mjs', 'fwd-takedown'],
  ['cap-pager-reuse', 'src/zellous/relays.js', 'if (pager.id) relay.pagers.push(pager.id)', '', 'src/zellous/relays.test.mjs', 'cap-pager-reuse'],
  ['cap-pager-open', 'src/zellous/relays.js', 'relay.subs.delete(pager.id)', 'drop(relay, pager.id)', 'src/zellous/relays.test.mjs', 'cap-pager-reuse'],
  ['cap-pager-retire', 'src/zellous/relays.js', 'pager.id = null', '', 'src/zellous/relays.test.mjs', 'cap-pager-retire'],
  ['cap-paging', 'src/zellous/relays.js', 'for (const filter of filters) if (!(await exhaust(relay, pager, filter, timeoutMs))) return false', '', 'src/zellous/relays.test.mjs', 'cap-paging:'],
  ['cap-short-pages', 'src/zellous/relays.js', '      const fresh = stored.filter(', '      if (stored.length < 100) return true\n      const fresh = stored.filter(', 'src/zellous/relays.test.mjs', 'cap-short-pages'],
  ['cap-ignored-until', 'src/zellous/relays.js', 'return !stored.length', 'return true', 'src/zellous/relays.test.mjs', 'cap-ignored-until'],
  ['cap-paging-bound', 'src/zellous/relays.js', '    }\n    return false\n  }\n\n  async function read', '    }\n    return true\n  }\n\n  async function read', 'src/zellous/relays.test.mjs', 'cap-paging-bound'],
  ['cap-guest-filter', 'node_modules/wireweave/src/capabilities/decide.js', ', \'#d\': guests.map((g) => dTag.guest(delegation.session, g.key)).sort()', '', 'src/zellous/relays.test.mjs', 'cap-guest-filter'],
  ['term-nickname', 'src/zellous/prompts.js', 'const nickname = plainText(state.nicks.get(subject)?.nick ?? \'\') || name', 'const nickname = state.nicks.get(subject)?.nick || name', 'src/zellous/announce.test.mjs', 'term-nickname'],
  ['fwd-owner', 'src/forward/port-owner.js', 'else taken = true', 'else known.add(inode)', 'src/forward/port-owner.test.mjs', 'fwd-owner:'],
  ['fwd-takeover', 'src/forward/share.js', 'if (takenOver()) return fail(id, TAKEN, entry)', '', 'src/forward/port-owner.test.mjs', 'fwd-takeover:'],
  ['fwd-owner-hidden', 'src/forward/port-owner.js', 'if (sameProcess(inode)) known.add(inode)', 'if (sameProcess(inode) || !original.size) known.add(inode)', 'src/forward/port-owner.test.mjs', 'fwd-owner-hidden'],
  ['fwd-owner-start', 'src/forward/port-owner.js', 'if (!first.size) throw new Error(\'nothing is listening on \' + address + \' port \' + port + \'; start the app first\')', '', 'src/forward/port-owner.test.mjs', 'fwd-owner-start'],
  ['fwd-takeover-idle', 'src/forward/serve.js', 'if (portOwner.supported) timers.push(setInterval(() => portOwner.check() === \'taken\' && taken(), OWNER_CHECK_MS))', '', 'src/forward/e2e.test.mjs', 'fwd-idle-takeover'],
  ['fwd-stream', 'src/forward/share.js', '      r.upstream.write(chunk, () => {', '      ;(r.parts ??= []).push(chunk, () => {', 'src/forward/share.test.mjs', 'fwd-stream'],
  ['fwd-credit', 'src/forward/share.js', '      r.upstream.write(chunk, () => {', '      r.upstream.write(chunk)\n      queueMicrotask(() => {', 'src/forward/share.test.mjs', 'fwd-credit'],
  ['fwd-rate', 'src/forward/share.js', 'if (!rate.take(1)) return fail(id, \'too many requests\')', '', 'src/forward/share.test.mjs', 'fwd-rate'],
  ['atk-status', 'src/forward/share.js', 'if (response.statusCode < 200 || response.statusCode > 599) return abort(id, \'the app answered with an impossible status\')', '', 'src/forward/attack.test.mjs', 'atk-response'],
  ['atk-report', 'src/forward/rules.js', '(frame-ancestors|report-uri|report-to)', '(frame-ancestors)', 'src/forward/attack.test.mjs', 'atk-response'],
  ['atk-refusals', 'src/forward/share.js', 'if (!refusals.take(1)) return broken(\'too many refused requests\')', '', 'src/forward/attack.test.mjs', 'atk-refusals'],
  ['atk-frames', 'src/forward/share.js', 'if (!frames.take(1)) return broken(\'too many messages\')', '', 'src/forward/attack.test.mjs', 'atk-frames'],
  ['atk-empty-body', 'src/forward/share.js', 'if (!bytes.length) return broken(\'empty body frame\')', '', 'src/forward/attack.test.mjs', 'atk-empty-body'],
  ['atk-small-body', 'src/forward/share.js', '      gather(r, bytes)\n      flush(id, r)', '      r.upstream.write(Buffer.from(bytes), () => release(id, r, bytes.length))', 'src/forward/attack.test.mjs', 'atk-small-body:'],
  ['atk-fragments', 'src/forward/share.js', 'if (s.fragments > limits.socketFragments) return closeSocket(id, 1009, \'too many fragments\')', '', 'src/forward/attack.test.mjs', 'atk-fragments'],
  ['atk-viewer-flood', 'src/zellous/host.js', 'if (!expired && strong && g.scope !== cap.strong) return false', '', 'src/zellous/attack.test.mjs', 'atk-viewer-flood'],
  ['atk-stranger-keys', 'src/zellous/host.js', '      const g = { guest: checked.guest', '      relays.add(checked.delegationEvent)\n      const g = { guest: checked.guest', 'src/zellous/attack.test.mjs', 'atk-stranger-keys'],
  ['atk-verify-once', 'src/zellous/events.js', 'if (seen.get(event.id) === whole) return true', '', 'src/zellous/attack.test.mjs', 'atk-verify-once'],
  ['atk-verify-changed', 'src/zellous/events.js', 'if (seen.get(event.id) === whole) return true', 'if (seen.has(event.id)) return true', 'src/zellous/attack.test.mjs', 'atk-verify-once'],
  ['atk-verify-host', 'src/zellous/host.js', 'const verify = createVerifier(checkSignature)', 'const verify = (event) => (checkSignature ?? (() => true))(event)', 'src/zellous/attack.test.mjs', 'atk-verify-once'],
  ['atk-grant-shape', 'node_modules/wireweave/src/capabilities/decide.js', 'typeof target.user === \'string\' && HEX64.test(target.user)', 'HEX64.test(target.user || \'\')', 'src/zellous/attack.test.mjs', 'atk-grant-shape'],
  ['atk-relay-garbage', 'src/zellous/relays.js', 'event.tags.every(Array.isArray)', 'true', 'src/zellous/attack.test.mjs', 'atk-relay-garbage'],
  ['stray-scan', 'scripts/strays.mjs', ".filter((pid) => read('/proc/' + pid + '/environ').split('\\0').includes(entry))", ".filter((pid) => read('/proc/' + pid + '/environ').includes(entry))", 'src/strays.test.mjs', 'stray-scan'],
  ['stray-settle', 'scripts/strays.mjs', 'while (found.length && Date.now() < deadline) {', 'while (false) {', 'src/strays.test.mjs', 'stray-settle'],
  ['guide-tag', 'src/server.js', "export const RUN_COMMAND = 'npx github:AnEntrypoint/sharesies#v' + VERSION", "export const RUN_COMMAND = 'npx github:AnEntrypoint/sharesies'", 'src/guide.test.mjs', 'guide-tag'],
  ['guide-tag', 'docs/notes/supply-chain.md', 'git clone --branch v', 'git clone --branch main', 'src/guide.test.mjs', 'guide-tag'],
  ["bot-token-compare", "src/bot/webhook.js", "if (same(Buffer.from(hook.token, 'hex'), wanted)) found", "found", "src/bot/bot.test.mjs", "bot-token:"],
  ["bot-token-limit", "src/bot/webhook.js", "if (recentFailures(source).length >= FAILURES_PER_MINUTE) return req.socket.destroy()", "", "src/bot/bot.test.mjs", "bot-token:"],
  ["bot-hmac", "src/bot/webhook.js", "if (hook.hmac && !signed(hook.hmac, raw, req.headers['x-hub-signature-256'])) return refuse(res, source)", "", "src/bot/bot.test.mjs", "bot-token:"],
  ["bot-token-never", "src/bot/webhook.js", "log('webhook ' + hook.label", "log('webhook ' + req.url", "src/bot/bot.test.mjs", "bot-token-never"],
  ["bot-rotate", "src/bot/run.js", "hooks: () => loadBot(file)?.hooks ?? {},", "hooks: () => saved.hooks,", "src/bot/bot.test.mjs", "bot-rotate"],
  ["bot-revoked", "src/bot/policy.js", "if (!policy.botAllows(state(), bot, channel, atS) || !windows(channel, atS).length) return 'not granted'", "", "src/bot/bot.test.mjs", "bot-revoked"],
  ["bot-ban", "src/bot/policy.js", "return policy.decide({ state: state(), subject: bot, permission: 'send', channel, now: now() }).allow ? 'ok' : 'not allowed'", "return 'ok'", "src/bot/bot.test.mjs", "bot-ban"],
  ["bot-health", "src/bot/policy.js", "if (lastGoodRead === null || now() - lastGoodRead >= staleMs) return 'unreadable'", "", "src/bot/bot.test.mjs", "bot-health"],
  ["bot-private", "src/bot/policy.js", "if (PRIVATE_SHAPE.test(channel)) return 'private'", "", "src/bot/bot.test.mjs", "bot-private"],
  ["bot-issuer-paired", "src/bot/policy.js", "filter((w) => w.by === admin && w.to > now() / 1000)", "filter((w) => w.to > now() / 1000)", "src/bot/bot.test.mjs", "bot-issuer-paired"],
  ["bot-rate", "src/bot/run.js", "held.length >= rules.perMinute(channel) || ", "", "src/bot/bot.test.mjs", "bot-rate:"],
  ["bot-rate-restart", "src/bot/run.js", "relays.events().filter((e) => e.kind === 42 && e.pubkey === bot", "[].filter((e) => e.kind === 42 && e.pubkey === bot", "src/bot/bot.test.mjs", "bot-rate:"],
  ["bot-ssrf", "src/bot/webhook.js", "const text = render(body, event)", "const text = render(body, event)\n    if (typeof body.url === 'string') fetch(body.url).catch(() => {})", "src/bot/bot.test.mjs", "bot-ssrf"],
  ["bot-markup", "src/bot/render.js", ".replace(UNSEEN, '')", "", "src/bot/bot.test.mjs", "bot-markup"],
  ["bot-replay", "src/bot/webhook.js", "if (id && delivered(key)) return answer(res, 200, { ok: true, duplicate: true })", "", "src/bot/bot.test.mjs", "bot-replay"],
  ["bot-file-private", "src/private-file.js", "(fs.fstatSync(handle).mode & 0o077)", "false", "src/bot/bot.test.mjs", "bot-file-private"],
  ["bot-shown-once", "src/bot/prompts.js", "if (!output.isTTY) throw new Error('a webhook token", "if (false) throw new Error('a webhook token", "src/bot/bot.test.mjs", "bot-shown-once"],
  ["bot-confirm", "src/bot/pair.js", "if ((await confirm(who)) !== true) throw new Error('pairing refused at this machine')", "", "src/bot/guards.test.mjs", "bot-confirm:"],
  ["bot-confirm-tty", "src/bot/prompts.js", "if (!input.isTTY) throw new Error('pairing must be confirmed by typing at a terminal')", "", "src/bot/guards.test.mjs", "bot-confirm-terminal"],
  ["bot-confirm-yes", "src/bot/prompts.js", "answer.trim() === 'yes'", "true", "src/bot/guards.test.mjs", "bot-confirm-terminal"],
  ["bot-one-admin", "src/bot/run.js", "if (saved && saved.admin !== paired.admin) throw", "if (false) throw", "src/bot/guards.test.mjs", "bot-one-admin"],
  ["bot-hook-channel", "src/bot/run.js", "else if (saved.hooks[label].channel !== channel) throw", "else if (false) throw", "src/bot/guards.test.mjs", "bot-hook-channel"],
  ["bot-loopback", "src/bot/run.js", "DEFAULT_LISTEN = '127.0.0.1:8787'", "DEFAULT_LISTEN = '0.0.0.0:8787'", "src/bot/guards.test.mjs", "bot-loopback"],
  ["bot-retry", "src/bot/webhook.js", "if (posted !== 'ok') deliveries.delete(key)", "", "src/bot/guards.test.mjs", "bot-retry"],
  ["bot-audit-rate", "src/bot/audit.js", "if (written.length >= PER_MINUTE) return false", "", "src/bot/guards.test.mjs", "bot-audit-bound"],
  ["bot-audit-readers", "src/bot/audit.js", "&& policy.bitsOf(state, p).has('view-audit')", "", "src/bot/guards.test.mjs", "bot-audit-bound"],
  ["bot-body-bound", "src/bot/webhook.js", "resolve(size > MAX_BODY ? null : Buffer.concat(parts))", "resolve(Buffer.concat(parts))", "src/bot/bot.test.mjs", "bot-markup"],
  ["bot-text-bound", "src/bot/render.js", ".slice(0, MAX_TEXT)", "", "src/bot/bot.test.mjs", "bot-markup"],
  ["bot-refusal-404", "src/bot/webhook.js", "if (allowed !== 'ok') {", "if (false) {", "src/bot/bot.test.mjs", "bot-revoked"],
  ["bot-file-mode", "src/private-file.js", "{ flag: 'wx', mode: 0o600 }", "{ flag: 'wx' }", "src/bot/bot.test.mjs", "bot-pair:"],
  ["bot-token-hashed", "src/bot/store.js", "token: digestOf(token).toString('hex'),", "token: digestOf(token).toString('hex'), copy: token,", "src/bot/bot.test.mjs", "bot-token-never"],
  ["bot-declared", "src/bot/run.js", "relays.publish(signedBy(key, policy.botDeclaration({ server: saved.server, bot, now: now() })))", "", "src/bot/bot.test.mjs", "bot-pair:"],
  ["bot-proxy-off", "src/bot/webhook.js", "if (!proxyHeader) return peer", "proxyHeader ??= 'x-forwarded-for'", "src/bot/proxy.test.mjs", "bot-proxy-off"],
  ["bot-proxy-on", "src/bot/run.js", "    proxyHeader,\n", "", "src/bot/proxy.test.mjs", "bot-proxy-on"],
  ["bot-proxy-last", "src/bot/webhook.js", ".split(',').at(-1)", ".split(',').at(0)", "src/bot/proxy.test.mjs", "bot-proxy-on"],
  ["bot-proxy-value", "src/bot/webhook.js", "return isIP(added) ? added : peer", "return added", "src/bot/proxy.test.mjs", "bot-proxy-value"],
  ["bot-proxy-name", "src/bot/webhook.js", "if (!HEADER_NAME.test(name)) throw", "if (false) throw", "src/bot/proxy.test.mjs", "bot-proxy-name"],
  ['rtc-close-order', 'src/rtc-node.js', 'return closingAfterItsChannels(new PolyfillRTCPeerConnection({ peerConnection: nativePc }))', 'return new PolyfillRTCPeerConnection({ peerConnection: nativePc })', 'src/rtc-close.test.mjs', 'rtc-close-order'],
  ['cap-live-lookup', 'src/zellous/pair.js', 'await relays.lookup([{ kinds: [0]', 'await relays.probe([{ kinds: [0]', 'src/zellous/relays.test.mjs', 'cap-live-lookup'],
  ['atk-relay-unasked', 'src/zellous/relays.js', 'shaped(body) && sub.filters.some((filter) => fits(filter, body))', 'shaped(body)', 'src/zellous/attack.test.mjs', 'atk-relay-unasked'],
  ['atk-relay-endless', 'src/zellous/relays.js', 'if (stored && stored.push(event) > MAX_ANSWER) settle(null)', 'stored?.push(event)', 'src/zellous/attack.test.mjs', 'atk-relay-endless'],
  ['atk-slow-guest', 'src/session.js', 'if (client.backlog?.() > this.limits.maxBacklogBytes) this.kick(client.id, \'too far behind\')', '', 'src/attack.test.mjs', 'atk-slow-guest'],
  ['atk-slow-hyper', 'src/server.js', 'backlog: () => socket._writableState.buffered,', '', 'src/attack.test.mjs', 'atk-slow-guest'],
  ['atk-slow-peer', 'src/rtc-server.js', 'backlog: () => session.peers?.get(peerPubkey)?.dc?.bufferedAmount ?? 0,', '', 'src/attack.test.mjs', 'atk-slow-peer'],
  ['atk-idle-sockets', 'src/server.js', 'const unopened = setTimeout(() => socket.destroy(), limits.openTimeoutMs)', 'const unopened = setTimeout(() => {}, limits.openTimeoutMs)', 'src/attack.test.mjs', 'atk-idle-sockets'],
  ['atk-left-sockets', 'src/server.js', '        session.removeClient(client)\n        end()\n', '        session.removeClient(client)\n', 'src/attack.test.mjs', 'atk-idle-sockets'],
  ['atk-stranger-audit', 'src/zellous/host.js', 'if (type === \'denied\' && !denials.take()) return', '', 'src/zellous/attack.test.mjs', 'atk-stranger-audit'],
  ['cap-thread-read', 'node_modules/wireweave/src/capabilities/decide.js', '    ...lineageFilters({ events, server: delegation.server, channel: delegation.channel, verify }),\n', '', 'src/zellous/relays.test.mjs', 'cap-thread-read'],
  ['atk-places', 'src/session.js', '(!holdsPlace && this._viewers() >= this.limits.maxViewClients && \'no viewer place left\')', 'false', 'src/attack.test.mjs', 'atk-places:'],
  ['atk-places-rtc', 'src/rtc-server.js', ', reserved: invite.reserved })', ' })', 'src/zellous/attack.test.mjs', 'atk-reserved-places'],
  ['atk-places-surface', 'src/zellous/terminal-surface.js', 'role: scope, reserved })', 'role: scope })', 'src/zellous/attack.test.mjs', 'atk-reserved-places'],
  ['atk-places-staff', 'src/zellous/host.js', ' || runsTheServer(g.guest.subject, events) }', ' }', 'src/zellous/attack.test.mjs', 'atk-reserved-places'],
  ['atk-places-granted', 'src/zellous/host.js', 'reserved: access.grant.scope === cap.strong || ', 'reserved: ', 'src/zellous/attack.test.mjs', 'atk-reserved-places'],
  ['atk-view-sockets', 'src/server.js', 'if (!invite || crowded || ', 'if (!invite || ', 'src/attack.test.mjs', 'atk-view-sockets'],
  ['atk-background-screen', 'src/client.js', 'onStderr: onOutput(entry, \'stderr\'),', 'onStderr: (d) => io.stderr.write(d),', 'src/hostile-host.test.mjs', 'atk-background-screen:'],
  ['atk-terminal-switch', 'src/client.js', '    restoreScreen()\n    io.stdout.write(\'\\x1b[2J', '    io.stdout.write(\'\\x1b[2J', 'src/hostile-host.test.mjs', 'atk-terminal-modes:'],
  ['atk-terminal-leave', 'src/client.js', '    try { restoreScreen() } catch {}\n', '', 'src/hostile-host.test.mjs', 'atk-terminal-modes:'],
  ['atk-detach', 'src/client.js', 'entry.session?.close()', 'entry.close()', 'src/hostile-host.test.mjs', 'atk-terminal-modes:'],
  ['atk-detach-screen', 'src/client.js', 'if (idx === -1 || exiting) return', 'if (idx === -1) return', 'src/hostile-host.test.mjs', 'atk-terminal-modes:'],
  ['atk-host-sequences', 'node_modules/wireweave/src/terminal-filter.js', 'bounded(held, char) + char', 'held + char', 'src/hostile-host.test.mjs', 'atk-host-sequences:'],
  ['atk-host-size', 'web/src/host-link.js', 'if (size) onResize(size)', 'onResize(frame.payload)', 'src/hostile-host.test.mjs', 'atk-host-size:'],
  ['atk-fragments-node', 'src/rtc-node.js', ', maxReassemblyBytes: 0', '', 'src/hostile-host.test.mjs', 'atk-fragments-node:'],
  ['atk-fragments-web', 'web/src/rtc-browser.js', ', maxReassemblyBytes: 0', '', 'src/hostile-host.test.mjs', 'atk-fragments-web:'],
  ['pty-drain', 'src/pty-drain.js', 'stdio: [fd, \'pipe\', \'ignore\']', 'stdio: [\'ignore\', \'pipe\', \'ignore\']', 'src/pty-drain.test.mjs', 'pty-drain:'],
  ['pty-drain-found', 'src/pty-drain.js', 'if (opened.length === 1) pty.drain', 'if (opened.length === 2) pty.drain', 'src/pty-drain.test.mjs', 'pty-drain-once:'],
  ['pty-drain-exit', 'src/session.js', '      if (left?.length) show(left)\n', '', 'src/pty-drain.test.mjs', 'pty-drain-exit:'],
  ['pair-keyboard', 'src/host-console.js', '  input.resume()\n', '', 'src/zellous/keyboard.test.mjs', 'pair-keyboard:'],
  ['pair-keyboard-forward', 'src/host-console.js', '  input.resume()\n', '', 'src/zellous/keyboard.test.mjs', 'pair-keyboard-forward:'],
  ['pair-keyboard-interrupt', 'src/zellous/prompts.js', '      rl.once(\'close\', () => resolve(\'\'))\n', '', 'src/zellous/keyboard.test.mjs', 'pair-keyboard-interrupt:'],
  ['pair-keyboard-end', 'src/zellous/prompts.js', '      rl.once(\'close\', () => resolve(\'\'))\n', '', 'src/zellous/keyboard.test.mjs', 'pair-keyboard-end:'],
  ['supply-pins', 'package.json', '"ws": "8.23.1"', '"ws": "^8.23.1"', 'src/supply.test.mjs', 'supply-pins'],
  ['supply-lock', 'package-lock.json', '"resolved": "https://registry.npmjs.org/protomux/-/protomux-3.11.0.tgz"', '"resolved": "https://example.invalid/protomux-3.11.0.tgz"', 'src/supply.test.mjs', 'supply-lock'],
  ['supply-scripts', 'docs/notes/supply-chain.md', '| `esbuild@0.28.1` |', '| esbuild |', 'src/supply.test.mjs', 'supply-scripts'],
  ['supply-used', 'package.json', '"protomux": "3.11.0",', '"protomux": "3.11.0",\n    "hypercore-id-encoding": "1.3.0",', 'src/supply.test.mjs', 'supply-used'],
  ['supply-workflows', '.github/workflows/ci.yml', 'run: npm ci --ignore-scripts', 'run: npm ci', 'src/supply.test.mjs', 'supply-workflows'],
  ['native-archive', 'src/native.js', '  if (sha256(archive) !== pin.archive) throw new Error(\'the archive from \' + url + \' does not match the pinned checksum\')\n', '', 'src/native.test.mjs', 'native-archive:'],
  ['native-binary', 'src/native.js', '!binary || sha256(binary) !== pin.binary', '!binary', 'src/native.test.mjs', 'native-binary:'],
  ['native-present', 'src/native.js', 'if (sha256(readFileSync(addon)) !== pin.binary) throw', 'if (false) throw', 'src/native.test.mjs', 'native-present:'],
  ['native-version', 'src/native.js', 'if (installed !== pins.version) throw', 'if (false) throw', 'src/native.test.mjs', 'native-version:'],
  ['native-platform', 'src/native.js', 'if (!pin) throw new Error(\'no pinned node-datachannel binary for \' + platform)', 'if (!pin) return', 'src/native.test.mjs', 'native-platform:'],
  ['native-before-load', 'src/rtc-node.js', 'await ensureNodeDatachannelBinary(verification)', '', 'src/native.test.mjs', 'native-before-load:'],
  ['wire-vectors', 'src/protocol.js', '    c.uint.encode(state, s.width)\n    c.uint.encode(state, s.height)', '    c.uint.encode(state, s.height)\n    c.uint.encode(state, s.width)', 'src/protocol.test.mjs', 'wire-vectors'],
  ['turn-credentials', 'src/rtc-node.js', 'iceServers: nativeIceServers(config.iceServers)', 'iceServers: (config.iceServers || []).map((s) => s.urls)', 'src/turn.test.mjs', 'turn-credentials:'],
  ['doctor-sandbox-read', 'src/doctor.js', 'if (run.stdout.includes(secret)) leaks.push(\'it reads files in your home directory\')', '', 'src/doctor.test.mjs', 'doctor-sandbox-read:'],
  ['doctor-sandbox-write', 'src/doctor.js', 'if (fs.existsSync(target)) leaks.push(\'it writes to your home directory\')', '', 'src/doctor.test.mjs', 'doctor-sandbox-write:'],
  ['doctor-sandbox-namespaces', 'src/doctor.js', 'if (seen[name] === mine) leaks.push(meaning)', '', 'src/doctor.test.mjs', 'doctor-sandbox-network:'],
  ['doctor-sandbox-silent', 'src/doctor.js', 'if (run.status !== 0 || !lines.includes(\'done\')) return { tested: false, leaks: [] }', '', 'src/doctor.test.mjs', 'doctor-sandbox-silent:'],
  ['doctor-sandbox-partial', 'src/doctor.js', 'if (!mine || !seen[name]) return { tested: false, leaks }', '', 'src/doctor.test.mjs', 'doctor-sandbox-partial:'],
  ['doctor-sandbox-clean', 'src/doctor.js', 'for (const file of [canary, target]) fs.rmSync(file, { force: true })', '', 'src/doctor.test.mjs', 'doctor-sandbox-real:'],
  ['doctor-relays', 'src/doctor.js', 'const needed = Math.min(MIN_RELAYS, urls.length)', 'const needed = 0', 'src/doctor.test.mjs', 'doctor-relays:'],
  ['doctor-pairing', 'src/doctor.js', 'await bounded(pairHost({ code, cap: \'terminal\', label: \'doctor\', scopes: [\'view\'], confirm: () => true, retryMs }), timeoutMs, \'pairing\')', '{ relays: { close() {} } }', 'src/doctor.test.mjs', 'doctor-pairing-broken:'],
  ['doctor-direct', 'src/doctor.js', 'if (new Set(mapped.values()).size > 1) return', 'if (false) return', 'src/doctor.test.mjs', 'doctor-direct:'],
  ['doctor-turn', 'src/doctor.js', 'if (works) return [binary, result(OK', 'if (true) return [binary, result(OK', 'src/doctor.test.mjs', 'doctor-turn:'],
  ['doctor-dht', 'src/doctor.js', 'return result(FAIL, \'HyperDHT\', \'could not join,', 'return result(OK, \'HyperDHT\', \'could not join,', 'src/doctor.test.mjs', 'doctor-dht:'],
  ['doctor-flags', 'sharesies.mjs', 'if (args.offline || args.checkRelays) throw new Error(', 'if (false) throw new Error(', 'src/doctor.test.mjs', 'doctor-cli:'],
  ['guide-flags', 'docs/guide.md', 'add `--forward-sensitive`. Do not', 'add `--forward-sensitve`. Do not', 'src/guide.test.mjs', 'guide-flags:'],
  ['supply-wireweave', 'node_modules/wireweave/src/data.js', "const DC_LABEL = 'wireweave-data';", "const DC_LABEL = 'wireweave-data-x';", 'src/supply.test.mjs', 'supply-wireweave'],
  ['doctor-wireweave', 'src/doctor.js', 'return digest() === WIREWEAVE.digest', 'return true', 'src/doctor.test.mjs', 'doctor-basics:'],
  ['turn-inline', 'src/turn.js', 'if (text.includes(\'@\')) throw', 'if (false) throw', 'src/turn-setting.test.mjs', 'turn-address:'],
  ['turn-tcp', 'src/turn.js', 'if (/^turns:|transport=tcp/i.test(text)) throw', 'if (false) throw', 'src/turn-setting.test.mjs', 'turn-address:'],
  ['turn-file-private', 'src/turn.js', 'fs.fstatSync(handle).mode & 0o077', 'false', 'src/turn-setting.test.mjs', 'turn-file-private:'],
  ['turn-file-quote', 'src/turn.js', '  } catch {\n    throw new Error(file + \' is not valid JSON\')', '  } catch (err) {\n    throw new Error(file + \' is not valid JSON: \' + err.message)', 'src/turn-setting.test.mjs', 'turn-file-shape:'],
  ['turn-file-keys', 'src/turn.js', 'if (Object.keys(parsed).some((key) => !SETTINGS.has(key))) throw', 'if (false) throw', 'src/turn-setting.test.mjs', 'turn-file-shape:'],
  ['turn-app', 'src/sandbox.js', '    if (fold(name).startsWith(WITHHELD_PREFIX)) continue\n', '', 'src/turn-setting.test.mjs', 'turn-app:'],
  ['turn-flag-quote', 'sharesies.mjs', 'const flag = a.split(\'=\')[0]', 'const flag = a', 'src/turn-setting.test.mjs', 'turn-cli:'],
  ['turn-needs-web', 'sharesies.mjs', 'if ((args.turn || args.turnConfig) && !browserReachable) throw', 'if (false) throw', 'src/turn-setting.test.mjs', 'turn-cli:'],
  ['turn-library-quote', 'src/rtc-node.js', '    } catch {\n      throw new Error(\'the WebRTC library refused the connection settings; check the TURN and proxy settings\')', '    } catch (err) {\n      throw new Error(\'the WebRTC library refused the connection settings: \' + err.message)', 'src/turn-setting.test.mjs', 'turn-refused-settings:'],
  ['turn-servers', 'src/turn.js', 'return [...getIceServers(), turnServer(own)]', 'return [turnServer(own)]', 'src/turn-setting.test.mjs', 'turn-servers:'],
  ['turn-granted', 'src/doctor.js', 'checkTurn({ own = null, servers = own ? [turnServer(own)] : getIceServers()', 'checkTurn({ own = null, servers = getIceServers()', 'src/turn-setting.test.mjs', 'turn-granted:'],
  ['turn-share', 'sharesies.mjs', '    return { iceServers: hostIceServers(own) }', '    return {}', 'src/zellous/turn-share.test.mjs', 'turn-share:'],
  ['turn-share-forward', 'sharesies.mjs', 'const share = await runForward({ ...options, ...(browserReachable ? ownTurn() : {}),', 'const share = await runForward({ ...options,', 'src/zellous/turn-share.test.mjs', 'turn-share-forward:'],
  ['guide-turn', 'docs/guide.md', '"username": "your-name", "password"', '"username": "your-name", "credential"', 'src/guide.test.mjs', 'guide-turn:'],
  ['weak-key', 'src/identity.js', 'if (String(key).length < MIN_KEY_LENGTH) {', 'if (false) {', 'src/host-console.test.mjs', 'weak-key']
]

const wanted = process.argv.slice(2)
let failures = 0
let restore = () => {}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { restore(); process.exit(1) })

for (const [id, file, safeguard, removed, testFile, pattern, needs] of CHECKS) {
  if (wanted.length ? !wanted.includes(id) && !wanted.includes(needs) : needs) continue
  const target = root + file
  const original = fs.readFileSync(target, 'utf8')
  if (original.split(safeguard).length !== 2) {
    console.log('BROKEN ' + id + ': safeguard text not found exactly once in ' + file)
    failures += 1
    continue
  }
  const witness = () => {
    const mark = randomBytes(8).toString('hex')
    const run = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-name-pattern=' + pattern, testFile], { cwd: root, encoding: 'utf8', timeout: 60000, env: { ...process.env, [MARK]: mark } })
    const left = sweep(mark)
    if (left.length) {
      failures += 1
      console.log('STRAY ' + id + ': the witness left processes running, now stopped\n' + describe(left))
    }
    return run
  }
  const baseline = witness()
  if (baseline.status !== 0 || !/^(# |ℹ )pass [1-9]/m.test(baseline.stdout)) {
    console.log('VACUOUS ' + id + ': ' + pattern + ' does not pass on the unchanged tree')
    console.log(baseline.stdout.slice(-1500) + baseline.stderr.slice(-500))
    failures += 1
    continue
  }
  restore = () => fs.writeFileSync(target, original)
  try {
    fs.writeFileSync(target, original.replace(safeguard, () => removed))
    const run = witness()
    const failed = /^# fail [1-9]|^ℹ fail [1-9]/m.test(run.stdout) || run.error?.code === 'ETIMEDOUT'
    console.log((failed ? 'red    ' : 'NOT RED ') + id + ' (' + file + ' -> ' + pattern + ')')
    if (!failed) {
      failures += 1
      console.log(run.stdout.slice(-1500) + run.stderr.slice(-500))
    }
  } finally {
    restore()
  }
}

process.exit(failures ? 1 : 0)
