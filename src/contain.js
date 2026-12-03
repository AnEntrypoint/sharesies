import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'

export const DEFAULT_IMAGE = 'debian:stable-slim'
export const WITNESSED_SANDBOXES = Object.freeze([])

export function sandboxReport(sandbox, { shell, dangerShell }) {
  const kind = sandbox?.kind ?? null
  return { active: !!kind, kind, witnessed: WITNESSED_SANDBOXES.includes(kind), shell: !!shell, dangerConfirmed: !kind && !!dangerShell }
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

function firejail(file, { command, args, home, cwd, userHome }) {
  if (!path.relative(userHome, cwd).startsWith('..')) throw new Error('firejail hides your home directory, so --cwd cannot be inside it')
  const writable = [...new Set([home, cwd])].map((dir) => '--read-write=' + dir)
  return {
    command: file,
    args: ['--quiet', '--noprofile', '--net=none', '--caps.drop=all', '--nonewprivs', '--noroot', '--seccomp', '--private-dev',
      '--read-only=/', ...writable, '--blacklist=' + userHome, '--blacklist=/run/user', '--', command, ...args]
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
  bwrap: { title: 'bubblewrap', binary: 'bwrap', build: bubblewrap },
  firejail: { title: 'firejail', binary: 'firejail', build: firejail },
  docker: { title: 'docker', binary: 'docker', build: docker }
}

export const SANDBOX_KINDS = Object.keys(KINDS)

function attempt(kind, { env, userHome, image }) {
  const { title, binary, build } = KINDS[kind]
  const file = which(binary, env)
  if (!file) return { reason: title + ': not installed' }
  const wrap = (job) => build(file, { env, userHome, image, tty: true, ...job })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharesies-probe-'))
  try {
    const trial = wrap({ command: 'true', args: [], home: dir, cwd: dir, tty: false })
    const run = spawnSync(trial.command, trial.args, { env, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS })
    if (run.status === 0) return { sandbox: { kind, title, wrap } }
    const why = (run.stderr || run.error?.message || 'exit ' + run.status).trim().split('\n')[0]
    return { reason: title + ': ' + why.slice(0, 200) }
  } catch (err) {
    return { reason: title + ': ' + err.message }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function findSandbox(wanted = 'auto', { env = process.env, userHome = os.homedir(), image = DEFAULT_IMAGE } = {}) {
  if (wanted !== 'auto' && !KINDS[wanted]) throw new Error('unknown sandbox "' + wanted + '": use auto, ' + SANDBOX_KINDS.join(', '))
  const reasons = []
  for (const kind of wanted === 'auto' ? SANDBOX_KINDS : [wanted]) {
    const { sandbox, reason } = attempt(kind, { env, userHome, image })
    if (sandbox) return sandbox
    reasons.push(reason)
  }
  throw new Error('no usable sandbox, nothing was shared (' + reasons.join('; ') + ')')
}
