import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createPeople } from '../web/characters.js'
import { createGear3D, inReach, swingPhase } from '../web/props3d.js'

function rig(t) {
  const scene = new THREE.Scene()
  const world = {
    desks: [
      { x: 0, z: 0 },
      { x: 6, z: 0 },
    ],
  }
  const workers = createPeople(scene, world)
  const agents = [0, 1].map((seat) =>
    Object.freeze({
      name: 'A',
      state: 'running',
      room: 'office',
      seat,
      key: 'w' + seat,
      look: 1,
      color: '#b99423',
    })
  )
  const hits = []
  const props = createGear3D(scene, workers, { impact: (...args) => hits.push(args) })
  const fp = { x: 0, z: 3, yaw: 0 }
  const camera = new THREE.PerspectiveCamera(68, 1.65, 0.035, 400)
  camera.position.set(0, 1.66, 3)
  camera.rotation.x = -0.16
  camera.updateMatrixWorld()
  let now = 0
  const frame = (dt = 1 / 60, first = true, capture = false) => {
    now += dt
    workers.update(now, dt, agents, null, camera)
    props.draw({ camera, first, fp, dt, t: now, focused: false, capture })
    scene.updateMatrixWorld()
  }
  const sync = (item = 'whip', roster = agents, floor = 'office') => props.sync({ item }, floor, roster)
  sync()
  frame()
  t.after(() => {
    props.dispose()
    props.dispose()
    workers.dispose()
    assert.equal(scene.children.length, 0)
  })
  return { scene, camera, agents, props, hits, workers, fp, frame, sync }
}

test('3D whip meets the animated sleeve at contact and affects no provider state', (t) => {
  const { scene, props, hits, workers, fp, frame, agents } = rig(t)
  assert.equal(props.whip(undefined, fp, true), 'swing')
  assert.equal(props.whip(0, fp, true), 'busy')
  for (let i = 0; i < 18; i++) frame(0.02)
  assert.deepEqual(hits, [])
  frame(0.02)
  assert.deepEqual(hits, [[0, 'w0']])
  const cord = scene.getObjectByName('Whip cord')
  const point = new THREE.Vector3(),
    last = new THREE.Matrix4()
  cord.getMatrixAt(cord.count - 1, last)
  assert.ok(workers.sleeve('w0', point))
  assert.ok(new THREE.Vector3(0, 0.5, 0).applyMatrix4(last).distanceTo(point) < 0.005)
  assert.equal(scene.getObjectByName('Contact sparks').visible, true)
  frame(0.1)
  const eye = scene.getObjectByName('Desk 1').getObjectByName('eyes')
  assert.ok(eye.scale.y < 0.3)
  for (let i = 0; i < 30; i++) frame(0.02)
  assert.equal(props.active(), false)
  assert.deepEqual(hits, [[0, 'w0']])
  assert.equal(eye.scale.y, 1)
  assert.equal(agents[0].state, 'running')
})

test('3D nearby swings require distance and direction, overview can aim at any occupied seat', (t) => {
  const { props, hits, fp, frame } = rig(t)
  assert.ok(inReach(fp, { x: 0, z: 1 }))
  assert.ok(!inReach(fp, { x: 0, z: 5 }))
  assert.equal(props.whip(1, fp, true), 'miss')
  for (let i = 0; i < 23; i++) frame(0.04)
  assert.deepEqual(hits, [])
  assert.equal(props.whip(1, fp, false), 'swing')
  for (let i = 0; i < 23; i++) frame(0.04, false)
  assert.deepEqual(hits, [[1, 'w1']])
  for (let age = 0; age < 0.9; age += 0.01)
    for (const n of Object.values(swingPhase(age))) assert.ok(Number.isFinite(n))
})

test('changing room, worker identity, gear or view cancels an in-flight 3D swing', (t) => {
  const { props, hits, fp, frame, sync, agents } = rig(t)
  for (const cancel of [
    () => sync('whip', agents, 'elsewhere'),
    () => sync('whip', [{ ...agents[0], key: 'new' }]),
    () => sync('camera'),
    () => props.cancel(),
  ]) {
    sync()
    assert.equal(props.whip(0, fp, true), 'swing')
    frame(0.1)
    cancel()
    for (let i = 0; i < 8; i++) frame(0.05)
    assert.deepEqual(hits, [])
  }
})

test('3D camera hides the hand on capture and frames four distinct poses with headroom', (t) => {
  const { scene, props, frame, agents, sync } = rig(t)
  sync('camera')
  frame()
  const prop = scene.getObjectByName('Pocket camera')
  assert.ok(prop.visible && prop.parent.visible)
  frame(0, true, true)
  assert.equal(prop.parent.visible, false)
  const projected = []
  const overlay = {
    autoClear: true,
    clearDepth() {},
    render(stage, camera) {
      const manager = stage.getObjectByName('Floor manager')
      stage.updateMatrixWorld()
      camera.updateMatrixWorld()
      const head = manager.getObjectByName('Manager crown')
      const vertices = head.geometry.attributes.position
      let peak = -Infinity
      for (let i = 0; i < vertices.count; i++) {
        const corner = new THREE.Vector3().fromBufferAttribute(vertices, i)
        peak = Math.max(peak, head.localToWorld(corner).project(camera).y)
      }
      assert.ok(peak < 0.8 && peak > 0.45, 'crown top ' + peak)
      const wrist = manager
        .getObjectByName('wristL')
        .getWorldPosition(new THREE.Vector3())
        .project(camera)
      assert.ok(Math.abs(wrist.x) < 0.75)
      projected.push(
        wrist
          .toArray()
          .map((n) => n.toFixed(2))
          .join(',')
      )
    },
  }
  for (const pose of ['neutral', 'peace', 'wave', 'flex']) {
    props.sync({ item: 'camera', selfie: true, pose, zoom: 1.6 }, 'office', agents)
    frame()
    props.overlay(overlay)
    assert.equal(overlay.autoClear, true)
  }
  assert.equal(new Set(projected).size, 4)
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
    props.draw({ camera, fp: { x: 0, z: 8.35, yaw: 0 }, first: false, t, dt, reduced })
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

test('the free hand stays in selfie frame across narrow and wide windows, including at maximum zoom', (t) => {
  const { props, camera, agents, frame, scene } = rig(t)
  for (const aspect of [0.7, 1, 1.32, 1.5, 1.65, 2.2])
    for (const zoom of [1, 1.3, 1.6])
      for (const pose of ['peace', 'wave', 'flex', 'neutral']) {
        camera.aspect = aspect
        props.sync({ item: 'camera', selfie: true, pose, zoom }, 'office', agents)
        frame(1 / 60, true, true)
        props.overlay({
          autoClear: true,
          clearDepth() {},
          render(stage, lens) {
            const m = stage.getObjectByName('Floor manager')
            stage.updateMatrixWorld()
            lens.updateMatrixWorld()
            const v = new THREE.Vector3()
            const wrist = m.getObjectByName('wristL')
            wrist.getWorldPosition(v).project(lens)
            assert.ok(Math.abs(v.x) < 0.88 && (pose === 'neutral' || Math.abs(v.y) < 1))
            const points = m.geometry.getAttribute('position')
            const indices = m.geometry.getAttribute('skinIndex')
            for (let i = 0; i < points.count; i++) {
              if (!m.skeleton.bones[indices.getX(i)].name.startsWith('wrist')) continue
              m.getVertexPosition(i, v)
              m.localToWorld(v).project(lens)
              assert.ok(Math.abs(v.x) < 0.9, 'wrist at ' + v.x)
            }
          },
        })
      }
  props.sync({ item: 'camera' }, 'office', agents)
  frame(1 / 60, false, true)
  const manager = scene.getObjectByName('Floor manager')
  assert.ok(manager.visible && manager.parent.visible)
  assert.equal(scene.getObjectByName('Pocket camera').visible, false)
})

test('first person camera stays clear of furniture and the near clip plane at every lens width', (t) => {
  const { camera, scene, sync, frame } = rig(t)
  sync('camera')
  for (const fov of [36, 68, 85])
    for (const aspect of [0.7, 1.32, 1.65, 2.5]) {
      camera.fov = fov
      camera.aspect = aspect
      camera.updateProjectionMatrix()
      frame()
      const v = new THREE.Vector3()
      scene.getObjectByName('Pocket camera').traverse((mesh) => {
        if (!mesh.geometry) return
        const positions = mesh.geometry.attributes.position
        for (let i = 0; i < positions.count; i++) {
          v.fromBufferAttribute(positions, i)
          mesh.localToWorld(v)
          v.applyMatrix4(camera.matrixWorldInverse)
          assert.ok(-v.z > camera.near && -v.z < 0.26, 'held camera at depth ' + -v.z)
        }
      })
    }
})
