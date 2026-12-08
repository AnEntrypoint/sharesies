import fs from 'node:fs'

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

export const RUN_COMMAND = 'npx github:AnEntrypoint/sharesies#v' + VERSION

export const HINT_COMMAND = 'npx -y https://github.com/AnEntrypoint/sharesies/releases/download/v' + VERSION + '/sharesies-' + VERSION + '.tgz'
