import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPersonalities } from '../web/personality.js'
import { demoOffice } from '../web/demo.js'

test('all twenty seats have their own voice and rotate through different reactions', () => {
  const cast = createPersonalities()
  const workers = demoOffice(20).agents.slice(0, 20)
  assert.equal(new Set(workers.map((a) => cast.style('demo', a))).size, 20)
  const dialogue = workers.map((a) => Array.from({ length: 68 }, () => cast.react('demo', a)))
  for (const responses of dialogue) assert.equal(new Set(responses).size, 68)
  for (let i = 0; i < 68; i++) assert.equal(new Set(dialogue.map((list) => list[i])).size, 20)
})

test('reactions follow the worker between seats, with isolated Live and Demo state', () => {
  const a = demoOffice().agents[0]
  const cast = createPersonalities()
  const base = cast.style('live', a)
  const first = cast.react('live', a)
  const moved = { ...a, seat: 10, name: 'Updated' }
  assert.notEqual(cast.react('live', moved), first)
  assert.match(cast.style('live', moved), /2 times/)
  assert.doesNotMatch(cast.style('demo', a), /times/)
  assert.notEqual(cast.greet('live', a), cast.greet('live', moved))
  cast.clear('live')
  assert.equal(cast.style('live', moved), base)
})

test('Ellis has his own ten reactions, isolated from the roster and the other mode', () => {
  const cast = createPersonalities()
  const ellis = { key: '__manager', name: 'Ellis' }
  const first = Array.from({ length: 10 }, () => cast.react('live', ellis))
  assert.equal(new Set(first).size, 10)
  assert.match(first[0], /clipboard/)
  assert.equal(cast.react('demo', ellis), first[0])
  cast.clear('demo')
  assert.equal(cast.react('demo', ellis), first[0])
})
