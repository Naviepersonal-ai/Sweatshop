import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { fitOverview, movePlayer, nearestSeat } from '../web/view3d.js'
import { buildWorld } from '../web/world.js'

test('3D movement cannot cross partitions, clips to the room and slides along edges', () => {
  const wall = { minX: -0.03, maxX: 0.03, minZ: -4, maxZ: 4 }
  const player = { x: -2, z: -1 }
  movePlayer(player, 5, 2, [wall])
  assert.ok(player.x < -0.26 && player.x > -0.42)
  assert.ok(Math.abs(player.z - 1) < 1e-9)
  movePlayer(player, -50, -50, [])
  assert.deepEqual(player, { x: -13.74, z: -9.74 })
  movePlayer(player, 50, 50, [])
  assert.deepEqual(player, { x: 13.74, z: 9.74 })
})

test('all twenty physical desks have a reachable approach from the lobby', (t) => {
  const world = buildWorld(new THREE.Scene())
  t.after(() => world.dispose())
  const occupied = new Set(world.desks.map((_, seat) => seat))
  const fp = { x: 0, z: 8.35 }
  assert.equal(nearestSeat(fp, world.desks, new Set()), null)
  movePlayer(fp, 0, -10, world.colliders)
  assert.ok(fp.z > 6.9 && fp.z < 7.3, 'chair blocks the path')
  assert.equal(nearestSeat(fp, world.desks, occupied), 17)
  // Walk through an aisle, then approach from behind the chair.
  for (const [i, desk] of world.desks.entries()) {
    const p = { x: 0, z: 8.35 }
    const aisle = desk.x + (desk.x > 0 ? -1.8 : 1.8)
    movePlayer(p, 0, -0.85, world.colliders)
    movePlayer(p, aisle, 0, world.colliders)
    assert.ok(Math.abs(p.x - aisle) < 1e-5, 'free lobby path to ' + i)
    const stop = desk.z + 2.08
    movePlayer(p, 0, stop - p.z, world.colliders)
    assert.ok(Math.abs(p.z - stop) < 1e-5, 'free aisle path to ' + i)
    movePlayer(p, desk.x - p.x, 0, world.colliders)
    assert.equal(nearestSeat(p, world.desks, occupied), i, 'proximity for ' + i)
    assert.equal(nearestSeat(p, world.desks, new Set([i])), i, 'isolated worker ' + i)
  }
})

test('management camera frames the office on wide, narrow, and rotated views', () => {
  for (const aspect of [0.6, 1, 1.5, 2.4])
    for (const yaw of [-0.9, 0, 0.2618, 0.9])
      for (const tilt of [0.47, 0.802, 1.26]) {
        const d = fitOverview({ yaw, tilt }, aspect)
        const camera = new THREE.PerspectiveCamera(20, aspect, 0.035, d + 80)
        camera.quaternion.setFromEuler(new THREE.Euler(-tilt, yaw, 0, 'YXZ'))
        camera.position.set(0, 0, d).applyQuaternion(camera.quaternion)
        camera.position.y += 1.3
        camera.updateMatrixWorld()
        for (const x of [-14, 14])
          for (const z of [-10, 10])
            for (const y of [0, 3.6]) {
              const p = new THREE.Vector3(x, y, z).project(camera)
              assert.ok(
                Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1,
                'visible room corner'
              )
            }
      }
})
