import fs from 'node:fs'

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

export const RUN_COMMAND = 'npx github:AnEntrypoint/sharesies#v' + VERSION
