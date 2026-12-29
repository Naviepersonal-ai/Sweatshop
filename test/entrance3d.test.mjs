import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { createEntrance, throughDoor } from '../web/entrance3d.js'
import { buildWorld } from '../web/world.js'
import { createPeople } from '../web/characters.js'
import { createGear3D } from '../web/props3d.js'
import { createPatrol } from '../web/patrol.js'

function setup(t) {
  const scene = new THREE.Scene()
  const world = buildWorld(scene)
  const staff = world.desks.map((_, seat) => ({
    key: 'worker' + seat,
    name: 'Worker ' + seat,
    room: 'a',
    seat,
    look: seat % 8,
    color: '#956ae1',
    state: 'editing',
  }))
  const fp = { x: 0, z: 8.35, yaw: 0, tilt: 0 }
  const events = []
  const visits = createEntrance(world, fp, {
    officeEntered: () => events.push('arrived'),
    officeCancelled: () => events.push('cancelled'),
  })
  visits.sync('a', staff)
  t.after(() => world.dispose())
  return { scene, world, staff, fp, events, visits }
}

test('royal doorway is clickable from the floor and triggers once per physical crossing', (t) => {
  const { scene, world, fp, visits, events } = setup(t)
  scene.updateMatrixWorld()
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 1.6, -7), new THREE.Vector3(0, 0, -1))
  const hit = ray.intersectObject(world.doorway, true)[0]
  assert.equal(world.doorway.userData.area, 'throne')
  assert.ok(hit.point.z < -10, 'sightline through the arch to a furnished room')
  fp.z = -9.54
  fp.x = 3
  visits.crossed()
  assert.equal(events.length, 0)
  fp.x = 0
  visits.crossed()
  visits.crossed()
  assert.deepEqual(events, ['arrived'])
  assert.ok(visits.leave())
  for (let i = 0; i < 50; i++) visits.step(0.05)
  assert.ok(!throughDoor(fp))
  assert.equal(visits.busy(), false)
})

test('all twenty guests walk to the office and back with the player without crossing desks', (t) => {
  const { world, staff, visits, fp, events } = setup(t)
  for (const a of staff) {
    fp.x = 0
    fp.z = 8.35
    assert.equal(visits.enter(a.seat), true)
    const d = world.desks[a.seat]
    let last = visits.guest().z
    let frames = 0
    while (!events.length && frames++ < 240) {
      visits.step(1 / 60)
      const g = visits.guest()
      assert.equal(g.key, a.key)
      assert.ok(Math.abs(last - g.z) < 0.2)
      last = g.z
      for (const pos of [fp, g]) {
        for (const desk of world.desks) {
          assert.ok(
            Math.abs(desk.x - pos.x) > 1.26 || Math.abs(desk.z - pos.z) > 0.7,
            'desk clearance ' + a.seat
          )
        }
      }
    }
    assert.ok(frames < 240)
    assert.deepEqual(events.splice(0), ['arrived'])
    assert.ok(throughDoor(fp) && throughDoor(visits.guest()))
    assert.equal(visits.leave(), true)
    let guest
    for (let i = 0; i < 240; i++) {
      guest = visits.guest() || guest
      visits.step(1 / 60)
    }
    assert.ok(Math.hypot(guest.x - d.x, guest.z - d.z - 0.94) < 0.001)
    assert.ok(!throughDoor(fp))
    assert.equal(visits.busy(), false)
  }
})

test('office walk cancels on request, room change or reassignment without stale arrivals', (t) => {
  const { staff, visits, events } = setup(t)
  assert.equal(visits.enter(25), false)
  for (const action of [
    () => visits.cancel(),
    () => visits.sync('b', staff),
    () => visits.sync('a', staff.slice(1)),
  ]) {
    visits.sync('a', staff)
    assert.ok(visits.enter(0))
    visits.step(0.21)
    action()
    for (let i = 0; i < 90; i++) visits.step(0.05)
    assert.deepEqual(events.splice(0), ['cancelled'])
    assert.equal(visits.guest(), null)
    assert.equal(visits.busy(), false)
  }
})

test('Ellis hits only the requested sleeve, wrist cuffs are reversible and firing clears the desk', (t) => {
  const { scene, world, staff } = setup(t)
  const target = staff[16],
    hits = []
  const camera = new THREE.PerspectiveCamera(68, 1.5, 0.035, 400)
  camera.position.set(0, 12, 14)
  const patrol = createPatrol((i, key) => gear.managerSwing(i, key))
  const people = createPeople(scene, world, patrol)
  const gear = createGear3D(scene, people, { managerImpact: (i, key) => hits.push([i, key]) })
  t.after(() => {
    gear.dispose()
    people.dispose()
  })
  const agents = [target]
  const order = { key: target.key, id: 1, paused: true }
  patrol.update('a', agents, order)
  gear.sync({}, 'a', agents)
  target.cuffed = true
  for (let i = 0; i < 65; i++) {
    patrol.step(0.02)
    people.update(0.02 * i, 0.02, agents, null, camera)
    gear.draw({ dt: 0.02, t: 0.02 * i, camera, first: false, fp: { x: 0, z: 8, yaw: 0 } })
    if (i === 18) {
      const cord = scene.getObjectByName('Manager cord')
      const last = new THREE.Matrix4(),
        point = new THREE.Vector3()
      cord.getMatrixAt(cord.count - 1, last)
      assert.ok(people.sleeve(target.key, point))
      assert.ok(new THREE.Vector3(0, 0.5, 0).applyMatrix4(last).distanceTo(point) < 0.006)
    }
  }
  assert.deepEqual(hits, [[16, target.key]])
  assert.equal(scene.getObjectByName('Wrist cuffs').visible, true)
  target.cuffed = false
  target.slacking = true
  people.update(2, 0.02, agents, null, camera)
  assert.equal(scene.getObjectByName('Wrist cuffs').visible, false)
  assert.ok(scene.getObjectByName('Employee').getObjectByName('eyes').scale.y < 0.1)
  target.dismissed = true
  people.update(3, 0.02, agents, null, camera)
  world.update(3, 0.02, agents, camera)
  assert.equal(people.sleeve(target.key, new THREE.Vector3()), false)
  assert.equal(world.desks[target.seat].monitor.userData.state, null)
  assert.equal(target.state, 'editing')
})
