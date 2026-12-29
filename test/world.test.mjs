import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildWorld } from '../web/world.js'

function studio(t) {
  const scene = new THREE.Scene()
  const world = buildWorld(scene)
  scene.updateMatrixWorld()
  t.after(() => world.dispose())
  return { scene, world }
}

test('all monitors align with the keyboard and chair contract and pick their own desks', (t) => {
  const { world } = studio(t)
  assert.equal(world.desks.length, 20)
  for (const [i, d] of world.desks.entries()) {
    assert.equal(d.x, ((i % 5) - 2) * 3.6)
    assert.equal(d.z, (Math.floor(i / 5) - 1.5) * 3.6)
    assert.equal(d.object.userData.seat, i)
    const pos = d.monitor.getWorldPosition(new THREE.Vector3())
    assert.ok(pos.distanceTo(new THREE.Vector3(d.x, 1.185, d.z - 0.2)) < 0.001)
    assert.equal(d.chair.position.z, 0.94)
    const ray = new THREE.Raycaster(
      new THREE.Vector3(d.x, 1.185, d.z + 0.5),
      new THREE.Vector3(0, 0, -1)
    )
    assert.equal(ray.intersectObject(d.object, true)[0].object.uuid, d.monitor.uuid)
  }
})

test('four different room models have working hit geometry and no invalid collisions', (t) => {
  const { world } = studio(t)
  assert.deepEqual(world.areas.map((a) => a.id).sort(), ['break', 'manager', 'meeting', 'server'])
  for (const a of world.areas) {
    assert.equal(a.object.userData.area, a.id)
    const ray = new THREE.Raycaster(new THREE.Vector3(a.x, 5, a.z), new THREE.Vector3(0, -1, 0))
    assert.ok(ray.intersectObject(a.object, true).length > 0)
  }
  assert.ok(world.colliders.every((c) => c.minX < c.maxX && c.minZ < c.maxZ))
  assert.ok(world.colliders.every((c) => c.minX > 0 || c.maxX < 0 || c.minZ > 8.35 || c.maxZ < 8.35))
})

test('monitor states and activity lamps follow only the provided floor, including seat reassignment', (t) => {
  const { scene, world } = studio(t)
  const lamp = scene.getObjectByName('Computer activity lamps')
  const color = () => {
    const c = new THREE.Color()
    lamp.getColorAt(3, c)
    return c.getHex()
  }
  const agent = { seat: 43, key: 'test', name: 'Worker', provider: 'codex', state: 'editing' }
  world.update(0, 0, [agent])
  const active = color()
  assert.equal(world.desks[3].monitor.userData.state, 'editing')
  world.update(0.5, 0.5, [agent])
  assert.notEqual(color(), active)
  agent.state = 'completed'
  world.update(1, 0.5, [agent])
  const done = color()
  world.update(1.5, 0.5, [agent])
  assert.equal(color(), done)
  assert.equal(world.desks[3].monitor.userData.state, 'completed')
  agent.seat = 47
  world.update(2, 0.5, [agent])
  assert.equal(world.desks[3].monitor.userData.state, null)
  assert.equal(world.desks[7].monitor.userData.state, 'completed')
  world.update(2.5, 0.5, [])
  assert.ok(world.desks.every((d) => d.monitor.userData.state === null))
})

test('batched geometry is finite, shared across desks and disposed exactly once', (t) => {
  const { scene, world } = studio(t)
  const resourceCounts = new Map()
  let meshes = 0
  scene.traverse((obj) => {
    if (!obj.isMesh) return
    meshes++
    for (const resource of [obj.geometry, obj.material]) {
      if (resourceCounts.has(resource)) continue
      resourceCounts.set(resource, 0)
      resource.addEventListener('dispose', () =>
        resourceCounts.set(resource, resourceCounts.get(resource) + 1)
      )
    }
    assert.ok(obj.geometry.attributes.position.array.every(Number.isFinite), obj.name)
    assert.ok(obj.geometry.attributes.normal.array.every(Number.isFinite), obj.name)
  })
  assert.ok(meshes < 120)
  assert.equal(world.desks[0].chair.geometry.uuid, world.desks[8].chair.geometry.uuid)
  world.dispose()
  world.dispose()
  assert.equal(scene.children.length, 0)
  for (const [resource, n] of resourceCounts) assert.equal(n, 1, resource.name)
})
