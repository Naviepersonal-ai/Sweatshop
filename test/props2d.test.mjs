import { test } from 'node:test'
import assert from 'node:assert/strict'
import { create2D, passable, route } from '../web/office2d.js'
import { contactTime, swingLength, whipPose } from '../web/props2d.js'
import { W, H, officeDoor, desks, areas, staffDesks } from '../web/studio.js'
import { supervisor } from '../web/patrol.js'

const gear = { item: 'whip' }
const worker = (seat) =>
  Object.freeze({
    key: 'worker' + seat,
    seat,
    state: 'working',
    role: 'Test',
    name: 'Test worker ' + seat,
    color: '#668899',
    look: seat % 8,
  })
const skip = () => {}

// Drive the same animation loop used by the browser, recording world draws
// on the source canvas. No real sessions, camera devices or images needed.
function office(t, extra = {}) {
  let now = 0,
    tick
  const labels = [],
    impacts = [],
    cells = [],
    copies = [],
    scales = [],
    translations = []
  const handlers = {}
  const ctx = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop: skip }),
      createRadialGradient: () => ({ addColorStop: skip }),
      measureText: () => ({ width: 76 }),
      fillText: (s) => labels.push(s),
      translate(x, y) {
        translations.push([x, y])
      },
      fillRect(...args) {
        cells.push([this.fillStyle, ...args])
      },
      scale: (x, y) => {
        if (x === y) scales.push(x)
      },
      drawImage: (canvas) => {
        if (canvas === source) copies.push({ cells: cells.slice(), scale: scales[0] })
      },
    },
    { get: (obj, k) => obj[k] ?? skip }
  )
  const source = {
    clientWidth: W,
    clientHeight: H,
    getContext: () => ctx,
    after: skip,
    getBoundingClientRect: () => ({ left: 72, top: 134 }),
    addEventListener: (id, fn) => {
      handlers[id] = fn
    },
  }
  const globals = {
    window: {
      devicePixelRatio: 2,
      addEventListener: (id, fn) => {
        handlers[id] = fn
      },
    },
    document: { createElement: () => ({ getContext: () => ctx, setAttribute: skip, remove: skip }) },
    requestAnimationFrame: (fn) => {
      tick = fn
      return 1
    },
    cancelAnimationFrame: () => {
      tick = null
    },
  }
  for (const [k, v] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, k)
    globalThis[k] = v
    t.after(() => {
      if (old) Object.defineProperty(globalThis, k, old)
      else delete globalThis[k]
    })
  }
  const scene = create2D(source, {
    nearest: skip,
    blocked: () => false,
    impact: (seat, key) => impacts.push([seat, key]),
    ...extra,
  })
  return {
    scene,
    source,
    labels,
    cells,
    impacts,
    copies,
    scales,
    translations,
    handlers,
    step(frames = 1) {
      for (let i = 0; i < frames; i++) {
        labels.length = cells.length = scales.length = translations.length = 0
        tick((now += 50))
      }
    },
    show(agents, item = gear, room = 'one') {
      scene.update({ room, agents, gear: item })
    },
  }
}
test('a 2D whip winds up, makes contact once and springs back to rest', () => {
  assert.equal(whipPose(0).wind, 0)
  assert.ok(whipPose(0.2).wind > 0.9)
  assert.equal(whipPose(contactTime).cast, 1)
  assert.equal(whipPose(contactTime).flare, 1)
  assert.ok(whipPose(contactTime + 0.1).recoil > 0.4)
  assert.deepEqual(whipPose(swingLength).cast, 0)
  assert.equal(whipPose(swingLength).recoil, 0)
})

test('the manager reaches every workstation and strikes only the intended occupant', (t) => {
  const { scene, step, impacts, show } = office(t)
  for (let i = 0; i < 20; i++) {
    const a = worker(i + 20)
    show([a], gear, 'room' + i)
    step(80)
    assert.equal(scene.whip(i), 'approach')
    assert.equal(scene.whip(i), 'busy')
    step(100)
    assert.deepEqual(impacts.at(-1), [i, a.key])
    assert.equal(impacts.length, i + 1)
  }
  assert.equal(scene.whip(), 'swing')
  step(6)
  assert.equal(impacts.length, 20)
  step(16)
  assert.deepEqual(impacts[20], [19, 'worker39'])
  scene.dispose()
})

test('misses, reassignment, another room, movement and changing items cancel the expected strikes', (t) => {
  const { scene, step, impacts, show, handlers } = office(t)
  const a = worker(0)
  show([a])
  step(70)
  assert.equal(scene.whip(), 'miss')
  step(30)
  scene.whip(0)
  step(2)
  show([{ ...a, key: 'new' }])
  step(80)
  scene.whip(0)
  show([a], gear, 'two')
  step(90)
  scene.whip(0)
  handlers.keydown({ key: 'w', preventDefault: skip })
  step()
  handlers.keyup({ key: 'w' })
  step(90)
  scene.whip(0)
  show([a], { item: 'camera' }, 'two')
  step(80)
  assert.deepEqual(impacts, [])
  assert.equal(scene.whip(0), 'busy')
  scene.dispose()
})

test('2D photos hide labels and the camera, preserve resolution and use distinct pose artwork', async (t) => {
  const { scene, step, labels, cells, copies, show } = office(t)
  const a = worker(0)
  show([a])
  step(80)
  assert.ok(labels.includes(a.name))
  await assert.rejects(scene.capture())
  show([a], { item: 'camera' })
  step()
  assert.ok(cells.some(([color]) => color === '#75d8d0'))
  const shot = scene.capture()
  step()
  const saved = await shot
  assert.deepEqual([saved.width, saved.height], [W * 2, H * 2])
  assert.equal(copies.length, 1)
  assert.ok(!labels.includes(a.name))
  assert.ok(!copies[0].cells.some(([color]) => color === '#75d8d0'), 'photo omits camera')
  assert.ok(
    cells.some(([color]) => color === '#75d8d0'),
    'viewfinder keeps its camera while saving'
  )
  const poses = new Set()
  for (const pose of ['neutral', 'wave', 'peace', 'flex']) {
    show([a], { item: 'camera', selfie: true, pose, zoom: 1.6 })
    const shutter = scene.capture()
    step()
    assert.notEqual(await shutter, saved)
    assert.ok(!labels.includes(a.name))
    const first = cells.findIndex(([color]) => color === '#36204121')
    assert.ok(first >= 0)
    poses.add(JSON.stringify(cells.slice(first)))
  }
  assert.equal(poses.size, 4)
  const interrupted = scene.capture()
  scene.dispose()
  await assert.rejects(interrupted, /cancelled/)
})

test('shutter keeps a partially zoomed 2D frame without jumping to the final crop', async (t) => {
  const { scene, step, copies, scales, show } = office(t)
  show([worker(5)], { item: 'camera' })
  step()
  scene.zoom(1)
  scene.zoom(1)
  const shutter = scene.capture()
  step()
  await shutter
  const scale = copies[0].scale
  assert.ok(scale > 1 && scale < 1.18 ** 2)
  assert.equal(scale, scales[0])
  step()
  assert.ok(scales[0] > scale)
  scene.dispose()
})

test('Mia joins floor photos and selfies without taking a seat or receiving worker actions', async (t) => {
  const { scene, step, cells, copies, labels, impacts } = office(t)
  const visible = (frame) => frame.some(([color]) => color === '#e492c4')
  const show = (companion, gear = {}) => scene.update({ room: 'one', agents: [], companion, gear })
  show(true, gear)
  step()
  assert.ok(visible(cells))
  assert.ok(!labels.includes('Mia'))
  assert.equal(scene.whip(), 'miss')
  assert.equal(scene.enterOffice(0), false)
  step(20)
  assert.deepEqual(impacts, [])
  for (const selfie of [false, true]) {
    show(true, { item: 'camera', selfie })
    const image = scene.capture()
    step()
    await image
    assert.ok(visible(copies.at(-1).cells))
    show(false, { item: 'camera', selfie })
    step()
    assert.ok(!visible(cells))
  }
  scene.dispose()
})

test('break contact briefly moves selected workers without firing another impact', (t) => {
  const { scene, step, translations, impacts } = office(t, { managerImpact: assert.fail })
  const agents = [worker(0), worker(1), worker(2)]
  const show = (room) => scene.update({ room, agents, companion: true, order: { paused: true } })
  show('one')
  step(80)
  const flinches = () =>
    agents
      .filter(({ seat }) => {
        const desk = desks[seat]
        const start = translations.findIndex(([x, y]) => x === desk.x && y === desk.y + 35)
        return start >= 0 && translations[start + 2][1] < 0
      })
      .map((a) => a.key)
  scene.breakImpact(['worker1', 'worker1', 'worker2', 'other-room'])
  step(2)
  assert.deepEqual(flinches(), ['worker1', 'worker2'])
  step(8)
  assert.equal(flinches().length, 0)
  scene.breakImpact(['worker0'])
  show('two')
  step(2)
  assert.equal(flinches().length, 0)
  assert.deepEqual(impacts, [])
  scene.dispose()
})

test('all twenty guests have a clear aisle to the east entrance and return to their original chair', (t) => {
  let entered = 0
  const { scene, step, show, labels, translations } = office(t, { officeEntered: () => entered++ })
  for (const d of desks) {
    const a = worker(d.i)
    show([a], {}, 'room' + d.i)
    step(72)
    const steps = route({ x: d.x, y: d.y + 62 }, { x: 990, y: officeDoor.y })
    assert.deepEqual(steps.at(-1), { x: 990, y: officeDoor.y })
    assert.ok(steps.every((p) => passable(p.x, p.y)))
    assert.equal(scene.enterOffice(d.i), true)
    step(8)
    assert.equal(entered, d.i)
    assert.ok(!labels.includes(a.name))
    step(85)
    assert.equal(entered, d.i + 1, 'door arrival for seat ' + d.i)
    assert.ok(translations.some(([x, y]) => x === 960 && y === officeDoor.y))
    assert.ok(translations.some(([x, y]) => x === 990 && y === officeDoor.y))
    assert.equal(scene.leaveOffice(), true)
    step(93)
    assert.ok(labels.includes(a.name))
    assert.equal(entered, d.i + 1)
  }
  scene.dispose()
})
test('clicking the 2D doorway, redirecting a return journey and canceling a summons', (t) => {
  let entries = 0,
    cancels = 0
  const { scene, step, show, handlers } = office(t, {
    officeEntered: () => entries++,
    officeCancelled: () => cancels++,
  })
  show([worker(2)], {})
  step(70)
  const anchor = scene.officeAnchor()
  assert.deepEqual(anchor, { x: 72 + officeDoor.x, y: 134 + officeDoor.y - 30 })
  handlers.click({ clientX: anchor.x, clientY: anchor.y })
  step(60)
  assert.equal(entries, 1)
  assert.equal(scene.cancelOffice(), false)
  assert.ok(scene.leaveOffice())
  assert.ok(scene.enterOffice(2))
  step(6)
  assert.ok(scene.cancelOffice())
  assert.equal(cancels, 1)
  step(6)
  assert.ok(scene.enterOffice(2))
  step(89)
  assert.equal(entries, 2)
  scene.leaveOffice()
  assert.ok(scene.enterOffice(2))
  show([{ ...worker(2), key: 'new' }], {})
  step(60)
  assert.equal(entries, 2)
  assert.equal(cancels, 2)
  scene.dispose()
})

test('walking into the east door opens once, preserves the landing through resize and allows an immediate return', (t) => {
  let entries = 0
  let inside = false
  const { scene, step, show, handlers, source, translations } = office(t, {
    officeEntered() {
      entries++
      inside = true
    },
    suspended: () => inside,
  })
  show([], {})
  step()
  handlers.keydown({ key: 'w', preventDefault: skip })
  step(34)
  handlers.keyup({ key: 'w' })
  handlers.keydown({ key: 'd', preventDefault: skip })
  step(47)
  handlers.keyup({ key: 'd' })
  step(15)
  assert.equal(entries, 1)
  source.clientWidth = W / 2
  source.clientHeight = H / 2
  scene.resize()
  assert.deepEqual(scene.officeAnchor(), { x: 72 + officeDoor.x / 2, y: 134 + (officeDoor.y - 30) / 2 })
  assert.ok(translations.some(([x, y]) => x === 970 && y === officeDoor.y))
  assert.ok(scene.leaveOffice())
  inside = false
  step(20)
  assert.equal(entries, 1)
  assert.ok(translations.some(([x, y]) => x === 890 && y === 390))
  assert.ok(scene.enterOffice())
  step(25)
  assert.equal(entries, 2)
  assert.ok(scene.leaveOffice())
  inside = false
  handlers.keydown({ key: 's', preventDefault: skip })
  step(6)
  handlers.keyup({ key: 's' })
  step(20)
  assert.equal(entries, 2, 'taking control on the threshold must not re-open the office')
  scene.dispose()
})

test('cuffs are reversible, idle markers stay out of pictures and dismissed workers leave the floor', async (t) => {
  const { scene, step, show, cells, labels, copies } = office(t)
  const a = { ...worker(8), cuffed: true, slacking: true }
  show([a])
  step(80)
  assert.ok(labels.includes('Zzz'))
  assert.ok(cells.some(([ink]) => ink === '#cfe7ff'))
  show([a], { item: 'camera' })
  const shot = scene.capture()
  step()
  await shot
  assert.equal(copies.length, 1)
  assert.ok(!labels.includes('Zzz'))
  show([{ ...a, cuffed: false, slacking: false }])
  step()
  assert.ok(!cells.some(([ink]) => ink === '#cfe7ff'))
  assert.ok(labels.includes(a.name))
  show([{ ...a, dismissed: true }])
  step()
  assert.ok(!labels.includes(a.name))
  assert.equal(scene.whip(a.seat), 'miss')
  assert.equal(scene.enterOffice(a.seat), false)
  scene.dispose()
})

test('Ellis checks an ordered desk and swings once only on an explicit request', (t) => {
  let visits = 0
  const impacts = []
  const { scene, step } = office(t, {
    visit(i, key) {
      visits++
      assert.equal(key, 'worker4')
      return visits === 1
    },
    managerImpact: (...a) => impacts.push(a),
  })
  const a = worker(4)
  scene.update({ room: 'office', agents: [a], order: { key: a.key, id: 1, paused: true } })
  step(170)
  assert.deepEqual(impacts, [[4, a.key]])
  scene.update({ room: 'office', agents: [a], order: { key: a.key, id: 2, paused: true } })
  step(43)
  assert.equal(visits, 2)
  assert.equal(impacts.length, 1)
  scene.dispose()
})

test('Ellis stops during wind-up if a new order arrives before contact', (t) => {
  let visits = 0
  const impacts = []
  const { scene, step } = office(t, {
    visit() {
      visits++
      return true
    },
    managerImpact: (...args) => impacts.push(args),
  })
  const a = worker(4)
  scene.update({ room: 'office', agents: [a], order: { id: 1, key: a.key, paused: true } })
  for (let i = 0; i < 160 && !visits; i++) step()
  assert.equal(visits, 1)
  scene.update({ room: 'office', agents: [a], order: { id: 2, paused: true } })
  step(60)
  assert.deepEqual(impacts, [])
  scene.dispose()
})

test('the two staff desks have their own targets alongside all 20 stations and all four areas', (t) => {
  const picked = []
  const pick = (id) => picked.push(id)
  const { scene, step, handlers, labels, show } = office(t, {
    desk: pick,
    area: pick,
    select: pick,
    manager: () => pick('manager'),
  })
  const click = (x, y) => handlers.click({ clientX: 72 + x, clientY: 134 + y })
  assert.equal(desks.length, 20)
  assert.equal(staffDesks.length, 2)
  for (const desk of staffDesks) {
    assert.ok(labels.includes(desk.label))
    assert.equal(passable(desk.x, desk.y), false)
    const seat = { x: desk.x, y: desk.y + 33 }
    const path = route({ x: 596, y: 681 }, seat)
    assert.deepEqual(path.at(-1), seat)
    assert.ok(path.every((p) => passable(p.x, p.y)))
  }
  show(desks.map((d) => worker(d.i)))
  step()
  for (const a of areas) click(a.x, a.y)
  for (const d of desks) click(d.x, d.y - 30)
  for (const d of staffDesks) {
    click(d.x, d.y - 27)
    click(d.x, d.y + 50)
  }
  click(444, 638)
  assert.deepEqual(picked, [
    ...areas.map((a) => a.id),
    ...desks.map((d) => d.i),
    'ellis',
    'ellis',
    'boss',
    'boss',
    'manager',
  ])
  scene.dispose()
})

test('the boss walks to a chair under the desk panel and stands for movement, gear or the office', (t) => {
  let blocked = true,
    stands = 0,
    entries = 0
  const { scene, step, handlers, translations, show } = office(t, {
    blocked: () => blocked,
    officeEntered: () => entries++,
    stand() {
      stands++
      assert.ok(scene.leaveDesk())
    },
  })
  const seated = () => translations.some(([x, y]) => x === 970 && y === 670)
  show([], {})
  assert.ok(scene.sitAtDesk())
  step(6)
  assert.ok(!seated())
  step(28)
  assert.ok(seated())
  assert.ok(scene.leaveDesk())
  assert.ok(!scene.leaveDesk())
  blocked = false
  scene.sitAtDesk()
  handlers.keydown({ key: 'a', preventDefault: skip })
  step(5)
  handlers.keyup({ key: 'a' })
  assert.ok(!seated())
  assert.ok(scene.sitAtDesk())
  step(12)
  assert.ok(seated())
  handlers.click({ clientX: 72 + 830, clientY: 134 + 680 })
  assert.equal(stands, 1)
  step(5)
  assert.ok(!seated())
  assert.ok(scene.sitAtDesk())
  show([], gear)
  assert.equal(scene.leaveDesk(), false)
  assert.equal(scene.sitAtDesk(), false)
  show([], {})
  assert.ok(scene.sitAtDesk())
  assert.ok(scene.enterOffice())
  step(66)
  assert.equal(entries, 1)
  assert.equal(scene.leaveDesk(), false)
  scene.dispose()
})

test('Ellis walks to his desk, can be cuffed and clicked there, and leaves no hitbox after dismissal', (t) => {
  let managers = 0,
    focuses = 0,
    visits = 0
  const { scene, step, handlers, translations, cells, labels, impacts } = office(t, {
    manager: () => managers++,
    desk: () => focuses++,
    visit: () => {
      visits++
      return true
    },
  })
  const update = (order) => scene.update({ room: 'test', agents: [worker(7)], gear, order })
  const click = (x, y) => handlers.click({ clientX: x + 72, clientY: y + 134 })
  const seated = () => translations.some(([x, y]) => x === 70 && y === 670)
  update({ id: 1, atDesk: true })
  step(6)
  assert.ok(!seated())
  assert.ok(labels.includes('MANAGER'))
  step(50)
  assert.ok(seated())
  assert.equal(visits, 0)
  update({ id: 2, atDesk: true, cuffed: true })
  step()
  assert.ok(cells.some(([ink]) => ink === '#cfe7ff'))
  click(70, 637)
  click(70, 610)
  click(70, 687)
  assert.equal(managers, 1)
  assert.equal(focuses, 2)
  update({ id: 3, paused: true })
  step(6)
  assert.ok(!seated())
  assert.ok(!cells.some(([ink]) => ink === '#cfe7ff'))
  assert.ok(!translations.some(([x, y]) => x === 444 && y === 665))
  step(48)
  click(444, 638)
  assert.equal(managers, 2)
  update({ id: 4, dismissed: true })
  step(150)
  assert.ok(!labels.includes('MANAGER'))
  assert.equal(visits, 0)
  click(444, 638)
  assert.equal(managers, 2)
  assert.equal(scene.whip(-1), 'miss')
  step(22)
  assert.deepEqual(impacts, [])
  scene.dispose()
})

test('an explicit Ellis target freezes his walk and contacts exactly once, seated or roaming', (t) => {
  const { scene, step, impacts, translations } = office(t)
  const update = (order) => scene.update({ room: 'test', agents: [worker(0)], gear, order })
  const walking = { id: 1, key: 'worker0' }
  update(walking)
  step(10)
  const start = translations.find(([x, y]) => x === 444 && y > 300 && y < 650)
  assert.ok(start)
  assert.equal(scene.whip(-1), 'approach')
  assert.equal(scene.whip(-1), 'busy')
  step(9)
  assert.ok(translations.some(([x, y]) => x === start[0] && y === start[1]))
  assert.deepEqual(impacts, [])
  update({ ...walking })
  step(35)
  assert.deepEqual(impacts, [[-1, supervisor.key]])
  const seated = { id: 2, atDesk: true }
  update(seated)
  step(105)
  assert.equal(scene.whip(-1), 'approach')
  step(110)
  assert.equal(impacts.length, 2)
  assert.deepEqual(impacts[1], [-1, supervisor.key])
  const flinches = new Set()
  for (let i = 0; i < 5; i++) {
    assert.equal(scene.whip(-1), 'swing')
    step(6)
    assert.equal(impacts.length, 2 + i)
    step(4)
    const offset = translations.find(([x, y]) => x < 0 && x > -8 && y < 0 && y > -10)
    assert.ok(offset)
    flinches.add(JSON.stringify(offset))
    step(10)
  }
  assert.equal(impacts.length, 7)
  assert.equal(flinches.size, 5)
  scene.dispose()
})

test('dismissal, new orders, movement, gear or changing floors invalidate a pending Ellis impact', (t) => {
  const { scene, step, impacts, handlers } = office(t)
  const update = (order, room = 'test', item = gear) =>
    scene.update({ room, agents: [], gear: item, order })
  for (const [i, cancel] of [
    () => update({ id: 1, dismissed: true }),
    () => update({ id: 2 }),
    () => update({ id: 1, atDesk: true }),
    () => update({ id: 1, cuffed: true }),
    () => update({ id: 1 }, 'second'),
    () => update({ id: 1 }, 'test', { item: 'camera' }),
    () => {
      handlers.keydown({ key: 's', preventDefault: skip })
      handlers.keyup({ key: 's' })
    },
  ].entries()) {
    update({}, 'reset' + i)
    update({ id: 1, paused: true })
    assert.equal(scene.whip(-1), 'approach')
    step(6)
    cancel()
    step(50)
    assert.deepEqual(impacts, [])
  }
  scene.dispose()
})
