import test from 'node:test'
import assert from 'node:assert/strict'
import { breakBook } from '../web/breaks.js'
import { preferenceId } from '../web/preferences.js'

const duty = { auto: true }
const worker = (state, key = 'claude:session:child', startedAt = 1) => ({
  key,
  name: 'Sample',
  state,
  startedAt,
  lastAt: 1000,
})

test('one immediate contact per Lounge record, independent of rooms, floors and painted state', () => {
  const records = [
    'completed',
    'stopped',
    'waiting',
    'working',
    'approval',
    'failed',
    'unknown',
    'disconnected',
  ].map((s, i) => Object.freeze({ ...worker(s, 'room' + i + ':employee'), seat: 20 * i + 1 }))
  const rounds = breakBook()
  const targets = rounds.observe(records, duty)
  assert.deepEqual(
    targets.map((t) => t.key),
    records.slice(0, 2).map((a) => a.key)
  )
  assert.equal(rounds.observe(records, duty).length, 0)
  assert.deepEqual(rounds.contact(targets), records.slice(0, 2))
  assert.equal(rounds.contact(targets).length, 0)
  assert.equal(rounds.status(records[0].key), '1 / 1')
  assert.equal(
    rounds.observe(
      records.map((w) => ({ ...w, name: 'New name', lastAt: 2000 })),
      duty
    ).length,
    0
  )
})

test('overlapping terminal reports, closed tabs, mode switches and restart preserve a single break', () => {
  let saved
  const rounds = breakBook([], (ids) => {
    saved = ids
  })
  const a = worker('completed')
  const targets = rounds.observe([a], duty)
  assert.equal(rounds.observe([{ ...a, state: 'stopped', lastAt: 2000 }], duty).length, 0)
  assert.equal(rounds.contact(targets).length, 1)
  assert.equal(saved.length, 1)
  assert.match(saved[0], /^[a-f0-9]{16}$/)
  rounds.observe([], duty)
  assert.deepEqual(rounds.observe([a], duty), [])
  const restarted = breakBook(saved)
  assert.deepEqual(restarted.observe([a], duty), [])
  // A whole task may have happened between two live scans.
  const next = restarted.observe([{ ...a, startedAt: 2001 }], duty)
  assert.equal(next.length, 1)
  assert.equal(restarted.contact(next).length, 1)
  restarted.observe([{ ...a, state: 'working' }], duty)
  assert.equal(restarted.observe([{ ...a, startedAt: 2001 }], duty).length, 1)
})

test('pause, auto off, cuffs, desk duty and firing revoke wind-ups, then resume exactly once', () => {
  for (const off of [
    { paused: true },
    { auto: false },
    { cuffed: true },
    { atDesk: true },
    { dismissed: true },
  ]) {
    const rounds = breakBook()
    const a = worker('stopped')
    const old = rounds.observe([a], duty)
    assert.equal(rounds.observe([a], { ...duty, ...off }).length, 0)
    const fresh = rounds.observe([a], duty)
    assert.equal(rounds.contact(old).length, 0)
    assert.equal(rounds.contact(fresh).length, 1)
    assert.deepEqual(rounds.observe([a], duty), [])
  }
})
test('withdrawn, dismissed, switched and resumed targets cannot receive a stale swing', () => {
  const book = breakBook()
  const a = worker('stopped')
  const removed = book.observe([a], duty)
  book.observe([], duty)
  assert.deepEqual(book.contact(removed), [])
  const inactive = book.observe([a], duty)
  book.cancel()
  const off = book.observe([a], duty)
  assert.deepEqual(book.contact(inactive), [])
  book.observe([{ ...a, dismissed: true }], duty)
  assert.deepEqual(book.contact(off), [])
  const active = book.observe([a], duty)
  book.observe([worker('working')], duty)
  assert.deepEqual(book.contact(active), [])
  assert.equal(book.observe([a], duty).length, 1)
  assert.notEqual(preferenceId('codex:1'), preferenceId('gemini:1'))
})
