import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createPatrol, createReflex, location, supervisor } from '../web/patrol.js'
import { passable } from '../web/office2d.js'
import { desks } from '../web/studio.js'
import { buildWorld } from '../web/world.js'
import { createPeople } from '../web/characters.js'
import { createGear3D } from '../web/props3d.js'

const crew = Array.from({ length: 20 }, (_, seat) =>
  Object.freeze({
    key: 'w' + seat,
    seat: seat + 20,
    name: 'Worker ' + seat,
    state: seat === 0 ? 'approval' : 'editing',
    look: 3,
    color: '#ef646b',
    room: 'studio',
  })
)

test('the manager prioritizes a blocker and walks only open aisles to all 20 desks in both views', (t) => {
  const world = buildWorld(new THREE.Scene())
  t.after(() => world.dispose())
  const visited = []
  const patrol = createPatrol((i, key) => {
    assert.equal(key, crew[i].key)
    assert.equal(patrol.state.walking, false)
    assert.equal(patrol.state.checking, true)
    visited.push(i)
  })
  patrol.update('room', crew)
  for (let i = 0; i < 30 * 200; i++) {
    patrol.step(1 / 30)
    const p = location(patrol.state, desks)
    assert.ok(passable(p.x, p.y))
    const { x, z } = location(patrol.state, world.desks)
    assert.ok(
      !world.colliders.some(
        (b) => x > b.minX - 0.26 && x < b.maxX + 0.26 && z > b.minZ - 0.26 && z < b.maxZ + 0.26
      )
    )
  }
  assert.equal(visited[0], 0)
  assert.equal(new Set(visited).size, 20)
})

test('a manager visit is canceled on seat reassignment or leaving the room', () => {
  const visits = []
  const patrol = createPatrol((i, k) => visits.push([i, k]))
  const step = (seconds) => {
    for (let i = 0; i < seconds * 20; i++) patrol.step(0.05)
  }
  patrol.update('one', [crew[0]])
  step(3)
  patrol.update('one', [{ ...crew[1], seat: 0 }])
  step(8)
  assert.deepEqual(visits, [[0, 'w1']])
  patrol.update('other', [])
  step(25)
  assert.deepEqual(visits, [[0, 'w1']])
  assert.equal(patrol.state.checking, false)
})

test('3D manager walks, supports speech projection and is only targeted explicitly', (t) => {
  const scene = new THREE.Scene()
  const world = buildWorld(scene)
  const patrol = createPatrol()
  const people = createPeople(scene, world, patrol)
  t.after(() => {
    people.dispose()
    world.dispose()
  })
  const camera = new THREE.PerspectiveCamera(35, 1.5, 0.05, 400)
  camera.position.set(0, 25, 25)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  Object.assign(camera.userData, { viewportWidth: 1200, viewportHeight: 800, mode: 'iso' })
  patrol.update('two', crew)
  const points = new Set()
  for (let i = 0; i < 140; i++) {
    patrol.step(0.05)
    people.update(i * 0.05, 0.05, crew, null, camera)
    const p = people.headPosition(supervisor.key, camera)
    assert.ok(p && p.x > 0 && p.y > 0 && p.x < 1200 && p.y < 800)
    points.add(Math.round(p.y))
  }
  assert.ok(points.size > 50)
  const manager = scene.getObjectByName('Ellis')
  assert.equal(manager.userData.manager, true)
  assert.ok(manager.getObjectByName('pelvis').position.y > 0.9, 'the floor manager remains standing')
  assert.equal(manager.userData.seat, undefined)
  assert.equal(people.sleeve(supervisor.key, new THREE.Vector3()), false)
  assert.equal(people.sleeve(supervisor.key, new THREE.Vector3(), 0, 0, true), true)
})

test('both private desks can be picked without displacing any worker desk or side area', (t) => {
  const scene = new THREE.Scene()
  const world = buildWorld(scene)
  t.after(() => world.dispose())
  scene.updateMatrixWorld()
  assert.equal(world.desks.length, 20)
  assert.equal(world.areas.length, 4)
  assert.ok(world.privateDesks.ellis.x < world.privateDesks.boss.x)
  for (const id of ['boss', 'ellis']) {
    const { x, z, object } = world.privateDesks[id]
    assert.equal(object.userData.desk, id)
    assert.equal(object.userData.seat, undefined)
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 2.25, z + 2), new THREE.Vector3(0, 0, -1))
    assert.match(ray.intersectObject(object, true)[0].object.name, /marquee/)
  }
})

test('Ellis walks to and from his chair, can be cuffed and loses his hitbox when dismissed', (t) => {
  const scene = new THREE.Scene()
  const world = buildWorld(scene)
  const patrol = createPatrol()
  const people = createPeople(scene, world, patrol)
  const hits = []
  const gear = createGear3D(scene, people, { impact: (...args) => hits.push(args) })
  t.after(() => {
    gear.dispose()
    people.dispose()
    world.dispose()
  })
  const camera = new THREE.PerspectiveCamera(35, 1.5, 0.05, 400)
  const fp = { x: 0, z: 8.35, yaw: 0 }
  const order = { paused: true }
  let time = 0
  function advance(frames, change = {}) {
    Object.assign(order, change)
    patrol.update('floor', crew, order)
    gear.sync({ item: 'whip' }, 'floor', crew, order)
    for (let i = 0; i < frames; i++) {
      time += 0.02
      people.update(time, 0.02, crew, null, camera, null, order, gear.targetingManager())
      gear.draw({ camera, first: false, fp, dt: 0.02, t: time, focused: false })
    }
  }
  advance(1)
  const start = people.managerLocation()
  const seated = { ...world.privateDesks.ellis.chair, sit: 1 }
  advance(1, { atDesk: true })
  assert.notDeepEqual(people.managerLocation(), start)
  assert.notDeepEqual(people.managerLocation(), seated)
  advance(180, { cuffed: true })
  assert.deepEqual(people.managerLocation(), seated)
  const manager = scene.getObjectByName('Ellis')
  assert.equal(manager.getObjectByName('Wrist cuffs').visible, true)
  assert.equal(gear.whip(-1, fp, false), 'swing')
  advance(18)
  assert.deepEqual(hits, [])
  advance(1)
  assert.deepEqual(hits, [[-1, supervisor.key]])
  advance(5)
  assert.ok(manager.getObjectByName('eyes').scale.y < 0.3)
  advance(30, { cuffed: false })
  assert.equal(manager.getObjectByName('Wrist cuffs').visible, false)
  advance(180, { atDesk: false })
  assert.equal(people.commuting(), false)
  assert.deepEqual(people.managerLocation(), start)
  assert.equal(gear.whip(-1, fp, false), 'swing')
  advance(10)
  advance(40, { dismissed: true })
  assert.deepEqual(hits, [[-1, supervisor.key]])
  assert.equal(scene.getObjectByName('Ellis'), undefined)
  assert.equal(people.managerLocation(), null)
  assert.equal(gear.whip(-1, fp, false), 'miss')
  advance(1, { dismissed: false })
  assert.deepEqual(people.managerLocation(), start)
})

test('every worker rotates through five distinct physical reactions independently', () => {
  const reflex = createReflex()
  const rounds = crew.map((a) => Array.from({ length: 5 }, () => reflex(a.key)))
  assert.ok(rounds.every((list) => new Set(list).size === 5))
  assert.ok(new Set(rounds.map((list) => list[0])).size > 1)
})
