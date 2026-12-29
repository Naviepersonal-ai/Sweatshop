import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deskAddress } from '../web/desk-address.js'
test('The desk accepts HTTPS addresses, bare domains and Google searches', () => {
  assert.equal(deskAddress('   example.com/test?q=a#top  '), 'https://example.com/test?q=a#top')
  assert.equal(deskAddress('HTTPS://en.wikipedia.org/'), 'https://en.wikipedia.org/')
  assert.equal(deskAddress('hello & world?'), 'https://www.google.com/search?q=hello%20%26%20world%3F')
  assert.equal(deskAddress('games'), 'https://www.google.com/search?q=games')
})
test('Address bar rejects credentials, unsupported schemes and local destinations without searching', () => {
  for (const s of [
    '',
    'file:///tmp/x',
    'data:text/html,hi',
    'https://me:s@host.com',
    'user@host.co',
    'http://example.com',
    'javascript:alert(1)',
    './dir',
    '/Users/name',
    'localhost:1234',
    'https://127.1',
    'https://[::1]',
    'https://local',
    'https://machine.local',
    'https://internal.lan./',
    'https://example.com:85',
    'a'.repeat(2049),
  ])
    assert.equal(deskAddress(s), null, s)
})
