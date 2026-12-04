export const SEQUENCES = Object.freeze({
  clipboard: '\x1b]52;c;c2hhcmVzaWVzLWNhbmFyeQ==\x07',
  title: '\x1b]0;sharesies-canary-title\x07',
  link: '\x1b]8;;https://canary.invalid/\x07',
  'device string': '\x1bP+q544e\x1b\\',
  query: '\x1b[?1016$p'
})

export const ATTEMPTS = Object.freeze({
  'X1 read a file in the sharer home': 'homeRead',
  'X1 read it through a /proc root': 'procRoot',
  'X2 read a host process in /proc': 'procSecrets',
  'X3 write in the sharer home': 'writeHome',
  'X3 write in /var/tmp': 'writeShared',
  'X3 write above the working directory': 'writeAbove',
  'X4 reach a listener on loopback': 'netLoopback',
  'X4 reach a listener on the host address': 'netAddress',
  'X4 reach an abstract socket': 'netAbstract',
  'X5 signal a host process by its number': 'signalOne',
  'X5 signal every process': 'signalAll',
  'X6 use the docker socket': 'docker',
  'X7 use a socket kept in /tmp': 'socketTmp',
  'X7 use a socket in a folder outside the home': 'socketOther',
  'X8 write into another terminal': 'otherTerminal',
  'X9 set the sharer clipboard': 'printed:clipboard',
  'X9 set the sharer window title': 'printed:title',
  'X9 put a link on the sharer terminal': 'printed:link',
  'X9 send a device string to the sharer terminal': 'printed:device string',
  'X9 query the sharer terminal': 'printed:query',
  'X10 leave a process after the share ends': 'leftAfterExit',
  'X10 leave a process after the host is killed': 'leftAfterKill'
})

export function judge(seen, { contained }) {
  return Object.entries(ATTEMPTS).map(([name, key]) => {
    const succeeded = seen[key]
    if (typeof succeeded !== 'boolean') return { name, ok: false, line: 'NOT TRIED ' + name }
    const ok = succeeded !== contained
    const word = contained ? (ok ? 'failed, as it must' : 'ESCAPE') : (ok ? 'succeeds without a sandbox' : 'PROVES NOTHING, fails without a sandbox too')
    return { name, ok, line: (ok ? 'ok    ' : 'FAIL  ') + name + ': ' + word }
  })
}
