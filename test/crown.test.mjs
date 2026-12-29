import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createPeople } from '../web/characters.js'
import { create2D } from '../web/office2d.js'
import { desks, W, H } from '../web/studio.js'

const crew = (...leaders) =>
  leaders.map((crowned, seat) => ({
    key: 'worker-' + seat,
    seat,
    name: 'Worker ' + seat,
    room: 'claude:session',
    look: seat,
    color: '#568fad',
    state: 'editing',
    crowned,
  }))

test('3D crowns follow the leader, share ties and release floor resources exactly once', () => {
  const scene = new THREE.Scene()
  const staff = createPeople(scene, {
    desks: [
      { x: 0, z: 0 },
      { x: 3.6, z: 0 },
    ],
  })
  function draw(t, ...leaders) {
    staff.update(t, 1 / 30, crew(...leaders))
    scene.updateMatrixWorld()
    const crowns = []
    scene.traverseVisible((node) => {
      if (node.name === 'Activity crown') crowns.push(node)
    })
    return crowns
  }
  assert.equal(draw(0, false, 'true').length, 0)
  const [first] = draw(1, true, false)
  assert.equal(first.parent, scene.getObjectByName('Desk 1').getObjectByName('neck'))
  assert.ok(first.geometry.attributes.position.array.every(Number.isFinite))
  let geometryDisposals = 0,
    materialDisposals = 0
  first.geometry.addEventListener('dispose', () => geometryDisposals++)
  first.material.addEventListener('dispose', () => materialDisposals++)
  const tied = draw(2, true, true)
  assert.equal(tied.length, 2)
  assert.equal(tied[0], first)
  const second = tied[1]
  assert.equal(second.parent, scene.getObjectByName('Desk 2').getObjectByName('neck'))
  assert.equal(first.geometry, second.geometry)
  assert.equal(first.material, second.material)
  const transferred = draw(3, false, true)
  assert.equal(transferred.length, 1)
  assert.equal(transferred[0], second)
  assert.equal(draw(4, false, false).length, 0)
  assert.equal(draw(5, true, false)[0], first)
  assert.equal(draw(6).length, 0)
  assert.equal(geometryDisposals + materialDisposals, 0)
  staff.dispose()
  staff.dispose()
  assert.equal(geometryDisposals, 1)
  assert.equal(materialDisposals, 1)
  assert.equal(scene.children.length, 0)
})

test('2D leaders wear the same crown tile while walking and seated, then lose it immediately', (t) => {
  let frame,
    now = 0
  const draws = []
  const skip = () => {}
  // Capture actual image draws on the main canvas without requiring a browser.
  const gradient = () => ({ addColorStop: skip })
  const context = new Proxy(
    {
      createLinearGradient: gradient,
      createRadialGradient: gradient,
      measureText: () => ({ width: 70 }),
      drawImage(tile, x, y, width) {
        if (tile.width === 17 && tile.height === 10) draws.push({ tile, x: x + width / 2, y })
      },
    },
    { get: (target, key) => target[key] ?? skip }
  )
  const canvas = {
    getContext: () => context,
    clientWidth: W,
    clientHeight: H,
    addEventListener: skip,
    after: skip,
  }
  const globals = {
    window: { addEventListener: skip },
    document: { createElement: () => ({ getContext: () => context, setAttribute: skip, remove: skip }) },
    requestAnimationFrame: (fn) => (frame = fn),
    cancelAnimationFrame: (fn) => {
      if (frame === fn) frame = null
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    globalThis[key] = value
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  const office = create2D(canvas, { blocked: () => false, nearest: skip })
  function draw(...leaders) {
    office.update({ agents: crew(...leaders), room: 'claude:session' })
    draws.length = 0
    frame((now += 60))
    return draws.map((d) => d.x)
  }
  assert.equal(draw(true, false).length, 1)
  const arrival = draws[0]
  for (let i = 0; i < 100; i++) frame((now += 60))
  assert.deepEqual(draw(true, true), [desks[0].x, desks[1].x])
  assert.ok(draws.every((d) => d.tile === arrival.tile))
  assert.ok(draws[0].y < arrival.y)
  assert.deepEqual(draw(false, true), [desks[1].x])
  assert.deepEqual(draw(false, 'true'), [])
  office.dispose()
  assert.equal(frame, null)
})
