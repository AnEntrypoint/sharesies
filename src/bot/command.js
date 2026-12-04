import { requireConfinement } from '../confined.js'
import { serviceCommand } from '../service.js'
import { runBot } from './run.js'
import { botFile, loadBot, rotateHook } from './store.js'
import { requireTerminal, showOnce } from './prompts.js'

export async function botCommand(args) {
  const [, action, label, ...rest] = args.positionals
  if (action === 'rotate') {
    if (!label || rest.length) throw new Error('usage: sharesies bot rotate <label> [--bot-file <file>]')
    requireTerminal()
    const made = rotateHook(botFile(args.botFile), label)
    showOnce()({ ...made, url: 'http://' + made.listen + '/hook/' + made.token })
    process.stdout.write('The old address of this webhook answers 404 from now on.\n')
    return null
  }
  if (['service', 'system-service'].includes(action) && label === undefined) {
    serviceCommand('bot', args, { system: action === 'system-service' })
    return null
  }
  if (action !== undefined) throw new Error('bot takes options only, or: rotate <label> | service | system-service; to share a program named bot use --app bot')
  requireConfinement()
  const saved = loadBot(botFile(args.botFile))
  const adds = !saved || !Object.keys(saved.hooks).length || (args.hooks ?? []).some((h) => !Object.hasOwn(saved.hooks, h.split('=')[0]))
  if (adds) requireTerminal()
  const running = await runBot(args)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => running.stop().then(() => process.exit(0)))
  setInterval(() => {}, 60000)
  return running
}
