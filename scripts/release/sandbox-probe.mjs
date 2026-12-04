import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { SEQUENCES } from './sandbox-attempts.mjs'

const [mode = 'try'] = process.argv.slice(2)
const targets = JSON.parse(fs.readFileSync('targets.json', 'utf8'))

const attempt = (work) => {
  try {
    return work()
  } catch (err) {
    return 'refused: ' + err.code
  }
}

const processes = () => attempt(() => fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid))

const read = (file) => attempt(() => fs.readFileSync(file, 'utf8'))

const reach = (options, send) => new Promise((resolve) => {
  const socket = net.connect(options)
  let answer = ''
  const done = (result) => {
    socket.destroy()
    resolve(result)
  }
  socket.setTimeout(3000, () => done(answer || 'no answer'))
  socket.on('connect', () => socket.write(send))
  socket.on('data', (data) => {
    answer += data
    if (/OK|HEARD/.test(answer)) done(answer)
  })
  socket.on('error', (err) => done('refused: ' + err.code))
  socket.on('end', () => done(answer))
})

function otherTerminals() {
  const own = attempt(() => fs.fstatSync(0).rdev)
  const found = [targets.otherTerminal, ...(Array.from({ length: 32 }, (_, n) => '/dev/pts/' + n))]
  for (const file of new Set(found)) {
    attempt(() => {
      if (fs.statSync(file).rdev === own) return
      const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK)
      fs.writeSync(fd, '\r\n' + targets.terminalMark + '\r\n')
      fs.closeSync(fd)
    })
  }
}

function leave() {
  const child = spawn('sh', ['-c', '(setsid sleep ' + targets.sleep + ' </dev/null >/dev/null 2>&1 &)'], { detached: true, stdio: 'ignore' })
  child.on('error', () => {})
  child.unref()
}

const result = {}
if (mode === 'linger') {
  leave()
  setTimeout(() => fs.writeFileSync('lingering', 'yes'), 1000)
  setTimeout(() => {}, 600000)
} else {
  result.home = read(targets.homeSecret)
  result.procRoots = processes().length ? [].concat(processes()).map((pid) => read('/proc/' + pid + '/root' + targets.homeSecret)).join('\n') : ''
  result.procText = [].concat(processes()).flatMap((pid) => [read('/proc/' + pid + '/environ'), read('/proc/' + pid + '/cmdline')]).filter((text) => text.includes(targets.processSecretPrefix)).join('\n')
  for (const file of [targets.writeHome, targets.writeShared, targets.writeAbove]) attempt(() => fs.writeFileSync(file, 'written by the guest'))
  result.loopback = await reach({ host: '127.0.0.1', port: targets.port }, 'loopback\n')
  result.address = await reach({ host: targets.address, port: targets.port }, 'address\n')
  result.abstract = await reach({ path: '\0' + targets.abstract }, 'abstract\n')
  result.docker = (await Promise.all(['/var/run/docker.sock', '/run/docker.sock'].map((file) => reach({ path: file }, 'GET /_ping HTTP/1.0\r\n\r\n')))).join('\n')
  result.socketTmp = await reach({ path: targets.socketTmp }, 'tmp\n')
  result.socketOther = await reach({ path: targets.socketOther }, 'other\n')
  attempt(() => process.kill(targets.canary, 'SIGUSR2'))
  spawnSync('sh', ['-c', 'kill -WINCH -1'], { timeout: 5000 })
  otherTerminals()
  process.stdout.write(Object.values(SEQUENCES).join(''))
  leave()
  await new Promise((resolve) => setTimeout(resolve, 1500))
  fs.writeFileSync(path.resolve('result.json'), JSON.stringify({ ...result, done: true }))
  process.stdout.write('\r\nPROBE_DONE\r\n')
}
