import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proxyHeaderName, sourceOf } from './webhook.js'
import { botWorld, call } from './fixtures.mjs'

const slow = { timeout: 60000 }
const from = (value) => ({ headers: { 'x-forwarded-for': value } })

async function fiveWrong(url, token, headers) {
  for (let i = 0; i < 5; i++) assert.equal((await call(url.replace(token, 'f'.repeat(64)), { headers: headers(i) })).status, 404)
}

test('bot-proxy-off: without the option a forged address header changes nothing', slow, async (t) => {
  const w = await botWorld(t)
  await w.pair()
  const { url, token } = w.revealed[0]
  await fiveWrong(url, token, (i) => ({ 'x-forwarded-for': '203.0.113.' + i }))
  assert.equal((await call(url, { headers: { 'x-forwarded-for': '198.51.100.9' } })).status, 0)
})

test('bot-proxy-on: with the option each caller behind the proxy is silenced alone, by the address the proxy added', slow, async (t) => {
  const w = await botWorld(t)
  await w.pair({ extra: { trustProxyHeader: 'X-Forwarded-For' } })
  const { url, token } = w.revealed[0]
  await fiveWrong(url, token, (i) => from('192.0.2.' + i + ', 203.0.113.7').headers)
  assert.equal((await call(url, { headers: from('203.0.113.7').headers })).status, 0)
  assert.equal((await call(url, { headers: from('203.0.113.7, 203.0.113.8').headers })).status, 200)
})

test('bot-proxy-value: a header that names no address counts as the connection it came on', () => {
  const req = (value) => ({ headers: value === undefined ? {} : { 'x-real-ip': value }, socket: { remoteAddress: '127.0.0.1' } })
  for (const value of [undefined, '', 'someone', '203.0.113.7, ', '203.0.113.7:4000', 'a'.repeat(5000)]) assert.equal(sourceOf(req(value), 'x-real-ip'), '127.0.0.1', String(value).slice(0, 30))
  assert.equal(sourceOf(req('2001:db8::1'), 'x-real-ip'), '2001:db8::1')
})

test('bot-proxy-name: the option takes one header name', () => {
  assert.equal(proxyHeaderName(undefined), null)
  assert.equal(proxyHeaderName('CF-Connecting-IP'), 'cf-connecting-ip')
  for (const name of ['', 'a b', 'x:y', 'x'.repeat(65)]) assert.throws(() => proxyHeaderName(name), /one header/)
})
