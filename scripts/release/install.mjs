import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const TIMEOUT_MS = 300000

export function cleanEnvironment(work, env = process.env) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !/^npm_config_/i.test(name)))
  const home = path.join(work, 'home')
  return { ...kept, HOME: home, USERPROFILE: home, SHARESIES_HOME: path.join(home, '.sharesies'), npm_config_cache: path.join(work, 'cache') }
}

export function run(command, args, { cwd, env, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    const child = spawn(windows ? command + '.cmd' : command, args, { cwd, env, shell: windows, timeout: timeoutMs, killSignal: 'SIGKILL' })
    let output = ''
    let stdout = ''
    child.stdout.on('data', (data) => { stdout += data; output += data })
    child.stderr.on('data', (data) => { output += data })
    child.on('error', (err) => resolve({ status: 1, stdout, output: output + err.message }))
    child.on('close', (status) => resolve({ status: status ?? 1, stdout, output }))
  })
}

export async function serving(name, bytes, use) {
  const server = http.createServer((request, response) => response.end(bytes))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    return await use('http://127.0.0.1:' + server.address().port + '/' + name)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

export async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
  if (!response.ok) throw new Error('cannot download ' + url + ' (' + response.status + ')')
  return Buffer.from(await response.arrayBuffer())
}

export async function installed(url, work) {
  const env = cleanEnvironment(work)
  const cwd = path.join(work, 'cwd')
  mkdirSync(env.HOME, { recursive: true })
  mkdirSync(cwd, { recursive: true })
  const npx = (...args) => run('npx', ['-y', url, ...args], { cwd, env })
  const version = await npx('--version')
  const doctor = await npx('doctor', '--offline')
  const cache = path.join(work, 'cache', '_npx')
  const directories = version.status === 0 ? readdirSync(cache).map((name) => path.join(cache, name)) : []
  return { version, doctor, directory: directories.length === 1 ? directories[0] : null }
}
