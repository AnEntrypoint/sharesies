import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBot, botFile } from './bot/store.js'
import { CONFINED, HOME_ROOTS, SYSTEM_SERVICE, USER_SERVICE, homeRoot } from './confined.js'
import { STOP, forGood } from './exit-status.js'
import { stateDir } from './identity.js'
import { loadStore, storeFile } from './store/settings.js'

const PLAIN = /^[A-Za-z0-9._@+,=/-]+$/
const ENTRY = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
const MEMORY = { bot: '512M', store: '1G' }
const CANNOT_CONFINE = [218, 226]
const STATE_ROOT = '/var/lib'
const SANDBOX = [
  'ProtectSystem=strict',
  'PrivateTmp=yes',
  'PrivateDevices=yes',
  'NoNewPrivileges=yes',
  'ProtectKernelTunables=yes',
  'ProtectKernelModules=yes',
  'ProtectKernelLogs=yes',
  'ProtectControlGroups=yes',
  'ProtectClock=yes',
  'ProtectHostname=yes',
  'RestrictNamespaces=yes',
  'RestrictRealtime=yes',
  'RestrictSUIDSGID=yes',
  'LockPersonality=yes',
  'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK',
  'SystemCallArchitectures=native',
  'SystemCallFilter=@system-service',
  'SystemCallErrorNumber=EPERM',
  'CapabilityBoundingSet=',
  'AmbientCapabilities=',
  'UMask=0077'
]

const within = (child, parent) => child === parent || child.startsWith(parent.replace(/\/?$/, '/'))

export function programRoot(script) {
  const parts = script.split('/')
  const at = parts.indexOf('node_modules')
  return at < 0 ? path.posix.dirname(script) : parts.slice(0, at + 1).join('/')
}

const outermost = (paths) => [...new Set(paths)].filter((one, _, all) => !all.some((other) => other !== one && within(one, other)))

function portable(texts, script) {
  for (const text of texts) {
    if (!PLAIN.test(text)) throw forGood('a service file cannot carry ' + JSON.stringify(text) + ': use paths of letters, digits and . _ @ + , = / - only')
  }
  if (script.split('/').includes('_npx')) throw forGood('this copy runs from the npx cache, which npm may empty or replace; install sharesies into a folder of its own first (see the guide)')
}

const unitText = ({ kind, node, script, args, state, confined, unit, service, wanted }) => [
  '[Unit]',
  'Description=sharesies ' + kind,
  'StartLimitIntervalSec=0',
  ...unit,
  '',
  '[Service]',
  'Type=exec',
  'ExecStart=' + [node, script, ...args].join(' '),
  'Environment=SHARESIES_HOME=' + state,
  'Environment=' + CONFINED + '=' + confined,
  'WorkingDirectory=' + state,
  'Restart=on-failure',
  'RestartSec=60',
  'RestartSteps=4',
  'RestartMaxDelaySec=900',
  'RestartPreventExitStatus=' + [STOP, ...CANNOT_CONFINE].join(' '),
  ...service,
  ...SANDBOX,
  'MemoryMax=' + MEMORY[kind],
  'TasksMax=256',
  '',
  '[Install]',
  'WantedBy=' + wanted,
  ''
].join('\n')

export function serviceUnit({ kind, node, script, home, state, writable, readable = [], args, roots = HOME_ROOTS }) {
  if (!homeRoot(home, roots)) throw forGood('the service can hide a home folder under ' + roots.join(' or ') + ' only, and yours is ' + home)
  portable([node, script, home, state, ...writable, ...readable, ...args], script)
  const write = outermost([state, ...writable])
  const read = outermost([programRoot(script), node, ...readable])
  for (const bound of [...write, ...read]) {
    if (within(home, bound)) throw forGood('the service would see your whole home directory through ' + bound + '; keep that file or program in a folder of its own')
  }
  for (const bound of write) {
    if ([programRoot(script), script, node].some((fixed) => within(fixed, bound))) throw forGood('the service could rewrite its own program under ' + bound + '; keep the program and its files apart')
  }
  return unitText({
    kind, node, script, args, state, confined: USER_SERVICE, unit: [], wanted: 'default.target',
    service: ['PrivateUsers=yes', 'ProtectHome=tmpfs', 'BindPaths=' + write.join(' '), 'BindReadOnlyPaths=' + read.join(' ')]
  })
}

export function replaceableBy(file, uid, { stat = fs.statSync, access = fs.accessSync } = {}) {
  for (let at = file; ; at = path.posix.dirname(at)) {
    if (stat(at).uid === uid) return at
    try {
      access(at, fs.constants.W_OK)
      return at
    } catch (err) {
      if (!['EACCES', 'EPERM', 'EROFS'].includes(err.code)) throw err
    }
    if (at === path.posix.dirname(at)) return null
  }
}

export function systemServiceUnit({ kind, node, script, user, uid, state, writable, readable = [], args, roots = HOME_ROOTS, stateRoot = STATE_ROOT, replaceable = replaceableBy }) {
  if (uid === 0 || user === 'root') throw forGood('run this as the account the service will run as, not as root (see the guide)')
  portable([user, node, script, state, ...writable, ...readable, ...args], script)
  if (path.posix.dirname(state) !== stateRoot) throw forGood('the files of a system service live in a folder directly under ' + stateRoot + ', named in SHARESIES_HOME, not in ' + state)
  for (const one of writable) {
    if (!within(one, state)) throw forGood('the service can write only inside ' + state + ', and would have to write in ' + one)
  }
  for (const needed of [node, script, ...readable]) {
    if (homeRoot(needed, roots)) throw forGood('the service sees no home folder, so ' + needed + ' must be installed or kept outside ' + roots.join(' and '))
  }
  for (const fixed of [programRoot(script), script, node]) {
    const open = replaceable(fixed, uid)
    if (open) throw forGood('the account ' + user + ' could replace its own program through ' + open + '; install the program as root')
  }
  return unitText({
    kind, node, script, args, state, confined: SYSTEM_SERVICE, unit: ['After=network-online.target', 'Wants=network-online.target'], wanted: 'multi-user.target',
    service: ['User=' + user, 'StateDirectory=' + path.posix.basename(state), 'StateDirectoryMode=0700', 'ProtectHome=tmpfs']
  })
}

function real(file) {
  const whole = path.resolve(file)
  try {
    return fs.realpathSync(whole)
  } catch (err) {
    if (err.code !== 'ENOENT' || path.dirname(whole) === whole) throw forGood(whole + ' cannot be read (' + err.code + ')')
    return path.join(real(path.dirname(whole)), path.basename(whole))
  }
}

const KINDS = {
  bot(args, env) {
    const file = real(botFile(args.botFile, env))
    const saved = loadBot(file)
    if (!saved || !Object.keys(saved.hooks).length) throw forGood('no bot with a webhook in ' + file + ' yet: pair and run it once at a terminal first')
    const proxy = args.trustProxyHeader === undefined ? [] : ['--trust-proxy-header', args.trustProxyHeader]
    return { args: ['bot', '--bot-file', file, ...proxy], writable: [path.dirname(file)], readable: [] }
  },
  store(args, env) {
    const file = real(storeFile(args.storeFile, env))
    const saved = loadStore(file)
    if (!saved) throw forGood('no store in ' + file + ' yet: pair and run it once at a terminal first')
    if (real(saved.dir) !== saved.dir) throw forGood(saved.dir + ' is reached through a link, which the service could not follow')
    const turn = args.turnConfig === undefined ? null : real(args.turnConfig)
    return { args: ['store', '--store-file', file, ...(turn ? ['--turn-config', turn] : [])], writable: [path.dirname(file), saved.dir], readable: turn ? [turn] : [] }
  }
}

const NOT_IN_A_UNIT = {
  pair: '--pair: pair at a terminal first',
  hooks: '--hook: make webhooks at a terminal first',
  listen: '--listen: run the bot once with it, and it is remembered',
  turn: '--turn: put the TURN server in its settings file'
}

export function serviceCommand(kind, args, { system = false, env = process.env, platform = process.platform, home = os.homedir(), user = os.userInfo().username, uid = process.getuid?.(), stateRoot, replaceable, node = process.execPath, script = ENTRY, roots, write = (text) => process.stdout.write(text), tell = (text) => process.stderr.write(text) } = {}) {
  if (platform !== 'linux') throw forGood('a service file is written for Linux only; the guide says what to do on this system')
  for (const [name, why] of Object.entries(NOT_IN_A_UNIT)) {
    if (args[name] !== undefined) throw forGood('a service file does not take ' + why)
  }
  const own = KINDS[kind](args, env)
  const audit = args.auditLog === undefined ? null : real(args.auditLog)
  const plan = {
    kind,
    node: real(node),
    script: real(script),
    state: real(stateDir(env)),
    writable: [...own.writable, ...(audit ? [path.dirname(audit)] : [])],
    readable: own.readable,
    roots,
    args: [...own.args, ...(audit ? ['--audit-log', audit] : [])]
  }
  write(system ? systemServiceUnit({ ...plan, user, uid, stateRoot, replaceable }) : serviceUnit({ ...plan, home: real(home) }))
  const name = 'sharesies-' + kind + '.service'
  tell([
    '',
    'Nothing was installed. To use this, save it and start it:',
    ...(system
      ? [
          '  unit=$(this command, with the same options) && printf "%s\\n" "$unit" | sudo tee /etc/systemd/system/' + name,
          '  sudo systemctl daemon-reload && sudo systemctl enable --now ' + name,
          '  sudo journalctl -u ' + name + '   shows what it says'
        ]
      : [
          '  unit=$(sharesies ' + kind + ' service) && printf "%s\\n" "$unit" > ~/.config/systemd/user/' + name + '   (with the same options)',
          '  systemctl --user daemon-reload && systemctl --user enable --now ' + name,
          '  loginctl enable-linger        keeps it running after you log out',
          '  journalctl --user -u ' + name + '   shows what it says'
        ]),
    ''
  ].join('\n'))
}
