import readline from 'node:readline'
import { forGood } from '../exit-status.js'
import { botSummary } from './pair.js'

export const confirmBot = (who, streams) => confirmAtTerminal(botSummary(who), streams)

export async function confirmAtTerminal(summary, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY) throw forGood('pairing must be confirmed by typing at a terminal')
  const rl = readline.createInterface({ input, output })
  try {
    const answer = await new Promise((resolve) => {
      rl.once('close', () => resolve(''))
      rl.question(summary + '\nType yes to continue: ', resolve)
    })
    return answer.trim() === 'yes'
  } finally {
    rl.close()
  }
}

export function requireTerminal(output = process.stdout) {
  if (!output.isTTY) throw forGood('a webhook token is shown once, on a terminal only; run this in a terminal, not into a file or a service log')
}

export const showOnce = (output = process.stdout) => (hook) => {
  requireTerminal(output)
  output.write([
    '',
    'Webhook ' + hook.label + ' (channel ' + hook.channel + '). Shown once, copy it now:',
    '  ' + hook.url,
    ...(hook.secret ? ['  signature secret (X-Hub-Signature-256): ' + hook.secret] : []),
    ''
  ].join('\n'))
}
