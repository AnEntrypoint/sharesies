import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FRAME, MAX_INPUT_BYTES, chunkInput, decodeFrame } from './rtc-protocol.js'

test('short-frame: truncated or non binary frames decode to null instead of throwing', () => {
  assert.equal(decodeFrame(new Uint8Array([FRAME.RESIZE])), null)
  assert.equal(decodeFrame(new Uint8Array([FRAME.EXIT, 1])), null)
  assert.equal(decodeFrame('text frame'), null)
})

test('short-frame: a view into a larger buffer decodes only its own bytes', () => {
  const backing = new Uint8Array([9, 9, FRAME.STDIN, 65, 9])
  const frame = decodeFrame(backing.subarray(2, 4))
  assert.equal(frame.type, FRAME.STDIN)
  assert.deepEqual(Array.from(frame.payload), [65])
})

test('input is split into chunks the host accepts', () => {
  const chunks = chunkInput(new Uint8Array(MAX_INPUT_BYTES * 2 + 3))
  assert.deepEqual(chunks.map((c) => c.length), [MAX_INPUT_BYTES, MAX_INPUT_BYTES, 3])
})
