import fs from 'node:fs'
import os from 'node:os'
import { forGood } from './exit-status.js'

export const CONFINED = 'SHARESIES_CONFINED'
export const USER_SERVICE = '1'
export const SYSTEM_SERVICE = 'system'
export const HOME_ROOTS = ['/home', '/root']

export const homeRoot = (home, roots = HOME_ROOTS) => roots.find((root) => home === root || home.startsWith(root + '/')) ?? null

export function missingConfinement({ status, mountinfo, home, roots = HOME_ROOTS, system = false }) {
  const mounts = mountinfo.split('\n').filter(Boolean).map((line) => {
    const [before, after] = line.split(' - ')
    const fields = before.split(' ')
    return { at: fields[4], options: fields[5].split(','), type: after?.split(' ')[0] }
  })
  const top = (at) => mounts.filter((mount) => mount.at === at).at(-1)
  const field = (name) => status.match(new RegExp('^' + name + ':\\s+(\\S+)', 'm'))?.[1] ?? ''
  const hidden = system ? roots : [homeRoot(home, roots)]
  return [
    top('/')?.options.includes('ro') ? null : 'the system can be written to',
    hidden.every((root) => root && top(root)?.type === 'tmpfs') ? null : 'the home folders are not hidden',
    field('NoNewPrivs') === '1' ? null : 'new privileges can be gained',
    /^0+$/.test(field('CapBnd')) ? null : 'capabilities are left',
    system && !/^[1-9]/.test(field('Uid')) ? 'it runs as root' : null
  ].filter(Boolean)
}

export function requireConfinement({ env = process.env, home = os.homedir(), read = (file) => fs.readFileSync(file, 'utf8') } = {}) {
  if (![USER_SERVICE, SYSTEM_SERVICE].includes(env[CONFINED])) return
  const missing = missingConfinement({ status: read('/proc/self/status'), mountinfo: read('/proc/self/mountinfo'), home, system: env[CONFINED] === SYSTEM_SERVICE })
  if (missing.length) throw forGood('this system did not confine the service as its file asks (' + missing.join(', ') + '), so it does not run; see the guide')
}
