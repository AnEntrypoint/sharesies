import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from '../sharesies.mjs'

const guide = readFileSync(new URL('../docs/guide.md', import.meta.url), 'utf8')

test('guide-flags: every flag the user guide names is one the command accepts', () => {
  const flags = [...new Set(guide.match(/(?<![\w-])--[a-z][a-z-]*/g))]
  assert.ok(flags.length > 15)
  for (const flag of flags) assert.doesNotThrow(() => parseArgs([flag, flag === '--invite' ? 'a' : '1h']), flag + ' is not a flag of the command')
})
