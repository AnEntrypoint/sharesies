import { createSharedSession } from './session.js'

for (let i = 0; i < 60; i++) {
  const session = createSharedSession({ command: 'sh', args: ['-c', 'echo inside=yes'], env: { PATH: process.env.PATH } })
  await new Promise((resolve) => {
    session.onAppExit(resolve)
    session.start()
  })
}
console.log('every terminal ended')
process.exit(0)
