import createTestnet from 'hyperdht/testnet.js'
import { runServer } from './server.js'
import { fileURLToPath } from 'node:url'

const testnet = await createTestnet(3)
const share = (name) => runServer({
  command: 'sh',
  args: ['-c', `echo SCREEN-OF-${name}; while IFS= read -r line; do printf '${name} got %s\\n' "$line" | cat -v; done`],
  input: true,
  dangerShell: true,
  localTTY: false,
  bootstrap: testnet.bootstrap
})
const quiet = process.stdout.write.bind(process.stdout)
process.stdout.write = () => true
const hosts = [await share('ONE'), await share('TWO')]
process.stdout.write = quiet

const exit = process.exit.bind(process)
process.exit = (code) => {
  const stillRaw = process.stdin.isRaw
  Promise.all(hosts.map((host) => host.stop(0)))
    .then(() => testnet.destroy())
    .finally(() => {
      quiet(`\r\nCLIENT-LEFT ${code} raw=${stillRaw}\r\n`, () => exit(code))
    })
}

const bootstrap = testnet.bootstrap.flatMap((node) => ['--bootstrap', node.host + ':' + node.port])
const joins = hosts.flatMap((host) => ['--connect', host.invites.find((invite) => invite.role === 'input').invite])
const entry = fileURLToPath(new URL('../sharesies.mjs', import.meta.url))
process.argv = [process.argv[0], entry, ...bootstrap, ...joins]
await import('../sharesies.mjs')
