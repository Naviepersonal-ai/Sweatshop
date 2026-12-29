import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFollower, passable, route } from '../web/office2d.js'
import { desks, officeDoor, staffDesks } from '../web/studio.js'

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const rest = (mia) => {
  for (let i = 0; i < 30; i++) mia.step(0.05)
  assert.equal(mia.walking, false)
}

test('Mia trails the player around every row and the entrance without crossing a desk', () => {
  const player = { x: 596, y: 681, dir: 1 }
  const mia = createFollower(player)
  const stops = [
    ...desks.map(({ x, y }) => ({ x, y: y + 60 })),
    ...staffDesks.map(({ x, y }) => ({ x, y: y + 33 })),
    { x: 970, y: officeDoor.y },
  ]
  for (const stop of stops) {
    for (const position of route(player, stop)) {
      const before = { x: mia.x, y: mia.y }
      Object.assign(player, position)
      mia.step(1 / 32)
      assert.ok(passable(mia.x, mia.y))
      assert.ok(distance(mia, before) <= 12, 'no teleporting on corners')
      assert.ok(distance(mia, player) < 105)
      assert.equal(player.x, position.x)
      assert.equal(player.y, position.y)
    }
    rest(mia)
    assert.ok(distance(mia, player) >= 44)
  }
})

test('Mia steps aside on a reversal and uses open space even between a planter and a desk', () => {
  for (const [x, y] of [
    [596, 681],
    [124, 570],
    [916, 582],
    [897, 195],
  ]) {
    const player = { x, y, dir: 1 }
    const mia = createFollower(player)
    assert.ok(distance(mia, player) > 35)
    assert.ok(passable(mia.x, mia.y))
    const goal = { x: mia.x, y: mia.y }
    for (let i = 1; i <= 10; i++) {
      player.x = x + ((goal.x - x) * i) / 10
      player.y = y + ((goal.y - y) * i) / 10
      mia.step(0.035)
    }
    rest(mia)
    assert.ok(passable(mia.x, mia.y))
    assert.ok(distance(mia, player) > 35)
  }
})
