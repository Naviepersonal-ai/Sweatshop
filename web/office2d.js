import {
  W,
  H,
  areas,
  desks,
  staffDesks,
  staffChair,
  bake,
  station,
  rect,
  rounded,
  mono,
  officeDoor,
  doorway,
} from './studio.js'
import { makeCrown, person } from './sprites.js'
import { drawMia } from './companion2d.js'
import { contactTime, swingLength, whipPose, heldProp, portrait } from './props2d.js'
import { createSpeech, covered } from './speech.js'
import { active, colors, pad, fitName } from './format.js'
import { createPatrol, createReflex, location, supervisor } from './patrol.js'

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const manager = { look: 0, color: '#387687', manager: true }
const spawn = { x: 596, y: 681 }
const [ellisDesk, bossDesk] = staffDesks
const chairAt = (d) => ({ x: d.x, y: d.y + 33 })
const keyset = ['w', 's', 'a', 'd', 'arrowup', 'arrowright', 'arrowdown', 'arrowleft', 'shift']
const boxes = desks.map((d) => [d.x - 57, d.y - 34, d.x + 57, d.y + 40])
for (const d of staffDesks) boxes.push([d.x - 55, d.y - 35, d.x + 55, d.y + 32])
boxes.push([915, 270, W, officeDoor.y - 2])
for (const a of areas) boxes.push([a.x - 58, a.y - 78, a.x + 58, a.y + 78])
for (const x of [138, 902]) for (const y of [290, 520]) boxes.push([x - 17, y - 44, x + 17, y + 44])
export function passable(x, y) {
  return (
    x >= 24 &&
    x <= W - 24 &&
    y >= 138 &&
    y <= H - 22 &&
    !boxes.some(([l, t, r, b]) => x > l && x < r && y > t && y < b)
  )
}
// A small walkable lattice keeps click-to-walk paths off furniture.
export function route(from, to) {
  const grid = (p) => ({ x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 })
  const start = grid(from),
    queue = [start],
    seen = new Set()
  let found = start
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i]
    if (distance(p, to) < distance(found, to)) found = p
    if (distance(found, to) <= 7) break
    for (const [dx, dy] of [
      [0, 10],
      [0, -10],
      [10, 0],
      [-10, 0],
    ]) {
      const x = p.x + dx,
        y = p.y + dy,
        key = y * W + x
      if (!seen.has(key) && passable(x, y)) {
        queue.push({ x, y, parent: p })
        seen.add(key)
      }
    }
  }
  const points = []
  for (let p = found; p?.parent; p = p.parent) points.unshift({ x: p.x, y: p.y })
  return points
}
function screen(c, d, a, t) {
  const ink = colors[a.state]
  rect(c, d.x - 21, d.y - 41, 42, 24, '#263243')
  rect(c, d.x - 21, d.y - 41, 42, 4, ink + '99')
  if (active(a.state)) {
    // Animated activity glyph, no simulated command text.
    for (let i = 0; i < 8; i++) {
      const h = 3 + Math.round(10 * (1 + Math.sin(4 * t + i + d.i)) * 0.5)
      rect(c, d.x - 15 + i * 4, d.y - 21 - h, 3, h, ink)
    }
  } else {
    mono(
      c,
      { failed: '!', approval: '?', waiting: '···', completed: '✓', disconnected: '×', unknown: '?' }[
        a.state
      ] || '–',
      d.x,
      d.y - 21,
      ink,
      15
    )
  }
}
function tag(c, d, a, selected, near, hover, obscured) {
  const highlight = selected || near || hover,
    col = colors[a.state]
  c.font = '700 15px "DM Sans",sans-serif'
  const title = fitName(c, a.name, 100)
  const w = Math.ceil(c.measureText(title).width + 31),
    x = d.x - w / 2,
    y = d.y + 41
  if (obscured?.(x, y, w)) return
  if (highlight) rounded(c, x - 2, y - 2, w + 4, 26, 7, selected ? '#72f5c3' : '#ffda87')
  rounded(c, x, y, w, 22, 5, '#242335f5')
  rounded(c, x + 9, y + 7, 8, 8, 4, col)
  c.textAlign = 'left'
  c.fillStyle = '#fffaed'
  c.fillText(title, x + 22, y + 16)
}
function chair(c, d) {
  rect(c, d.x - 4, d.y + 32, 8, 7, '#473a40')
  rect(c, d.x - 14, d.y + 38, 29, 4, '#473a40')
  rect(c, d.x - 16, d.y + 13, 32, 20, '#3f3541')
  rect(c, d.x - 14, d.y + 15, 28, 15, '#616274')
  rounded(c, d.x - 17, d.y + 21, 34, 16, 4, '#352e40')
  rect(c, d.x - 14, d.y + 23, 28, 2, '#817684')
  mono(c, pad(d.i + 1), d.x, d.y + 35, '#c9b9b2', 11)
}
// Spend the frame's movement budget across turns on the walkable grid.
function followPath(walker, path, remaining) {
  while (path.length && remaining > 0) {
    const next = path[0]
    const dist = distance(walker, next)
    if (next.x !== walker.x) walker.dir = Math.sign(next.x - walker.x)
    if (dist <= remaining) {
      walker.x = next.x
      walker.y = next.y
      remaining -= dist
      path.shift()
    } else {
      walker.x += ((next.x - walker.x) * remaining) / dist
      walker.y += ((next.y - walker.y) * remaining) / dist
      break
    }
  }
}

// Replay just the last few steps. A direct chase cuts through desk corners,
// especially on a sprint or when the player turns into the doorway.
export function createFollower(player) {
  const gap = 64
  const clear = (a, b) =>
    !boxes.some(
      ([l, t, r, bottom]) =>
        Math.max(a.x, b.x) > l &&
        Math.min(a.x, b.x) < r &&
        Math.max(a.y, b.y) > t &&
        Math.min(a.y, b.y) < bottom
    )
  function beside(from) {
    // Try the open aisle first, then the narrow gaps beside the planters.
    for (const [offset, stagger] of [
      [gap, 0],
      [50, 0],
      [34, 18],
    ]) {
      const dx = offset * player.dir
      const offsets = stagger
        ? [
            [-dx, stagger],
            [dx, stagger],
            [-dx, -stagger],
            [dx, -stagger],
          ]
        : [
            [-dx, 0],
            [dx, 0],
            [0, offset],
            [0, -offset],
          ]
      const spots = offsets
        .map(([x, y]) => ({ x: player.x + x, y: player.y + y }))
        .filter((p) => passable(p.x, p.y) && clear(p, player) && clear(p, from))
      if (spots.length) return spots.sort((a, b) => distance(from, a) - distance(from, b))[0]
    }
  }
  const mia = { ...(beside(player) || player), walking: false, dir: player.dir, step }
  const trail = [{ x: player.x, y: player.y }]
  let still = 0,
    spacing = gap
  function step(dt) {
    if (!dt) return
    const end = trail.at(-1)
    const { x, y } = player
    const separation = distance(player, mia)
    if (x !== end.x || y !== end.y) {
      still = 0
      spacing = gap
      if (separation <= gap && clear(mia, player)) trail.length = 0
      else if (!clear(end, player)) {
        // A single frame can include the turn at the end of an aisle.
        trail.push(passable(x, end.y) ? { x, y: end.y } : { x: end.x, y })
      }
      trail.push({ x, y })
    } else if (still < 0.2) {
      still += dt
      // Leave the player free to double back. Step aside if they stop here.
      if (still >= 0.2 && separation < 48) {
        const spot = beside(mia) || beside(player)
        if (spot) {
          if (clear(mia, spot)) trail.length = 0
          trail.push(spot, { x, y })
          spacing = distance(spot, player)
        }
      }
    }
    let excess = -spacing
    for (let i = 0; i < trail.length; i++) excess += distance(i ? trail[i - 1] : mia, trail[i])
    const travel = Math.min(380 * dt, excess < 1 ? excess : excess * Math.min(1, dt * 11))
    mia.walking = travel > 0.1
    if (travel > 0) followPath(mia, trail, travel)
    if (!mia.walking && Math.abs(x - mia.x) > 2) mia.dir = Math.sign(x - mia.x)
  }
  return mia
}

function animateArrival(entry, dt) {
  entry.delay -= dt
  if (entry.delay <= 0) followPath(entry, entry.path, dt * (entry.guest || entry.returning ? 324 : 265))
}
function flinch(swing, dir) {
  const recoil = swing ? whipPose(swing.age).recoil : 0
  const reaction = swing?.reflex ?? 0
  return {
    dx: Math.round(dir * recoil * [10, 6, 15, 3, 11][reaction]),
    dy: -Math.round(recoil * [12, 18, 7, 14, 10][reaction]),
  }
}
function drawSupervisor(c, at, state, t, showLabel, swing, motion, cuffed, seated) {
  c.save()
  const x = Math.round(at.x),
    y = Math.round(at.y)
  const dir = seated ? 1 : swing?.dir || state.dx || 1
  const actor = cuffed ? { ...supervisor, cuffed } : supervisor
  person(
    c,
    x,
    y,
    actor,
    t,
    state.walking,
    seated,
    dir,
    seated ? 2.2 : 2.35,
    swing ? { item: 'whip' } : motion
  )
  if (swing) heldProp(c, { x, y, dir }, t, 'whip', swing, supervisor.color, '#e6b08a')
  else if (!seated && !cuffed && !motion.dy) {
    // Gold-edged clipboard, a pencil and a check mark distinguish Ellis from
    // the player, even if a crew member wears the same color.
    c.save()
    c.translate(x + dir * 13, y - 19 + Math.round(Math.sin(t * (state.walking ? 11 : 3)) * 1.5))
    c.rotate(dir * (state.checking ? -0.16 : 0.15))
    rect(c, -9, -10, 18, 22, '#382c3c')
    rect(c, -7, -8, 14, 18, '#e89a4d')
    rect(c, -5, -6, 10, 14, '#fff4c5')
    rect(c, -4, -10, 8, 4, '#624569')
    for (let row = -3; row < 6; row += 4) {
      rect(c, -4, row, 2, 2, '#2d977b')
      rect(c, -1, row, 5, 1, '#b48570')
    }
    if (state.checking) {
      c.translate(4, Math.round(Math.sin(t * 4) * 4))
      c.rotate(0.6)
      rect(c, -2, -11, 4, 13, '#382c3c')
      rect(c, -1, -10, 2, 10, '#ffe48c')
    }
    c.restore()
  }
  if (showLabel && !seated) {
    rounded(c, x - 34, y + 4, 68, 18, 5, '#382642')
    rounded(c, x - 32, y + 6, 64, 14, 4, '#69418c')
    mono(c, 'MANAGER', x, y + 17, '#ffedbe', 12)
  }
  c.restore()
}

export function create2D(canvas, callbacks) {
  const c = canvas.getContext('2d', { alpha: false })
  let base = bake(),
    width = 0,
    height = 0,
    ratio = 1,
    selectedKey,
    hover,
    focused,
    zoom = 1,
    frame,
    last = 0,
    nearest = null
  const player = { ...spawn, dir: 1 }
  let mia
  const reflex = createReflex()
  let trip = null,
    returning = false,
    aperture = 0,
    orderSwing = null,
    orderId,
    sitting = false,
    atDesk = false,
    dismissed = false,
    cuffed = false,
    commute = null
  const patrol = createPatrol(beginOrder)
  const ellis = () => commute || location(patrol.state, desks)
  const managerSeated = () => atDesk && !commute?.path.length
  function routeManager(toDesk) {
    const from = ellis()
    const to = toDesk ? chairAt(ellisDesk) : location(patrol.state, desks)
    const path = route(from, to)
    path.push(to)
    commute = { x: from.x, y: from.y, dir: from.dir || patrol.state.dx || 1, path }
  }
  function advanceManager(dt) {
    if (dismissed || focused || action?.seat === -1) return
    if (commute) {
      followPath(commute, commute.path, dt * 296)
      if (!atDesk && !commute.path.length) commute = null
    } else if (!orderSwing) patrol.step(dt)
    advanceOrder(dt)
  }
  function overManager(p) {
    if (dismissed) return false
    const at = ellis()
    return Math.abs(at.x - p.x) < 21 && p.y >= at.y - (managerSeated() ? 50 : 56) && p.y <= at.y + 4
  }
  let gear = {},
    action = null,
    shutter = null,
    side = 1
  const crown = makeCrown()
  const balloons = createSpeech(canvas)
  const tile = document.createElement('canvas')
  tile.width = tile.height = 18
  const tileCtx = tile.getContext('2d')
  rect(tileCtx, 0, 0, 18, 18, '#181a25')
  rect(tileCtx, 9, 9, 2, 2, '#ffffff0b')
  const background = c.createPattern(tile, 'repeat')
  const keys = new Set(),
    arrivals = new Map(),
    reactions = new Map(),
    people = new Map()
  let path = [],
    scale = 1,
    ox = 0,
    oy = 0,
    first = true,
    previousFloor,
    elapsed = 0
  const controller = new AbortController()
  const on = (el, name, fn, options = {}) =>
    el.addEventListener(name, fn, { signal: controller.signal, ...options })
  const point = (e) => {
    const b = canvas.getBoundingClientRect()
    return { x: (e.clientX - b.left - ox) / scale, y: (e.clientY - b.top - oy) / scale }
  }
  function hit(p) {
    if (Math.abs(p.x - officeDoor.x) < 53 && p.y > officeDoor.y - 88 && p.y <= officeDoor.y + 7)
      return officeDoor
    return (
      staffDesks.find((d) => Math.abs(d.x - p.x) < 57 && p.y >= d.y - 46 && p.y <= d.y + 61) ||
      desks.find((d) => Math.abs(d.x - p.x) < 58 && p.y > d.y - 47 && p.y < d.y + 62) ||
      areas.find((a) => Math.abs(a.x - p.x) < 56 && Math.abs(a.y - p.y) < 80)
    )
  }
  const changeZoom = (delta) => {
    if (focused || gear.selfie) return
    zoom = delta === 0 ? 1 : clamp(zoom * (delta > 0 ? 1.18 : 1 / 1.18), 0.85, 2.8)
  }
  on(window, 'blur', () => keys.clear())
  on(window, 'keydown', (e) => {
    const key = e.key.toLowerCase()
    if (trip || !keyset.includes(key) || e.ctrlKey || e.metaKey || e.altKey) return
    if (callbacks.blocked()) return
    keys.add(key)
    if (key !== 'shift') {
      leaveDesk()
      cancelSwing()
      returning = false
      path = []
      e.preventDefault()
    }
  })
  on(window, 'keyup', (e) => keys.delete(e.key.toLowerCase()))
  on(canvas, 'pointermove', (e) => {
    const p = point(e)
    hover = hit(p)
    canvas.style.cursor = hover || overManager(p) ? 'pointer' : 'crosshair'
  })
  on(canvas, 'pointerleave', () => (hover = null))
  on(canvas, 'click', (e) => {
    if (trip || callbacks.blocked()) return
    const p = point(e),
      object = hit(p)
    if (gear.item === 'camera') {
      if (!object) path = route(player, p)
    } else if (overManager(p)) callbacks.manager?.()
    else if (object?.owner) callbacks.desk?.(object.owner)
    else if (object === officeDoor) enterOffice()
    else if (object?.id) callbacks.area(object.id)
    else if (object)
      callbacks.select(
        object.i,
        Math.abs(p.x - object.x) <= 23 && p.y >= object.y - 44 && p.y <= object.y - 14
      )
    else {
      if (sitting) callbacks.stand?.()
      leaveDesk()
      cancelSwing()
      returning = false
      path = route(player, p)
    }
  })
  on(
    canvas,
    'wheel',
    (e) => {
      if (!callbacks.blocked()) {
        e.preventDefault()
        changeZoom(-e.deltaY)
      }
    },
    { passive: false }
  )
  function resize() {
    const nextRatio = Math.min(2, window.devicePixelRatio || 1)
    if (ratio === nextRatio && width === canvas.clientWidth && height === canvas.clientHeight) return
    ratio = nextRatio
    width = canvas.clientWidth
    height = canvas.clientHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    first = true
    // Setting canvas.width clears the surface. Restore the matching world
    // transform immediately so a click in this frame can hit the visible desk.
    if (frame && base && width && height) draw(performance.now(), true)
  }
  function officeAnchor() {
    const bounds = canvas.getBoundingClientRect()
    return {
      x: bounds.left + ox + officeDoor.x * scale,
      y: bounds.top + oy + (officeDoor.y - 30) * scale,
    }
  }
  function inDoor(p) {
    return (
      !!p && Math.abs(p.x - officeDoor.x) < 25 && p.y >= officeDoor.y - 3 && p.y <= officeDoor.y + 27
    )
  }
  function sitAtDesk() {
    if (!base || focused || trip || gear.item) return false
    if (sitting) return true
    cancelSwing()
    keys.clear()
    returning = false
    sitting = true
    path = route(player, chairAt(bossDesk))
    return true
  }
  function leaveDesk() {
    if (!sitting) return false
    sitting = false
    path = []
    return true
  }
  // Approach through the center of the velvet runner rather than hugging
  // the backs of the chairs. A guest can turn back at any point on the walk.
  function entryPath(from, x) {
    const end = { x, y: officeDoor.y }
    if (from.x >= 930 && from.y < 420) return route(from, end)
    return [...route(from, { x, y: 400 }), end]
  }
  function exitPath(from, to) {
    if (!inDoor(from)) return route(from, to)
    const landing = { x: 890, y: 400 }
    return [{ x: from.x, y: 400 }, landing, ...route(landing, to)]
  }
  function enterOffice(seat = null) {
    const guest = people.get(seat)
    if (!base || focused || gear.item === 'camera' || trip || (seat !== null && !guest)) return false
    leaveDesk()
    cancelSwing()
    keys.clear()
    const home = inDoor(player) ? { x: 890, y: 390 } : { x: player.x, y: player.y }
    path = entryPath(player, guest ? 960 : 970)
    returning = false
    trip = { seat, key: guest?.key, home, hold: 0, inside: false }
    if (guest) {
      const d = desks[seat]
      const walker = arrivals.get(guest.key) || { x: d.x, y: d.y + 35, dir: 1 }
      const steps = []
      if (Math.abs(walker.x - d.x) < 57 && walker.y < d.y + 42) steps.push({ x: d.x, y: d.y + 60 })
      const start = steps.at(-1) || walker
      steps.push(...entryPath(start, 990))
      Object.assign(walker, { delay: 0, path: steps, guest: true, seat })
      arrivals.set(guest.key, walker)
      if (orderSwing?.key === guest.key) orderSwing = null
    }
    return true
  }
  function sendBack(key) {
    const walker = arrivals.get(key)
    if (!walker?.guest) return
    const d = desks[walker.seat]
    const exit = { x: d.x, y: d.y + 62 }
    walker.path = [...exitPath(walker, exit), { x: d.x, y: d.y + 35 }]
    walker.guest = false
    walker.returning = true
  }
  function leaveOffice() {
    if (!trip) return false
    const { key, home } = trip
    trip = null
    if (key) sendBack(key)
    keys.clear()
    path = exitPath(player, home)
    returning = !!path.length
    return true
  }
  function cancelOffice() {
    if (!trip || trip.inside) return false
    leaveOffice()
    callbacks.officeCancelled?.()
    return true
  }
  function checkThreshold(dt) {
    if (!trip || trip.inside || path.length || arrivals.get(trip.key)?.path.length) return
    if (!inDoor(player) || (trip.key && !inDoor(arrivals.get(trip.key)))) {
      cancelOffice()
      return
    }
    trip.hold += dt
    if (trip.hold < 0.26) return
    trip.inside = true
    callbacks.officeEntered?.()
  }
  function beginOrder(seat, key) {
    if (dismissed || atDesk || trip?.key === key || people.get(seat)?.key !== key) return
    if (callbacks.visit?.(seat, key) !== true) return
    if (dismissed || atDesk || cuffed) return
    const d = desks[seat]
    const sign = Math.sign(ellis().x - d.x) || 1
    orderSwing = { seat, key, age: 0, target: { x: d.x + sign * 11, y: d.y + 13 }, dir: -sign }
  }
  function advanceOrder(dt) {
    if (!orderSwing || focused) return
    const { seat, key } = orderSwing
    if (people.get(seat)?.key !== key || trip?.key === key) {
      orderSwing = null
      return
    }
    if (arrivals.has(key)) return
    const old = orderSwing.age
    orderSwing.age += dt
    if (old < contactTime && orderSwing.age >= contactTime) {
      orderSwing.reflex = reflex(key)
      callbacks.managerImpact?.(seat, key)
    }
    if (orderSwing?.age >= swingLength) orderSwing = null
  }
  function cancelSwing() {
    if (action) path = []
    action = null
  }
  function cancelPhoto() {
    shutter?.reject(new Error('Photo cancelled'))
    shutter = null
  }
  function capture() {
    if (gear.item !== 'camera' || shutter || !base || !width || !height)
      return Promise.reject(new Error('Camera unavailable'))
    return new Promise((resolve, reject) => {
      shutter = { resolve, reject }
    })
  }
  function closestSeat() {
    let best = 92,
      seat = null
    for (const d of desks) {
      if (!people.has(d.i)) continue
      const dist = Math.hypot(d.x - player.x, d.y + 24 - player.y)
      if (dist < best) {
        seat = d.i
        best = dist
      }
    }
    return seat
  }
  // The break-room cutaway already made contact. Only replay the recoil
  // for visible workers, without starting another action or visit.
  function breakImpact(keys) {
    if (!base || callbacks.suspended?.() || document.hidden) return
    const chosen = new Set(keys)
    for (const [seat, { key }] of people) {
      if (!chosen.has(key) || arrivals.get(key)?.delay > 0) continue
      reactions.set(key, { age: contactTime, reflex: reflex(key), dir: desks[seat].x > W / 2 ? 1 : -1 })
    }
  }
  function whip(index) {
    if (trip || gear.item !== 'whip' || focused || action || !base) return 'busy'
    const seat = index ?? closestSeat()
    if (seat === -1 && orderSwing) return 'busy'
    const a = seat === -1 && !dismissed ? supervisor : people.get(seat)
    leaveDesk()
    returning = false
    keys.clear()
    path = []
    if (!a) {
      action = { age: 0, target: { x: player.x + player.dir * 86, y: player.y - 32 } }
      return 'miss'
    }
    if (seat === -1) {
      // Freeze Ellis at his current world position, including mid-commute.
      // Approach along a walkable path until the cord can reach his sleeve.
      const at = ellis()
      const target = { x: at.x, y: at.y - 23 }
      if (distance(player, target) > 95) {
        path = route(player, at)
        while (path.length && distance(path.at(-1), target) < 76) path.pop()
      }
      action = { age: 0, seat, key: a.key, target, approach: !!path.length }
      if (!action.approach) player.dir = target.x > player.x ? 1 : -1
      return action.approach ? 'approach' : 'swing'
    }
    const d = desks[seat]
    const sign = Math.sign(player.x - d.x) || 1
    const target = { x: d.x + sign * 11, y: d.y + 13 }
    const approach = Math.hypot(player.x - d.x, player.y - d.y - 24) > 92
    if (approach) path = route(player, { x: d.x + sign * 64, y: d.y + 72 })
    action = { age: 0, seat, key: a.key, target, approach: approach || arrivals.has(a.key) }
    if (!action.approach) player.dir = target.x > player.x ? 1 : -1
    return action.approach ? 'approach' : 'swing'
  }
  function advanceSwing(dt) {
    if (!action || callbacks.blocked()) return
    if (action.approach) {
      if (path.length || arrivals.has(action.key)) return
      if (distance(player, action.target) > 109) {
        cancelSwing()
        return
      }
      action.approach = false
      player.dir = action.target.x > player.x ? 1 : -1
    }
    const lastAge = action.age
    action.age += dt
    if (action.age >= swingLength) {
      action = null
      return
    }
    if (lastAge < contactTime && action.age >= contactTime && action.key) {
      action.reflex = reflex(action.key)
      callbacks.impact?.(action.seat, action.key)
    }
  }
  function update({ agents, selectedKey: key, room, speech, gear: nextGear = {}, order, companion }) {
    agents = agents.filter((a) => !a.dismissed)
    if (
      trip &&
      (room !== previousFloor ||
        (trip.key && !agents.some((a) => a.key === trip.key && a.seat % 20 === trip.seat)))
    ) {
      if (!trip.inside) cancelOffice()
      else if (room !== previousFloor) trip = null
      else trip.key = null
    }
    // An order can be acknowledged immediately by managerImpact. Preserve the
    // follow-through on contact, but cancel superseded orders during wind-up.
    const nextDesk = !!order?.atDesk && !order.dismissed
    const nextDismissed = !!order?.dismissed
    if (orderId !== order?.id && orderSwing?.age < contactTime) orderSwing = null
    if (
      action?.seat === -1 &&
      (nextDismissed ||
        (action.age < contactTime &&
          (orderId !== order?.id || nextDesk !== atDesk || !!order?.cuffed !== cuffed)))
    )
      cancelSwing()
    if (nextDismissed || nextDesk || order?.cuffed) orderSwing = null
    orderId = order?.id
    patrol.update(room, agents, order)
    if (room !== previousFloor || nextDismissed) commute = null
    if (!nextDismissed && (nextDesk !== atDesk || (nextDesk && !commute))) routeManager(nextDesk)
    atDesk = nextDesk
    dismissed = nextDismissed
    cuffed = !!order?.cuffed
    balloons.update(
      dismissed ? agents : [...agents, supervisor],
      nextGear.item === 'camera' ? [] : speech
    )
    if (sitting && (room !== previousFloor || nextGear.item)) leaveDesk()
    if (room !== previousFloor || gear.item !== nextGear.item || gear.selfie !== nextGear.selfie) {
      cancelSwing()
      cancelPhoto()
      first = true
      if (nextGear.selfie) {
        const near = room === previousFloor ? desks[closestSeat()] : null
        const centerOfCrew = agents.length
          ? agents.reduce((x, a) => x + desks[a.seat % 20].x, 0) / agents.length
          : W / 2
        side = (near?.x ?? centerOfCrew) <= W / 2 ? -1 : 1
      }
    }
    if (returning && gear.item !== nextGear.item && nextGear.item) {
      path = []
      returning = false
    }
    gear = { ...nextGear }
    if (room !== previousFloor) {
      previousFloor = room
      returning = false
      aperture = 0
      orderSwing = null
      Object.assign(player, spawn)
      mia = null
      zoom = 1
      path = []
      arrivals.clear()
      reactions.clear()
      people.clear()
      first = true
      keys.clear()
    }
    if (companion) mia ??= createFollower(player)
    else mia = null
    const before = new Set([...people.values()].map((a) => a.key))
    people.clear()
    for (const a of agents) {
      const i = a.seat % 20
      if (!before.has(a.key)) {
        const d = desks[i],
          x = d.x + [68, -68, 76, 68, -68][i % 5]
        const hallway = Math.min(667, d.y + 63)
        arrivals.set(a.key, {
          x,
          y: 690,
          seat: i,
          dir: 1,
          delay: i * 0.055,
          path: [
            { x, y: hallway },
            { x: d.x, y: hallway },
            { x: d.x, y: d.y + 32 },
          ],
        })
      }
      const walking = arrivals.get(a.key)
      if (walking && walking.seat !== i) {
        const d = desks[i]
        walking.seat = i
        walking.guest = false
        walking.returning = true
        walking.path = [...exitPath(walking, { x: d.x, y: d.y + 62 }), { x: d.x, y: d.y + 35 }]
      }
      people.set(i, a)
    }
    for (const key of arrivals.keys()) if (!agents.some((a) => a.key === key)) arrivals.delete(key)
    for (const key of reactions.keys()) if (!agents.some((a) => a.key === key)) reactions.delete(key)
    if (action?.key && action.seat !== -1 && people.get(action.seat)?.key !== action.key) cancelSwing()
    selectedKey = key
  }
  function move(dt) {
    if (!trip && !sitting && (focused || callbacks.blocked())) {
      keys.clear()
      return false
    }
    const held = (a, b) => Number(keys.has(a) || keys.has(b))
    let dx = held('d', 'arrowright') - held('a', 'arrowleft'),
      dy = held('s', 'arrowdown') - held('w', 'arrowup')
    const speed =
      (sitting || trip || returning || keys.has('shift') || action?.approach ? 320 : 172) * dt
    if (path.length) {
      followPath(player, path, speed)
      return true
    }
    returning = false
    if (trip || sitting) return false
    const norm = Math.hypot(dx, dy)
    if (!norm) return false
    if (dx) player.dir = Math.sign(dx)
    const x = player.x + (dx * speed) / norm,
      y = player.y + (dy * speed) / norm
    if (passable(x, player.y)) player.x = x
    if (passable(player.x, y)) player.y = y
    return true
  }
  function headPosition(a) {
    if (focused || gear.item === 'camera') return null
    if (a.key === supervisor.key) {
      if (dismissed) return null
      const at = ellis()
      return { x: ox + at.x * scale, y: oy + (at.y - 62) * scale }
    }
    const entry = arrivals.get(a.key)
    if (entry?.delay > 0) return null
    const point = entry || desks[a.seat % 20]
    const hair = a.look === 2 || a.look === 6 ? 8 : 0
    const above = entry ? (a.crowned ? 82 : 54 + hair) : (a.crowned ? 40 : 18) + hair
    return { x: ox + point.x * scale, y: oy + (point.y - above) * scale }
  }
  function draw(now, resizing = false) {
    if (!resizing) frame = requestAnimationFrame(draw)
    // The executive overlay is transparent during its opening and closing
    // animation. Repaint the doorway after a resize even while motion is paused.
    const suspended = callbacks.suspended?.()
    if (
      (!resizing && (document.hidden || suspended)) ||
      !width ||
      !height ||
      (!first &&
        !shutter &&
        now - last <
          1000 /
            (keys.size || arrivals.size || reactions.size || path.length || action || orderSwing
              ? 50
              : 30))
    )
      return
    const dt = suspended ? 0 : Math.min(0.06, Math.max(0, (now - last) / 1000))
    last = now
    elapsed += dt
    const wasAtDoor = inDoor(player),
      walk = move(dt),
      t = elapsed
    mia?.step(dt)
    // A movement key can interrupt the return path at the threshold. Only
    // crossing into the doorway should open it again.
    if (
      walk &&
      !wasAtDoor &&
      !trip &&
      !returning &&
      !sitting &&
      !action &&
      gear.item !== 'camera' &&
      inDoor(player)
    )
      enterOffice()
    advanceSwing(dt)
    if (!suspended) advanceManager(dt)
    for (const [key, reaction] of reactions) {
      reaction.age += dt
      if (reaction.age >= contactTime + 0.3) reactions.delete(key)
    }
    const camera = gear.item === 'camera',
      selfie = camera && gear.selfie
    const n = trip || sitting ? null : closestSeat()
    if (n !== nearest) {
      nearest = n
      callbacks.nearest(n)
    }
    const fit = camera ? Math.max(width / W, height / H) : Math.min(width / W, height / H)
    const targetScale =
      fit * (selfie ? clamp(gear.zoom || 1, 1, 1.6) : focused ? 2.65 : camera ? Math.max(1, zoom) : zoom)
    const follow = selfie ? { x: player.x + side * W * 0.14, y: player.y - H * 0.45 } : focused || player
    // Follow the preview through a shutter press. Snapping to the end of an
    // in-progress zoom here used to change the composition while saving.
    const lerp = first ? 1 : 1 - Math.exp(-dt * 11)
    first = false
    scale += (targetScale - scale) * lerp
    function axis(size, total, p) {
      return size >= total * scale
        ? (size - total * scale) / 2
        : clamp(size * 0.5 - p * scale, size - total * scale, 0)
    }
    ox += (axis(width, W, follow.x) - ox) * lerp
    oy += (axis(height, H, follow.y) - oy) * lerp
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    c.fillStyle = background
    c.fillRect(0, 0, width, height)
    c.translate(ox, oy)
    c.scale(scale, scale)
    c.imageSmoothingEnabled = false
    c.drawImage(base, 0, 0)
    const doorNear =
      distance(player, officeDoor) < 80 ||
      [...arrivals.values()].some((e) => (e.guest || e.returning) && distance(e, officeDoor) < 80)
    aperture = clamp(aperture + (doorNear ? 1 : -1) * dt * 5, 0, 1)
    doorway(c, aperture, !camera && hover === officeDoor)
    const playerSeated = sitting && !path.length
    for (const d of staffDesks) {
      if (d === bossDesk ? !playerSeated : !managerSeated()) staffChair(c, d)
      if (!camera && hover === d) {
        c.strokeStyle = '#ffe6a5'
        c.lineWidth = 3
        c.strokeRect(d.x - 57, d.y - 46, 114, 107)
      }
    }
    for (const a of areas)
      if (!camera && hover === a) {
        c.strokeStyle = '#ffe6a5'
        c.lineWidth = 3
        c.strokeRect(a.x - 54, a.y - 77, 108, 154)
      }
    for (const d of desks) {
      const a = people.get(d.i)
      if (!camera && (hover === d || (a && (a.key === selectedKey || d.i === nearest)))) {
        const color = a?.key === selectedKey && a ? '#74ffd1' : '#ffe8a1'
        rounded(c, d.x - 58, d.y - 49, 116, 102, 10, color + '35')
        for (const dx of [-1, 1])
          for (const dy of [-1, 1]) {
            const x = d.x + dx * 58,
              y = d.y + dy * 50
            rect(c, x, y, -dx * 15, -dy * 4, color)
            rect(c, x, y, -dx * 4, -dy * 15, color)
          }
      }
      station(c, d)
      if (!a) {
        chair(c, d)
        continue
      }
      screen(c, d, a, t)
      const entry = arrivals.get(a.key)
      if (entry) {
        animateArrival(entry, dt)
        if (!entry.guest && !entry.path.length) arrivals.delete(a.key)
        else chair(c, d)
      }
      if (!arrivals.has(a.key)) {
        const swing =
          action?.key === a.key ? action : orderSwing?.key === a.key ? orderSwing : reactions.get(a.key)
        const { dx, dy } = flinch(swing, swing?.dir || player.dir)
        person(c, d.x, d.y + 35, a, t, false, true, 1, 2.2, { dx, dy })
        if (a.crowned === true)
          c.drawImage(crown, d.x - 17 + dx, d.y + dy - (a.look === 2 || a.look === 6 ? 44 : 37), 34, 20)
        if (!camera && a.slacking && !dy) {
          const y = d.y - 30 + Math.round(Math.sin(t * 2 + d.i) * 3)
          rounded(c, d.x - 58, y, 35, 21, 6, '#343059')
          mono(c, 'Zzz', d.x - 40, y + 15, '#e5ddff', 14)
        }
        if (!camera && (a.state === 'approval' || a.state === 'failed')) {
          const y = d.y - 38 + Math.round(Math.sin(t * 3) * 2)
          rounded(c, d.x + 33, y, 20, 21, 6, colors[a.state])
          mono(c, '!', d.x + 43, y + 16, '#302e3b', 16)
        }
      }
    }
    for (const a of people.values()) {
      const e = arrivals.get(a.key)
      if (e && e.delay <= 0) {
        const reaction = reactions.get(a.key)
        const { dx, dy } = flinch(reaction, reaction?.dir || e.dir)
        person(c, e.x, e.y, a, t, !!e.path.length, false, e.dir, 2, { dx, dy })
        if (a.crowned === true)
          c.drawImage(crown, Math.round(e.x) - 17 + dx, Math.round(e.y) - 80 + dy, 34, 20)
      }
    }
    const patrolAt = ellis()
    const aisle = [player, ...[...arrivals.values()].filter((e) => e.guest || e.returning)]
    if (mia) aisle.push(mia)
    if (!dismissed) aisle.push(patrolAt)
    const boxes = balloons.draw(now, width, height, headPosition)
    const obscured = boxes.length
      ? (x, y, w) => covered(boxes, ox + x * scale, oy + y * scale, w * scale, 22 * scale, 3)
      : null
    for (const d of desks) {
      const a = people.get(d.i)
      if (a && !camera && !arrivals.get(a.key)?.guest) {
        const inFront = aisle.some((p) => Math.abs(p.x - d.x) < 61 && p.y > d.y + 35 && p.y < d.y + 121)
        tag(
          c,
          inFront || action?.key === a.key || orderSwing?.key === a.key ? { x: d.x, y: d.y - 109 } : d,
          a,
          selectedKey === a.key,
          nearest === d.i,
          hover === d,
          obscured
        )
      }
    }
    if (mia && !selfie) drawMia(c, mia.x, mia.y, t, mia.walking, mia.dir)
    if (!dismissed)
      drawSupervisor(
        c,
        patrolAt,
        commute || action?.seat === -1
          ? {
              dx: commute?.dir || patrol.state.dx,
              walking: !!commute?.path.length && action?.seat !== -1,
            }
          : patrol.state,
        t,
        !camera && !obscured?.(patrolAt.x - 34, patrolAt.y + 4, 68),
        orderSwing && !arrivals.has(orderSwing.key) ? orderSwing : null,
        flinch(action?.seat === -1 ? action : null, player.dir),
        cuffed,
        managerSeated()
      )
    if (path.length && !camera) {
      const goal = path.at(-1)
      c.strokeStyle = '#fff8d8'
      c.lineWidth = 2
      c.beginPath()
      c.arc(goal.x, goal.y, 7 + Math.sin(t * 9) * 2, 0, Math.PI * 2)
      c.stroke()
    }
    if (selfie) {
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      c.fillStyle = '#36204121'
      c.fillRect(0, 0, width, height)
      portrait(
        c,
        width,
        height,
        manager,
        gear.pose || 'neutral',
        clamp(gear.zoom || 1, 1, 1.6),
        t,
        side,
        !!mia
      )
    } else {
      const item = shutter || trip ? null : gear.item
      person(
        c,
        player.x,
        player.y,
        manager,
        t,
        walk && !playerSeated,
        playerSeated,
        playerSeated ? 1 : player.dir,
        playerSeated ? 2.2 : 2.35,
        {
          item: camera ? null : item,
        }
      )
      if (item) heldProp(c, player, t, item, action?.approach ? null : action, manager.color)
    }
    if (shutter) {
      try {
        const image = document.createElement('canvas')
        image.width = canvas.width
        image.height = canvas.height
        image.getContext('2d').drawImage(canvas, 0, 0)
        shutter.resolve(image)
      } catch (e) {
        shutter.reject(e)
      }
      shutter = null
      // Keep the held prop visible in the viewfinder for the shutter frame.
      if (!selfie) heldProp(c, player, t, 'camera', null, manager.color)
    }
    checkThreshold(dt)
    if (camera || playerSeated || inDoor(player)) return
    const py = player.y - 77 + Math.sin(4 * t) * 2
    c.fillStyle = '#fff3b6'
    c.beginPath()
    c.moveTo(player.x - 6, py)
    c.lineTo(player.x + 6, py)
    c.lineTo(player.x, py + 6)
    c.fill()
  }
  resize()
  frame = requestAnimationFrame(draw)
  return {
    resize,
    update,
    whip,
    breakImpact,
    capture,
    sitAtDesk,
    leaveDesk,
    enterOffice,
    leaveOffice,
    cancelOffice,
    officeAnchor,
    zoom: changeZoom,
    focus(i) {
      if (i !== null) {
        leaveDesk()
        cancelOffice()
      }
      cancelSwing()
      focused = desks[i]
      if (focused) {
        path = []
        returning = false
      }
    },
    dispose() {
      cancelOffice()
      cancelSwing()
      cancelPhoto()
      cancelAnimationFrame(frame)
      controller.abort()
      balloons.dispose()
      base = null
    },
  }
}
