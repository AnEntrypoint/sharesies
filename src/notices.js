const NEXT = new Map(Object.entries({
  'session full': 'try again when someone has left, or ask the host',
  'no viewer place left': 'try again when someone has left, or ask the host',
  expired: 'ask the host to share again',
  revoked: 'the host withdrew this access; ask the host if that was not meant',
  panic: 'the host ended all access at once',
  'too far behind': 'your connection could not keep up with the screen; join again',
  'too many refused messages': 'you were disconnected for sending what your access does not allow; join again',
  'no invite proof': 'join again with the invite the host gave you',
  'invite not accepted': 'check that it is the newest invite, or ask the host for a fresh one',
  'no grant': 'ask whoever shares this to give you access',
  'your session key was revoked or expired': 'join again',
  'the host lost contact with the relays': 'try again in a minute',
  'the store lost contact with the relays': 'try again in a minute',
  'you have no access to this store': 'ask whoever runs it for access',
  'your access ended': 'ask whoever runs it if that was not meant'
}))

export const forGuest = (reason) => (NEXT.has(reason) ? reason + ': ' + NEXT.get(reason) : reason)
