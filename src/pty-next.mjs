import PTY from 'tt-native'
import { spawnDrainable } from './pty-drain.js'
import { SharedSession } from './session.js'

const atOnce = () => spawnDrainable(() => PTY.spawn('sh', ['-c', 'echo inside=yes'], { env: { PATH: process.env.PATH } }))

for (let i = 0; i < 60; i++) {
  const session = new SharedSession({ command: 'sh', ptyFactory: atOnce })
  await new Promise((resolve) => {
    session.onAppExit(resolve)
    session.start()
  })
}
console.log('every terminal ended')
process.exit(0)
