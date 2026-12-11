#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { runServer, defaultShell, HINT_COMMAND, RUN_COMMAND } from './src/server.js'
import { refuseProxy } from './src/rtc-node.js'
import { runClient } from './src/client.js'
import { parseGrant } from './src/access.js'
import { parseDuration } from './src/limits.js'
import { SANDBOX_KINDS } from './src/contain.js'
import { VERSION } from './src/version.js'
import { runForward } from './src/forward/serve.js'
import { runCheck } from './src/check.js'
import { runDoctor } from './src/doctor.js'
import { ensureNodeDatachannelBinary, packageDirectory } from './src/native.js'
import { botCommand } from './src/bot/command.js'
import { storeCommand } from './src/store/command.js'
import { hostIceServers, turnNames, turnSetting } from './src/turn.js'

const HELP = `sharesies — realtime shared TUI over HyperDHT

SHARE A SPECIFIC APP (server, no flags needed — just name the app):
  ${RUN_COMMAND} htop                 Share a specific app, guests read-only
  ${RUN_COMMAND} --input htop         Also print an invite that can type
  ${RUN_COMMAND} --app "vim -c help"  App with arguments
  ${RUN_COMMAND} --shell              Share your login shell instead
  ${RUN_COMMAND} --web <app>          Also reachable from a browser over WebRTC
  ${RUN_COMMAND} --web --input htop  Browser guests plus a typing invite link
                           (browser guests install nothing: they open the
                           printed link. The page is already hosted at
                           anentrypoint.github.io/sharesies/ — no server to
                           set up. Run the page yourself: npm run serve:web,
                           then add --web-base <its address>)

WHO MAY DO WHAT:
  --input                  Add an invite named "input" whose holders can type
  --invite <name>[:input]  Add a named invite (repeatable), read-only unless :input
  --expires <time>         Stop sharing after 30m, 2h, 1d ... (default 4h, max 7d)
  --key <32+ characters>   Same invites and host key on every run
  --identity <file>        Keep the host key in this file (created if missing)
  --danger-shell           Share a shell with input without a sandbox (through
                           Zellous, typing into any program without one)

CONTAINMENT (without it an input guest acts as you on this machine):
  --sandbox                Run the app in bubblewrap or docker,
                           whichever works here; refuse to share if none does
  --sandbox-kind <name>    Require one of ${SANDBOX_KINDS.join(', ')}
  --sandbox-image <image>  Docker image, already pulled (default debian:stable-slim)

SHARE THROUGH ZELLOUS (access comes from signed grants, not invites):
  --pair <code> <app>      Pair with your own browser using the zpair1... code
                           it shows; add --input to offer typing (Zellous also
                           wants --sandbox on Linux, or --danger-shell)

FORWARD ONE LOCAL WEB APP TO ZELLOUS (the app sees guests as this computer):
  --pair <code> --forward <port>   Share 127.0.0.1:<port>, read only
  --forward-full           Also offer full access, confirmed per person here
  --forward-label <name>   Name guests see
  --forward-sensitive      Allow a port below 1024 or a database or debugger
  --forward-websockets     Allow web sockets for full access
  --forward-header <name>  Let one more request header through (repeatable)
  --forward-origin <url>   Zellous origin allowed to frame the app
  --forward-ipv6           Reach the app on ::1

A BOT WITH INCOMING WEBHOOKS (posts to Zellous channels its grant names):
  bot --pair <code> --name <name>  Pair with the code from Zellous, Bots
  bot                      Run it again later
  bot rotate <label>       New token for one webhook; the old one stops
  bot service              Print a systemd user unit that keeps it running
  bot system-service       The same for the whole machine, set up by root
  --hook <label>[=channel] Another webhook (first run makes "main")
  --hmac                   New webhooks also need a signed body
  --listen <address:port>  Default 127.0.0.1:8787, this machine only
  --bot-file <file>        Default ~/.sharesies/bot.json; holds the bot key
  --trust-proxy-header <name>  Behind your own proxy: the header it writes the
                           caller's address in (off unless given)

A FILE STORE for the channels its grant names (you keep what members deposit):
  store --pair <code> --name <name>  Pair with a code from Zellous
  store                    Run it again later
  store service            Print a systemd user unit that keeps it running
  store system-service     The same for the whole machine, set up by root
  webrtc-binary            Fetch the pinned WebRTC library into this program folder
  store list | add <file> | remove <hash> | release <hash> | approve <npub>
  --quarantine on|off      Hold new deposits until you release them
  --approve-depositors on|off  Each new depositor waits for your approval
  --store-dir <dir>        Default ~/.sharesies/store-files; set at pairing
  --store-file <file>      Default ~/.sharesies/store.json; holds the store key

WHAT THE APP SEES:
  --cwd <dir>              Run in this directory (default: a new empty one)
  --pass-env <NAME>        Let one more environment variable through (repeatable)
                           HOME is always a new empty directory. These two are
                           not a sandbox: the app still runs as your user.

AUDIT:
  --audit-log <file>       Default ~/.sharesies/audit.log
  --audit-content          Also record what guests type (off by default)
  --bootstrap <host:port>  Use a private DHT (host and guests, repeatable)

WHILE SHARING, in the host terminal, Ctrl+] then:
  l list   k<n> kick   x<n> revoke invite   r<n> read-only   g<n> input
  p panic: drop everyone and revoke every invite

WEBRTC NAT-TRAVERSAL TUNING (only with --web):
  --web-base <url>                  Browser client address printed in links
                                    (default: the hosted page above; use your
                                    own address with npm run serve:web)
  --rtc-port-range <begin>-<end>    Pin ICE to a fixed UDP port range
                                     (port-forward that range for strict NATs)
  --rtc-udp-mux                     Share one UDP port across all RTC peers
                                     (fewer ports to open on a firewall; do
                                     not combine with running a second
                                     sharesies --web instance on the same host)
  --turn turn:host:port             Use your own TURN server (repeatable, UDP);
                                     user name and password come from
                                     SHARESIES_TURN_USERNAME and _PASSWORD
  --turn-config <file>              Or read url, username and password from a
                                     JSON file only you can read (default, if
                                     present: ~/.sharesies/turn.json)
  --no-carry                        Never pass a guest with no direct path
                                     through another guest (on by default: only
                                     for a pair that fails, sealed end to end;
                                     those two guests see each other's address)
  --rtc-proxy <url>                  Refused: the WebRTC library sends nothing to a
                                     proxy, so no proxy can be used

CHECK THIS MACHINE BEFORE SHARING:
  ${RUN_COMMAND} doctor              Node, sandboxes and whether they isolate,
                                    HyperDHT, relays, pairing, WebRTC and TURN
  --offline                         Only the checks that use no network
  --relay <wss url>                 Check these relays instead (repeatable)

CHECK A SHARE THAT IS RUNNING (on the computer that shares):
  ${RUN_COMMAND} check <invite or link>
                                    Joins it as a guest for a moment and says
                                    what a guest gets, and what to fix

JOIN (client, give this to a friend):
  ${RUN_COMMAND} --connect <invite>
  ${RUN_COMMAND} <invite>           (same as above)
  ${RUN_COMMAND} --connect <a> --connect <b>
                                    Join several sessions in one terminal and
                                    switch between them. Press Ctrl+] then:
                                      1-9    jump to session N
                                      n / p  next / previous session
                                      q      detach from all sessions
                                      Ctrl+] send a literal Ctrl+] to the app

Notes:
  - You share ONE app directly — no terminal wrapper. When that app exits,
    sharesies closes.
  - An invite is a bearer secret. Read-only guests see everything on screen.
    Guests with input act as you inside the app.
  - No ports, no servers, no firewall config. End-to-end encrypted.
`

function parsePortRange(input) {
  const m = /^(\d+)-(\d+)$/.exec(input || '')
  if (!m) throw new Error(`--rtc-port-range: expected "<begin>-<end>", got "${input}"`)
  const begin = Number(m[1])
  const end = Number(m[2])
  if (begin > end) throw new Error(`--rtc-port-range: begin (${begin}) must be <= end (${end})`)
  return { rtcPortRangeBegin: begin, rtcPortRangeEnd: end }
}

const SWITCHES = {
  '--help': 'help',
  '-h': 'help',
  '--version': 'version',
  '--shell': 'shell',
  '--web': 'web',
  '--input': 'input',
  '--danger-shell': 'dangerShell',
  '--sandbox': 'sandbox',
  '--forward-full': 'forwardFull',
  '--forward-sensitive': 'forwardSensitive',
  '--forward-ipv6': 'forwardIpv6',
  '--forward-websockets': 'forwardWebsockets',
  '--hmac': 'hmac',
  '--audit-content': 'auditContent',
  '--offline': 'offline',
  '--rtc-udp-mux': 'rtcUdpMux',
  '--no-carry': 'noCarry'
}

const VALUES = {
  '--connect': (out, v) => out.connect.push(v),
  '--relay': (out, v) => { (out.checkRelays ??= []).push(v) },
  '--turn': (out, v) => { (out.turn ??= []).push(v) },
  '--turn-config': (out, v) => { out.turnConfig = v },
  '--pair': (out, v) => { out.pair = v },
  '--name': (out, v) => { out.name = v },
  '--hook': (out, v) => { (out.hooks ??= []).push(v) },
  '--listen': (out, v) => { out.listen = v },
  '--bot-file': (out, v) => { out.botFile = v },
  '--trust-proxy-header': (out, v) => { out.trustProxyHeader = v },
  '--store-file': (out, v) => { out.storeFile = v },
  '--store-dir': (out, v) => { out.storeDir = v },
  '--quarantine': (out, v) => { out.quarantine = v },
  '--approve-depositors': (out, v) => { out.approveDepositors = v },
  '--forward': (out, v) => { out.forward = v },
  '--forward-label': (out, v) => { out.forwardLabel = v },
  '--forward-header': (out, v) => { (out.forwardHeaders ??= []).push(v) },
  '--forward-origin': (out, v) => { out.forwardOrigin = v },
  '--bootstrap': (out, v) => { (out.bootstrap ??= []).push(v) },
  '--key': (out, v) => { out.key = v },
  '--identity': (out, v) => { out.identity = v },
  '--app': (out, v) => { out.app = v },
  '--invite': (out, v) => out.invites.push(parseGrant(v)),
  '--expires': (out, v) => { out.expiresMs = parseDuration(v) },
  '--cwd': (out, v) => { out.cwd = v },
  '--sandbox-kind': (out, v) => { out.sandbox = v },
  '--sandbox-image': (out, v) => { out.sandboxImage = v },
  '--pass-env': (out, v) => out.passEnv.push(v),
  '--audit-log': (out, v) => { out.auditLog = v },
  '--web-base': (out, v) => { out.webBase = v },
  '--rtc-port-range': (out, v) => Object.assign(out, parsePortRange(v)),
  '--rtc-proxy': (out, v) => { out.rtcProxy = v }
}

export function parseArgs(argv) {
  const out = { connect: [], invites: [], passEnv: [], positionals: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (Object.hasOwn(SWITCHES, a)) out[SWITCHES[a]] = true
    else if (Object.hasOwn(VALUES, a)) {
      const value = argv[++i]
      if (!value || value.startsWith('--')) {
        throw new Error(a === '--connect' ? `--connect needs an invite, e.g.  ${HINT_COMMAND} --connect <invite>` : a + ' needs a value')
      }
      VALUES[a](out, value)
    } else if (a.startsWith('--')) {
      const flag = a.split('=')[0]
      throw new Error(`unknown flag ${flag} (values follow after a space; to pass a flag to the shared app use --app "<app> ${flag}")`)
    }
    else out.positionals.push(a)
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    process.stdout.write(HELP)
    return
  }

  if (args.version) {
    process.stdout.write(VERSION + '\n')
    return
  }

  refuseProxy(args.rtcProxy)
  if (args.bootstrap?.some((node) => !/^[^\s]+:\d{1,5}$/.test(node))) throw new Error('--bootstrap needs host:port, for example 192.0.2.1:49737')

  if (args.positionals[0] === 'check' && !args.app && !args.shell && !args.connect.length) {
    if (args.positionals.length !== 2 || args.pair !== undefined || args.offline) throw new Error('check takes one invite or link, and --audit-log, --relay, --bootstrap, --turn and --turn-config; to share a program named check use --app check')
    const { failed } = await runCheck(args.positionals[1], { auditLog: args.auditLog, relays: args.checkRelays, bootstrap: args.bootstrap, turn: args.turn, turnConfig: args.turnConfig })
    process.exit(failed ? 1 : 0)
  }

  if (args.positionals[0] === 'doctor' && !args.app && !args.shell && !args.connect.length) {
    if (args.positionals.length > 1 || args.pair !== undefined) throw new Error('doctor takes only --offline, --relay, --turn, --turn-config and --bootstrap; to share a program named doctor use --app doctor')
    const { failed } = await runDoctor({ offline: args.offline, relays: args.checkRelays, bootstrap: args.bootstrap, turn: args.turn, turnConfig: args.turnConfig })
    process.exit(failed ? 1 : 0)
  }
  if (args.offline || args.checkRelays) throw new Error('--offline and --relay belong to doctor, and --relay also to check: ' + HINT_COMMAND + ' doctor')

  if (args.positionals[0] === 'webrtc-binary' && !args.app && !args.shell && !args.connect.length) {
    if (args.positionals.length > 1) throw new Error('webrtc-binary takes nothing else; to share a program named webrtc-binary use --app webrtc-binary')
    await ensureNodeDatachannelBinary()
    process.stdout.write('The WebRTC binary is in ' + packageDirectory() + ' and matches its pinned sum.\n')
    return
  }

  const botOnly = args.hooks || args.listen || args.botFile || args.hmac || args.trustProxyHeader !== undefined
  const storeOnly = args.storeFile || args.storeDir || args.quarantine !== undefined || args.approveDepositors !== undefined
  const sub = !args.app && !args.shell && !args.connect.length ? args.positionals[0] : undefined
  if (sub === 'bot' && !storeOnly) return await botCommand(args)
  if (sub === 'store' && !botOnly) return await storeCommand(args)
  if (botOnly) throw new Error('--hook, --hmac, --listen, --bot-file and --trust-proxy-header belong to: ' + HINT_COMMAND + ' bot')
  if (storeOnly) throw new Error('--store-file, --store-dir, --quarantine and --approve-depositors belong to: ' + HINT_COMMAND + ' store')
  if (args.name !== undefined) throw new Error('--name belongs to bot and store')

  const browserReachable = args.web || args.pair !== undefined
  if (args.noCarry && !browserReachable) throw new Error('--no-carry is about browser guests only: use it with --web or --pair')
  if ((args.turn || args.turnConfig) && !browserReachable) throw new Error('--turn and --turn-config help browser guests only: use them with --web or --pair, or with doctor')
  const ownTurn = () => {
    const own = turnSetting(args)
    if (!own) return {}
    process.stdout.write('TURN:      your own server ' + turnNames(own) + ' (from ' + own.source + ')\n')
    return { iceServers: hostIceServers(own) }
  }

  const join = (invites) => runClient(invites, { bootstrap: args.bootstrap })
  if (args.connect.length) return await join(args.connect)

  const looksLikeInvite = (s) => /^[\da-f]{32,}(\.[\da-f]{64})?$/i.test(s)
  if (args.positionals.length && args.positionals.every(looksLikeInvite)) {
    return await join(args.positionals)
  }

  const appParts = args.shell
    ? [defaultShell()]
    : args.app
      ? args.app.split(/\s+/).filter(Boolean)
      : args.positionals

  if (args.forward !== undefined) {
    const { connect, positionals, app, shell, help, version, ...options } = args
    const share = await runForward({ ...options, ...(browserReachable ? ownTurn() : {}), command: appParts[0], onStopped: (reason) => {
      process.stderr.write(`sharesies: forwarding ended (${reason})\n`)
      process.exit(0)
    } })
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => share.stop('host closed'))
    setInterval(() => {}, 60000)
    return share
  }

  if (appParts.length === 0) {
    process.stderr.write('sharesies shares a specific app directly.\n\n')
    process.stderr.write(`  ${HINT_COMMAND} <app> [args...]     e.g.  ${HINT_COMMAND} htop\n`)
    process.stderr.write(`  ${HINT_COMMAND} --app "vim -c help"\n`)
    process.stderr.write(`  ${HINT_COMMAND} --shell             (share your login shell)\n`)
    process.stderr.write(`  ${HINT_COMMAND} --web <app>         (also reachable from a browser)\n`)
    process.stderr.write(`  ${HINT_COMMAND} --connect <invite>  (join a session)\n\n`)
    process.stderr.write('The named app runs in your terminal; when it exits, sharesies closes.\n')
    process.exit(1)
  }

  const [command, ...appArgs] = appParts
  const { connect, positionals, app, shell, help, version, ...options } = args

  return await runServer({ ...options, ...(browserReachable ? ownTurn() : {}), command, args: appArgs })
}

const isMain = (() => {
  try {
    return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return false
  }
})()

if (isMain) {
  main().catch((err) => {
    process.stderr.write('sharesies fatal: ' + (err && err.message ? err.message : err) + '\n')
    process.exit(err?.exitStatus ?? 1)
  })
}
