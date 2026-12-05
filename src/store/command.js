import { nip19 } from 'nostr-tools'
import { requireConfinement } from '../confined.js'
import { serviceCommand } from '../service.js'
import { requireNodeDatachannelBinary } from '../native.js'
import { runStore } from './run.js'
import { loadStore, storeFile } from './settings.js'
import { openDisk } from './disk.js'

const HEX64 = /^[0-9a-f]{64}$/
const USAGE = 'store takes options only, or: service | system-service | list | add <file> | remove <hash> | release <hash> | approve <npub>; to share a program named store use --app store'

function pubkeyOf(text) {
  if (HEX64.test(text)) return text
  const read = nip19.decode(text)
  if (read.type !== 'npub') throw new Error('give the npub of the person')
  return read.data
}

const when = (at) => new Date(at).toISOString().slice(0, 16).replace('T', ' ')

const ACTIONS = {
  list(disk, none, print) {
    const index = disk.index()
    for (const [hash, f] of Object.entries(index.files)) print(hash + '  ' + f.size + ' bytes  from ' + (f.by === 'host' ? 'this computer' : nip19.npubEncode(f.by)) + '  ' + when(f.at) + (f.held ? '  held: not served until released' : '') + (f.orphanedAt ? '  no record names it since ' + when(f.orphanedAt) : ''))
    for (const pubkey of index.waiting) print('waiting for approval: ' + nip19.npubEncode(pubkey))
    print(Object.keys(index.files).length + ' files, ' + disk.used() + ' bytes')
  },
  add(disk, file, print) {
    const added = disk.add(file)
    print('kept ' + added.hash + ' (' + added.size + ' bytes); it is served once a file record in a granted channel names it')
  },
  remove(disk, hash, print) {
    const gone = disk.remove(hash, { refuse: true })
    print((gone ? 'deleted' : 'not held') + '; this store refuses those bytes from now on')
  },
  release(disk, hash, print) {
    if (!disk.release(hash)) throw new Error('no such file is held: see the hashes with sharesies store list')
    print('released')
  },
  approve(disk, who, print) {
    disk.approve(pubkeyOf(who))
    print('approved')
  }
}

export async function storeCommand(args, { print = (line) => console.log(line) } = {}) {
  const [, action, subject, ...rest] = args.positionals
  if (['service', 'system-service'].includes(action) && subject === undefined) {
    if (action === 'system-service') await requireNodeDatachannelBinary()
    serviceCommand('store', args, { system: action === 'system-service' })
    return null
  }
  if (action !== undefined) {
    const run = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null
    if (!run || rest.length || (action === 'list') !== (subject === undefined)) throw new Error(USAGE)
    const saved = loadStore(storeFile(args.storeFile))
    if (!saved) throw new Error('no store yet at ' + storeFile(args.storeFile) + ': make a code in Zellous and run: sharesies store --pair <code> --name "<name>", or name its file with --store-file')
    run(openDisk(saved.dir), subject, print)
    return null
  }
  requireConfinement()
  const running = await runStore(args)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => running.stop().then(() => process.exit(0)))
  setInterval(() => {}, 60000)
  return running
}
