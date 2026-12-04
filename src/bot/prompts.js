import readline from 'node:readline'
import { botSummary } from './pair.js'

export async function confirmBot(who, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY) throw new Error('pairing must be confirmed by typing at a terminal')
  const rl = readline.createInterface({ input, output })
  try {
    const answer = await new Promise((resolve) => {
      rl.once('close', () => resolve(''))
      rl.question(botSummary(who) + '\nType yes to continue: ', resolve)
    })
    return answer.trim() === 'yes'
  } finally {
    rl.close()
  }
}

export function requireTerminal(output = process.stdout) {
  if (!output.isTTY) throw new Error('a webhook token is shown once, on a terminal only; run this in a terminal, not into a file or a service log')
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
