import readline from 'node:readline'
import { nip19, verifyEvent } from 'nostr-tools'
import { policyState } from 'wireweave/capabilities'
import { profileName } from './pair.js'
import { policy } from 'wireweave'
import { plainText } from 'wireweave/terminal-filter'
import { sensitiveService } from '../forward/rules.js'

const withoutSandbox = (who) => {
  if (who.cap !== 'terminal' || !who.scopes.includes('input') || who.sandbox?.active) return []
  return [who.sandbox?.dangerConfirmed
    ? 'There is no sandbox (--danger-shell): whoever you let type acts as you on this machine.'
    : 'There is no sandbox and no --danger-shell: Zellous will let people watch only.']
}

export function pairingSummary(who) {
  const gives = {
    terminal: who.scopes.includes('input') ? 'watch this terminal, and type into it after you confirm each person here' : 'watch this terminal',
    forward: 'use the web app on your local port ' + who.port + '; it gives them what the app gives someone on this computer'
  }[who.cap]
  return [
    'This pairing code belongs to the Zellous browser of:',
    '  ' + who.npub,
    '  published name: ' + (who.name || '(none)'),
    'That person controls the share, and people they grant can ' + gives + '.',
    ...withoutSandbox(who),
    ...(who.cap === 'forward' && sensitiveService(who.port) ? ['Warning: port ' + who.port + ' is usually ' + sensitiveService(who.port) + '.'] : []),
    'Run this only with a code you made yourself.'
  ].join('\n')
}

export async function confirmOnTerminal(who, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY) throw new Error('pairing must be confirmed by typing at a terminal')
  const rl = readline.createInterface({ input, output })
  try {
    const answer = await new Promise((resolve) => {
      rl.once('close', () => resolve(''))
      rl.question(pairingSummary(who) + '\nType yes to continue: ', resolve)
    })
    return answer.trim() === 'yes'
  } finally {
    rl.close()
  }
}

export async function describeSubject(relays, delegation, subject) {
  const name = await profileName(relays, subject)
  const state = policyState({ events: relays.events(), delegation, now: Date.now(), verify: verifyEvent })
  const nickname = plainText(state.nicks.get(subject)?.nick ?? '') || name
  const roles = policy.rolesOf(state, subject).map((r) => r.id)
  return nip19.npubEncode(subject) + ' (nickname: ' + (nickname || 'none') + ', roles: ' + (roles.join(', ') || 'none') + ')'
}
