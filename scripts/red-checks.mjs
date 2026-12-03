import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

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
  ['client-cap', 'src/session.js', "|| (this.clients.size >= this.limits.maxClients && 'session full')", '', 'src/roles.test.mjs', 'client-cap'],
  ['kick', 'src/session.js', 'this._send(client, SLOT.notice, reason)\n    this.removeClient(client)', 'this._send(client, SLOT.notice, reason)', 'src/roles.test.mjs', 'kick: a kicked client'],
  ['revoke', 'src/access.js', 'return live().find(', 'return [...invites.values()].find(', 'src/rtc-server.test.mjs', 'rtc-auth: a revoked'],
  ['expiry', 'src/session.js', "(this._expired() && 'expired') ||\n      (member.role", '(member.role', 'src/roles.test.mjs', 'expiry: input is refused'],
  ['host-key', 'web/src/host-link.js', 'e.detail.peerPubkey === invite.hostKey', 'Boolean(e.detail.peerPubkey)', 'web/src/host-link.test.mjs', 'host-key'],
  ['host-key', 'src/server.js', 'const keyPair = DHT.keyPair(identity.dhtSeed)', 'const { keyPair } = await deriveKeyPair(access.invites()[0].seed)', 'src/e2e.test.mjs', 'host-key: HyperDHT'],
  ['env-scrub', 'src/sandbox.js', 'if (value !== undefined && (allowed.has(fold(name)) || name.startsWith(PASSED_PREFIX))) env[name] = value', 'env[name] = value', 'src/sandbox.test.mjs', 'env-scrub'],
  ['host-keyboard', 'src/server.js', "process.stdin.on('data', onKeys)", '', 'src/cli-e2e.test.mjs', 'the CLI host in a real terminal'],
  ['end-notice', 'web/src/host-link.js', 'if (fromHost(e) && !state.ended) onTrouble?.()', 'if (fromHost(e)) onTrouble?.()', 'web/src/host-link.test.mjs', 'end-notice'],
  ['killed-host', 'src/session.js', 'this._guard?.watch(this.pty.pid, this.reap)', '', 'src/supervisor.test.mjs', 'killed-host'],
  ['rtc-slots', 'src/rtc-server.js', 'restrictPeers(session, wired.allows, wired.connecting)', 'restrictPeers(session, wired.allows)', 'src/e2e.test.mjs', 'rtc-slots: squatters'],
  ['rtc-slots', 'src/rtc-peers.js', 'if (!held && session.peers?.has(peerKey)) onConnecting?.(peerKey)', '', 'src/rtc-server.test.mjs', 'rtc-slots: a peer that never'],
  ['escape-filter', 'src/terminal-filter.js', 'if (!isQuery(held, char)) out +=', 'out +=', 'src/terminal-filter.test.mjs', 'escape-filter: clipboard'],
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
  ['unknown-flag', 'sharesies.mjs', "else if (a.startsWith('--')) throw new Error(", "else if (a.startsWith('--')) String(", 'src/host-console.test.mjs', 'unknown-flag'],
  ['weak-key', 'src/identity.js', 'if (String(key).length < MIN_KEY_LENGTH) {', 'if (false) {', 'src/host-console.test.mjs', 'weak-key']
]

const wanted = process.argv.slice(2)
let failures = 0
let restore = () => {}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { restore(); process.exit(1) })

for (const [id, file, safeguard, removed, testFile, pattern] of CHECKS) {
  if (wanted.length && !wanted.includes(id)) continue
  const target = root + file
  const original = fs.readFileSync(target, 'utf8')
  if (original.split(safeguard).length !== 2) {
    console.log('BROKEN ' + id + ': safeguard text not found exactly once in ' + file)
    failures += 1
    continue
  }
  const witness = () => spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-name-pattern=' + pattern, testFile], { cwd: root, encoding: 'utf8', timeout: 60000 })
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
