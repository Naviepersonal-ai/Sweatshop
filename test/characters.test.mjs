import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createPeople } from '../web/characters.js'

function fixture() {
  const scene = new THREE.Scene()
  const desks = Array.from({ length: 20 }, (_, i) => ({
    x: ((i % 5) - 2) * 3.6,
    z: (Math.floor(i / 5) - 1.5) * 3.6,
    chair: { position: new THREE.Vector3(0, 0, 0.94) },
  }))
  const workers = createPeople(scene, { desks })
  const people = Array.from({ length: 20 }, (_, seat) => ({
    key: 'worker-' + seat,
    name: 'Worker ' + seat,
    seat,
    room: 'codex:session',
    look: seat % 8,
    color: '#568fad',
    state: 'editing',
  }))
  const model = (seat) => scene.getObjectByName('Desk ' + (seat + 1)).getObjectByName('Employee')
  const update = (t, staff) => {
    workers.update(t, 1 / 30, staff)
    scene.updateMatrixWorld(true)
  }
  return { scene, workers, desks, people, model, update }
}
const point = (bone, x, y, z) => bone.localToWorld(new THREE.Vector3(x, y, z))

test('twenty articulated desk models use one shared material, eight looks and stable seat targets', () => {
  const { scene, workers, people, model, update } = fixture()
  update(0, people)
  const models = people.map((a) => model(a.seat))
  assert.equal(new Set(models.map((m) => m.material)).size, 1)
  assert.ok(models.every((m, i) => m.isSkinnedMesh && m.parent.userData.seat === i))
  assert.ok(models.every((m) => m.skeleton.bones.length === 16))
  assert.equal(new Set(models.map((m) => m.geometry.attributes.position.count)).size, 8)
  assert.ok(models.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0) < 80000)
  let disposed = 0
  for (const m of models) m.geometry.addEventListener('dispose', () => disposed++)
  update(0.1, people)
  assert.equal(model(0), models[0])
  const replacement = { ...people[1], seat: 31, color: '#feb894' }
  update(0.2, [replacement])
  assert.ok(model(11).parent.userData.seat === 11)
  assert.equal(disposed, 20)
  workers.dispose()
  workers.dispose()
  assert.equal(scene.children.length, 0)
})

test('arrivals follow the aisles and settle with grounded shoes and retracted chairs', () => {
  const { workers, people, desks, model, update } = fixture()
  update(0, [])
  let rolling = false
  let floor = Infinity
  for (let frame = 0; frame <= 330; frame += 2) {
    update(frame / 30, people)
    for (const a of people) {
      const m = model(a.seat),
        p = m.parent.position,
        d = desks[a.seat]
      const aligned = Math.abs(p.x - (d.x - 1.73)) < 1e-6
      if (!aligned) assert.ok(p.z >= d.z + 0.939 && p.z <= d.z + 1.541)
      for (const o of desks)
        assert.ok(
          Math.abs(o.x - p.x) > 1.36 || Math.abs(o.z - p.z) > 0.81,
          'straight path through a desk'
        )
      if (d.chair.position.z > 0.945 && d.chair.position.z < 1.53) rolling = true
      if (a.seat === 0) {
        for (const side of ['L', 'R']) {
          const shoe = m.skeleton.getBoneByName('ankle' + side)
          for (const edge of [-0.19, 0.066]) floor = Math.min(floor, point(shoe, 0, -0.079, edge).y)
        }
      }
    }
  }
  assert.ok(rolling)
  assert.ok(floor > -0.003 && floor < 0.01, 'sole clearance ' + floor)
  for (const a of people) {
    const p = model(a.seat).parent.position,
      d = desks[a.seat]
    assert.equal(d.chair.position.z, 0.94)
    assert.equal(p.x, d.x)
    assert.equal(p.z, d.z + 0.94)
    assert.ok(Math.abs(model(a.seat).skeleton.getBoneByName('pelvis').position.y - 0.581) < 0.004)
  }
  workers.dispose()
})

test('typing stays at keyboard height and approval raises a hand without replacing the model', () => {
  const { workers, people, desks, model, update } = fixture()
  const a = people[0],
    d = desks[0]
  update(0, [a])
  const worker = model(0)
  const left = worker.skeleton.getBoneByName('wristL')
  const right = worker.skeleton.getBoneByName('wristR')
  const heights = []
  for (let i = 1; i <= 90; i++) {
    update(i / 30, [a])
    for (const hand of [left, right]) {
      const palm = point(hand, 0, -0.105, 0.035)
      assert.ok(palm.y > 0.814 && palm.y < 0.899, 'hand height ' + palm.y)
      assert.ok(Math.abs(palm.z - d.z - 0.27) < 0.095)
      assert.ok(Math.abs(palm.x - d.x) < 0.26)
      heights.push(palm.y)
    }
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.016)
  a.state = 'approval'
  for (let i = 91; i <= 140; i++) update(i / 30, [a])
  assert.equal(model(0), worker)
  assert.ok(point(left, 0, 0, 0).y > 1.25)
  for (const state of [
    'stopped',
    'completed',
    'failed',
    'disconnected',
    'unknown',
    'waiting',
    'running',
    'testing',
    'starting',
  ]) {
    a.state = state
    update(6, [a])
    for (const bone of worker.skeleton.bones) assert.ok(bone.matrixWorld.elements.every(Number.isFinite))
  }
  workers.dispose()
})

test('removing a mid-arrival agent restores their chair without disturbing a neighbor', () => {
  const { desks, workers, people, model, update } = fixture()
  update(0, [people[1]])
  const neighbor = model(1)
  update(0.1, people.slice(0, 2))
  assert.equal(desks[0].chair.position.z, 0.94)
  update(7.3, people.slice(0, 2))
  assert.equal(desks[0].chair.position.z, 1.54)
  update(7.4, [people[1]])
  assert.equal(desks[0].chair.position.z, 0.94)
  assert.equal(neighbor, model(1))
  workers.dispose()
})
