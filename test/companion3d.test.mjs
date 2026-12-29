import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createCompanion3D } from '../web/companion3d.js'
import { createGear3D } from '../web/props3d.js'
import { createPeople } from '../web/characters.js'
import { movePlayer } from '../web/view3d.js'
import { buildWorld } from '../web/world.js'

const distance = (p, q) => Math.hypot(p.x - q.x, p.z - q.z)
const lobby = () => ({ x: 0, z: 8.35, yaw: 0 })

test('Mia follows all twenty approaches around desks, yields on a reversal and waits during turns', (t) => {
  const scene = new THREE.Scene()
  const world = buildWorld(scene)
  t.after(() => world.dispose())
  const camera = new THREE.PerspectiveCamera(68, 1.6, 0.035, 400)
  const move = (p, dx, dz) => movePlayer(p, dx, dz, world.colliders)
  for (const desk of world.desks) {
    const mia = createCompanion3D(scene, move)
    const fp = lobby()
    let prev,
      elapsed = 0
    const frame = (dx = 0, dz = 0) => {
      move(fp, dx, dz)
      camera.position.set(fp.x, 1.66, fp.z)
      mia.draw({ camera, fp, t: (elapsed += 0.03), dt: 0.03 })
      const actor = scene.getObjectByName('Mia')
      const p = actor.position
      if (prev) assert.ok(distance(p, prev) < 0.28, 'continuous walking')
      if (distance(p, fp) <= 0.8) assert.ok(!actor.visible, 'keep the camera clear')
      for (const box of world.colliders) {
        const x = THREE.MathUtils.clamp(p.x, box.minX, box.maxX)
        const z = THREE.MathUtils.clamp(p.z, box.minZ, box.maxZ)
        assert.ok(distance(p, { x, z }) >= 0.2599, 'furniture clearance')
      }
      prev = p.clone()
    }
    const go = (x, z) => {
      const steps = Math.ceil(distance(fp, { x, z }) / 0.105)
      const dx = (x - fp.x) / steps,
        dz = (z - fp.z) / steps
      for (let i = 0; i < steps; i++) frame(dx, dz)
    }
    frame()
    assert.ok(prev.z > fp.z)
    const aisle = desk.x + (desk.x > 0 ? -1.8 : 1.8)
    go(0, 7.5)
    go(aisle, 7.5)
    go(aisle, desk.z + 2.08)
    go(desk.x, desk.z + 2.08)
    for (let i = 0; i < 60; i++) frame()
    assert.ok(distance(prev, fp) > 0.97 && distance(prev, fp) < 1.51)
    const waiting = prev
    fp.yaw += Math.PI
    frame()
    assert.deepEqual(prev, waiting)
    assert.ok(scene.getObjectByName('Mia').visible)
    go(aisle, desk.z + 2.08)
    go(aisle, 7.5)
    mia.dispose()
    assert.equal(scene.getObjectByName('Mia'), undefined)
  }
})

test('Mia shares the selfie lens, clears the monitor and returns to the same spot without hit targets', () => {
  const scene = new THREE.Scene()
  const props = createGear3D(scene, {})
  const companion = createCompanion3D(scene, (p, x, z) => movePlayer(p, x, z, []))
  const camera = new THREE.PerspectiveCamera()
  const fp = lobby()
  const draw = (focused = false) =>
    props.draw({ camera, first: false, companion, fp, dt: 0, t: 1, capture: true, focused })
  draw()
  const model = scene.getObjectByName('Mia')
  const start = model.position.clone()
  assert.ok(model.isSkinnedMesh)
  model.traverse((node) => {
    for (const key of ['seat', 'area', 'manager', 'desk']) assert.ok(!(key in node.userData))
  })
  scene.updateMatrixWorld()
  const ray = new THREE.Raycaster(
    new THREE.Vector3(start.x, 1.5, start.z - 2),
    new THREE.Vector3(0, 0, 1)
  )
  assert.deepEqual(ray.intersectObject(model, true), [])
  draw(true)
  assert.equal(model.visible, false)
  for (const aspect of [0.7, 1, 1.3, 1.8, 2.4])
    for (const zoom of [1, 1.6])
      for (const pose of ['neutral', 'peace', 'wave', 'flex']) {
        camera.aspect = aspect
        props.sync({ item: 'camera', selfie: true, pose, zoom }, 'office', [])
        draw()
        assert.equal(scene.getObjectByName('Mia'), undefined)
        props.overlay({
          clearDepth() {},
          render(stage, lens) {
            stage.updateMatrixWorld()
            lens.updateMatrixWorld()
            assert.equal(stage.getObjectByName('Mia'), model)
            const v = new THREE.Vector3()
            for (const actor of [model, stage.getObjectByName('Floor manager')]) {
              const indices = actor.geometry.attributes.skinIndex
              for (let i = 0; i < indices.count; i++) {
                const bone = actor.skeleton.bones[indices.getX(i)].name
                if (!['eyes', 'neck', 'wristL', 'wristR'].includes(bone)) continue
                actor.getVertexPosition(i, v)
                actor.localToWorld(v).project(lens)
                assert.ok(Math.abs(v.x) < 1, 'horizontal framing')
                if (bone === 'eyes')
                  assert.ok(Math.abs(v.y) < 1 && (actor === model ? v.x < 0 : v.x > 0))
              }
            }
          },
        })
      }
  props.sync({}, 'office', [])
  draw()
  assert.equal(scene.getObjectByName('Mia'), model)
  assert.deepEqual(model.position, start)
  let disposed = 0
  model.geometry.addEventListener('dispose', () => disposed++)
  companion.dispose()
  props.dispose()
  assert.equal(disposed, 1)
  assert.equal(scene.children.length, 0)
})

test('the break cutaway briefly poses only requested workers without any gear action or callback', () => {
  const scene = new THREE.Scene()
  const people = createPeople(scene, {
    desks: [
      { x: 0, z: 0 },
      { x: 4, z: 0 },
    ],
  })
  const props = createGear3D(scene, people, { impact: assert.fail, managerImpact: assert.fail })
  const agents = [0, 1].map((seat) =>
    Object.freeze({ key: 'w' + seat, room: 'office', seat, look: 0, color: '#baa3ff', state: 'editing' })
  )
  const camera = new THREE.PerspectiveCamera()
  const draw = (t, dt, reduced = false) => {
    people.update(t, dt, agents, null, camera)
    props.draw({ camera, fp: lobby(), first: false, t, dt, reduced })
  }
  props.sync({}, 'office', agents)
  draw(1, 0.03)
  const eyes = (seat) => scene.getObjectByName('Desk ' + (seat + 1)).getObjectByName('eyes').scale.y
  props.breakImpact(['w0', 'w0', 'missing'])
  draw(1.1, 0.1)
  assert.ok(eyes(0) < 0.25 && eyes(0) > 0)
  assert.equal(eyes(1), 1)
  assert.equal(scene.getObjectByName('Whip cord').visible, false)
  assert.equal(props.managerActive(), false)
  draw(1.4, 0.3)
  assert.equal(eyes(0), 1)
  assert.equal(props.active(), false)
  props.breakImpact(['w0', 'w1'])
  draw(1.5, 0.1, true)
  assert.equal(eyes(0), 1)
  assert.equal(eyes(1), 1)
  assert.equal(props.active(), false)
  scene.getObjectByName('Desk 2').visible = false
  props.breakImpact(['w1'])
  assert.equal(props.active(), false)
  props.breakImpact(['w0'])
  props.sync({}, 'elsewhere', [])
  assert.equal(props.active(), false)
  props.dispose()
  people.dispose()
})
