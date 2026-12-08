import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { HINT_COMMAND } from './version.js'

export const DEFAULT_IMAGE = 'debian:stable-slim'
export const WITNESSED_SANDBOXES = Object.freeze(['bwrap', 'docker'])
const WITNESSED_PLATFORM = 'linux'
export const TRIED_VERSIONS = Object.freeze({ bwrap: ['0.6.1', '0.11.1'], docker: ['28.0.4', '29.4.2'] })
const VERSION_TIMEOUT_MS = 5000
const WITHDRAWN = {
  firejail: 'firejail is not offered any more: set up as sharesies set it up, a guest inside could use the docker socket and other sockets of yours'
}

export function sandboxReport(sandbox, { shell, dangerShell, platform = process.platform }) {
  const kind = sandbox?.kind ?? null
  const witnessed = platform === WITNESSED_PLATFORM && WITNESSED_SANDBOXES.includes(kind)
  return { active: !!kind, kind, witnessed, shell: !!shell, dangerConfirmed: !kind && !!dangerShell }
}
const PROBE_TIMEOUT_MS = 15000
const SYSTEM_DIRS = ['/bin', '/sbin', '/lib', '/lib32', '/lib64']
const CONTAINER_VARIABLES = ['TERM', 'LANG', 'LC_ALL', 'TZ']

function which(name, env) {
  for (const dir of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const file = path.join(dir, name)
    try {
      fs.accessSync(file, fs.constants.X_OK)
      return file
    } catch {}
  }
  return null
}

function systemMounts() {
  return SYSTEM_DIRS.flatMap((dir) => {
    try {
      return fs.lstatSync(dir).isSymbolicLink() ? ['--symlink', fs.readlinkSync(dir), dir] : ['--ro-bind', dir, dir]
    } catch {
      return []
    }
  })
}

function bubblewrap(file, { command, args, home, cwd }) {
  const writable = [...new Set([home, cwd])].flatMap((dir) => ['--bind', dir, dir])
  return {
    command: file,
    args: ['--die-with-parent', '--unshare-all', '--ro-bind', '/usr', '/usr', ...systemMounts(), '--ro-bind', '/etc', '/etc',
      '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', ...writable, '--chdir', cwd, '--', command, ...args]
  }
}

function docker(file, { command, args, cwd, env, image, tty }) {
  const name = 'sharesies-' + randomBytes(8).toString('hex')
  const user = process.getuid ? ['--user', process.getuid() + ':' + process.getgid()] : []
  const passed = CONTAINER_VARIABLES.filter((v) => env[v] !== undefined).flatMap((v) => ['--env', v + '=' + env[v]])
  return {
    command: file,
    args: ['run', '--rm', '--interactive', ...(tty ? ['--tty'] : []), '--init', '--name', name, '--pull', 'never', '--network', 'none',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256', '--memory', '1g', '--read-only', '--tmpfs', '/tmp',
      ...user, '--volume', cwd + ':/work', '--workdir', '/work', '--env', 'HOME=/work', ...passed, image, command, ...args],
    reap: [file, 'rm', '--force', name]
  }
}

const KINDS = {
  bwrap: { title: 'bubblewrap', binary: 'bwrap', build: bubblewrap, asksVersion: ['--version'] },
  docker: { title: 'docker', binary: 'docker', build: docker, asksVersion: ['version', '--format', '{{.Server.Version}}'] }
}

export const SANDBOX_KINDS = Object.keys(KINDS)

function versionOf(file, args, env) {
  const asked = spawnSync(file, args, { env, encoding: 'utf8', timeout: VERSION_TIMEOUT_MS })
  return asked.status === 0 ? /\d+\.\d+\.\d+/.exec(asked.stdout)?.[0] ?? null : null
}

export function sandboxWarning(sandbox, { platform = process.platform } = {}) {
  if (!sandbox) return null
  if (platform !== WITNESSED_PLATFORM) return sandbox.title + ' has been tried on Linux only; here it may hold less'
  const tried = TRIED_VERSIONS[sandbox.kind]
  if (tried.includes(sandbox.version)) return null
  const what = sandbox.version ? sandbox.title + ' ' + sandbox.version + ' has not been tried' : 'the version of ' + sandbox.title + ' could not be read'
  return what + '; the settings of sharesies were tried with ' + tried.join(' and ') + ', and another version may hold less'
}

const HINTS = {
  bwrap: [[/user namespaces|No permissions to create a new namespace|setting up uid map|RTM_NEWADDR/i, () => 'this system does not let it make namespaces, which Ubuntu does through AppArmor; use docker, or ask the administrator for an AppArmor profile that allows bwrap, and do not lift the restriction for the whole machine']],
  docker: [
    [/permission denied/i, () => 'your account may not use the Docker service; ask the administrator, knowing that this right amounts to root'],
    [/Cannot connect to the Docker daemon|failed to connect to the docker API/i, () => 'the Docker service is not running; start it'],
    [/No such image|Unable to find image/i, (image) => 'the image is not on this computer; run: docker pull ' + image]
  ]
}

function hintFor(kind, why, image) {
  return HINTS[kind].find(([pattern]) => pattern.test(why))?.[1](image) ?? null
}

function attempt(kind, { env, userHome, image }) {
  const { title, binary, build, asksVersion } = KINDS[kind]
  const file = which(binary, env)
  if (!file) return { reason: title + ': not installed' }
  const wrap = (job) => build(file, { env, userHome, image, tty: true, ...job })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-probe-'))
  try {
    const trial = wrap({ command: 'true', args: [], home: dir, cwd: dir, tty: false })
    const run = spawnSync(trial.command, trial.args, { env, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS })
    if (run.status === 0) return { sandbox: { kind, title, wrap, version: versionOf(file, asksVersion, env) } }
    const why = (run.stderr || run.error?.message || 'exit ' + run.status).trim().split('\n')[0]
    const hint = hintFor(kind, why, image)
    return { reason: title + ': ' + (hint ? hint + ' -- it said: ' + why.slice(0, 120) : why.slice(0, 200)) }
  } catch (err) {
    return { reason: title + ': ' + err.message }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function findSandbox(wanted = 'auto', { env = process.env, userHome = os.homedir(), image = DEFAULT_IMAGE } = {}) {
  if (Object.hasOwn(WITHDRAWN, wanted)) throw new Error(WITHDRAWN[wanted] + '; nothing was shared')
  if (wanted !== 'auto' && !KINDS[wanted]) throw new Error('unknown sandbox "' + wanted + '": use auto, ' + SANDBOX_KINDS.join(', '))
  const reasons = []
  for (const kind of wanted === 'auto' ? SANDBOX_KINDS : [wanted]) {
    const { sandbox, reason } = attempt(kind, { env, userHome, image })
    if (sandbox) return sandbox
    reasons.push(reason)
  }
  throw new Error('no usable sandbox, nothing was shared (' + reasons.join('; ') + '). See what is missing with: ' + HINT_COMMAND + ' doctor . Or share without letting anyone type')
}
