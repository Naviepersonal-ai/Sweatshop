import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createPeople } from '../web/characters.js'
import { W, H, desks } from '../web/studio.js'
import { visibleSpeech, placeSpeech, covered } from '../web/speech.js'

test('bubbles use full worker keys, one current reply per worker and a three-speaker limit', () => {
  const floor = new Set(['codex:a:1', 'codex:a:2', 'codex:a:3', 'codex:a:4'])
  const reports = [
    { key: 'codex:a:1', start: 1, until: 9, text: 'Earlier' },
    { key: 'codex:a:1', start: 5, until: 10, text: 'Current' },
    { key: 'codex:b:1', start: 6, until: 15, text: 'Other room' },
    { key: 'claude:a:1', start: 6, until: 15, text: 'Other provider' },
    { key: 'codex:a:5', start: 6, until: 15, text: 'Other floor' },
    { key: 'codex:a:2', start: 7, until: 12, text: 'Second' },
    { key: 'codex:a:3', start: 8, until: 12, text: 'Third' },
    { key: 'codex:a:4', start: 9, until: 12, text: 'Fourth' },
  ]
  const visible = (now) => visibleSpeech(reports, floor, now).map((r) => r.text)
  assert.deepEqual(visible(0), [])
  assert.deepEqual(visible(6), ['Current'])
  assert.deepEqual(visible(8), ['Third', 'Second', 'Current'])
  assert.deepEqual(visible(9), ['Fourth', 'Third', 'Second'])
  assert.deepEqual(visible(12), [])
})

test('all three-speaker seating combinations fit without overlapping at desktop and compact sizes', () => {
  for (const [width, height, w, h] of [
    [1060, 720, 200, 65],
    [676, 353, 152, 55],
  ]) {
    const scale = Math.min(width / W, height / H)
    const heads = desks.map((d) => ({
      x: Math.round((width - W * scale) / 2 + d.x * scale),
      y: Math.round((height - H * scale) / 2 + (d.y - 24) * scale),
      w,
      h,
    }))
    for (let a = 0; a < 18; a++)
      for (let b = a + 1; b < 19; b++)
        for (let c = b + 1; c < 20; c++) {
          const boxes = placeSpeech([heads[a], heads[b], heads[c]], width, height)
          assert.equal(boxes.length, 3)
          for (const [i, box] of boxes.entries()) {
            assert.ok(box.x >= 0 && box.x + w <= width)
            assert.ok(box.y >= 0 && box.y + h <= box.head.y)
            assert.equal(covered(boxes.slice(0, i), box.x, box.y, w, h), false)
          }
        }
  }
})

test('a worker at the upper edge of the camera keeps a readable bubble below their head', () => {
  const [edge] = placeSpeech([{ x: 9, y: 13, w: 200, h: 65 }], 850, 440)
  assert.equal(edge.below, true)
  assert.ok(edge.y > edge.head.y && edge.x >= 0)
})

test('3D bubbles follow their worker, clear the activity crown and disappear behind the camera', (t) => {
  const world = {
    desks: [
      { x: 0, z: 0 },
      { x: 2.5, z: 0 },
    ],
  }
  const people = createPeople(new THREE.Scene(), world)
  t.after(() => people.dispose())
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 100)
  camera.position.set(0, 1.5, 8)
  camera.userData = { viewportWidth: 900, viewportHeight: 600 }
  camera.updateMatrixWorld()
  const worker = { room: 'home', key: 'codex:a:2', seat: 0, look: 0, color: '#fcab28', state: 'working' }
  function update() {
    people.update(1, 0, [worker], null, camera)
    return people.headPosition(worker.key, camera)
  }
  const start = update()
  worker.crowned = true
  assert.ok(update().y < start.y)
  worker.seat = 1
  assert.ok(update().x > start.x)
  camera.rotation.y = Math.PI
  camera.updateMatrixWorld()
  assert.equal(update(), null)
  assert.equal(people.headPosition('unknown', camera), null)
})
