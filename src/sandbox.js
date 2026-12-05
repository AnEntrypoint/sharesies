import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PASSED_VARIABLES = ['PATH', 'TERM', 'COLORTERM', 'LANG', 'LANGUAGE', 'TZ', 'USER', 'LOGNAME', 'SHELL']
const WINDOWS_VARIABLES = ['SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT', 'windir']
const PASSED_PREFIX = 'LC_'
const WITHHELD_PREFIX = 'SHARESIES_TURN_'

const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ash', 'ksh', 'csh', 'tcsh', 'nu', 'xonsh', 'elvish', 'cmd', 'powershell', 'pwsh', 'login', 'su', 'sudo', 'ssh', 'tmux', 'screen', 'env', 'busybox'])

export function isShellCommand(command, platform = process.platform) {
  const name = path.basename(String(command).replace(/\\/g, '/')).toLowerCase()
  return SHELLS.has(platform === 'win32' ? name.replace(/\.(exe|cmd|bat)$/, '') : name)
}

export function scrubbedEnv(source, { home, cwd, pass = [], platform = process.platform }) {
  const windows = platform === 'win32'
  const fold = (name) => (windows ? name.toUpperCase() : name)
  const allowed = new Set([...PASSED_VARIABLES, ...(windows ? WINDOWS_VARIABLES : []), ...pass].map(fold))
  const env = {}
  for (const [name, value] of Object.entries(source)) {
    if (fold(name).startsWith(WITHHELD_PREFIX)) continue
    if (value !== undefined && (allowed.has(fold(name)) || name.startsWith(PASSED_PREFIX))) env[name] = value
  }
  env.TERM = env.TERM || 'xterm-256color'
  env.HOME = home
  env.PWD = cwd
  if (windows) env.USERPROFILE = home
  return env
}

export function createJail({ cwd, base = os.tmpdir() } = {}) {
  const home = fs.mkdtempSync(path.join(base, 'sharesies-jail-'))
  return {
    home,
    cwd: cwd ? path.resolve(cwd) : home,
    cleanup() {
      try {
        fs.rmdirSync(home)
        return null
      } catch {
        return fs.existsSync(home) ? home : null
      }
    }
  }
}

const runnable = (file) => {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

const isFile = (file) => {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

export function checkProgram(command, { search = process.env.PATH ?? '', platform = process.platform } = {}) {
  if (platform === 'win32') return
  const named = command.includes('/')
  const found = (named ? [command] : search.split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, command))).filter(isFile)
  if (!found.length) throw new Error('cannot share "' + command + '": ' + (named ? 'there is no such file' : 'no program of that name is on your PATH') + '. Check the spelling or give the full path of the program. Nothing was shared')
  if (!found.some(runnable)) throw new Error('cannot share "' + command + '": ' + found[0] + ' is not a program you may run. Make it executable with chmod +x, or name the program that reads it. Nothing was shared')
}

export function checkFolder(folder) {
  let found = false
  try {
    found = fs.statSync(folder).isDirectory()
  } catch {}
  if (!found) throw new Error('--cwd ' + folder + ' is not a folder you can reach. Create it or name another. Nothing was shared')
}

export function resolveCommand(command, from = process.cwd()) {
  return /[\\/]/.test(command) ? path.resolve(from, command) : command
}
