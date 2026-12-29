// Route over the same collision boxes as first-person walking. A route is
// requested only on an office visit. The grid is reused for that floor.
const pitch = 0.25,
  cols = 109,
  rows = 77
const point = (id) => ({ x: ((id % cols) - 54) * pitch, z: (Math.floor(id / cols) - 38) * pitch })
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const limit = (x, l, h) => Math.max(l, Math.min(h, x))
export const throughDoor = (p) => Math.abs(p.x) < 1.28 && p.z <= -9.4
const thresholdZ = -9.62

export function createRoutes(colliders) {
  const free = (x, z) =>
    !colliders.some((b) => {
      const dx = x - limit(x, b.minX, b.maxX),
        dz = z - limit(z, b.minZ, b.maxZ)
      return dx * dx + dz * dz < 0.26 ** 2
    })
  function clear(a, b) {
    const n = Math.max(1, Math.ceil(dist(a, b) / 0.065))
    for (let i = 1; i <= n; i++)
      if (!free(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) return false
    return true
  }
  let open
  function closest(p) {
    const centerX = Math.round(p.x / pitch) + 54,
      centerZ = Math.round(p.z / pitch) + 38
    let best = Infinity,
      result = -1
    for (let z = Math.max(0, centerZ - 3); z <= Math.min(rows - 1, centerZ + 3); z++) {
      for (let x = Math.max(0, centerX - 3); x <= Math.min(cols - 1, centerX + 3); x++) {
        const id = z * cols + x
        if (!open[id]) continue
        const a = point(id),
          d = dist(p, a)
        if (d < best && clear(p, a)) {
          best = d
          result = id
        }
      }
    }
    return result
  }
  return function path(from, to) {
    if (clear(from, to)) return [from, to]
    open ??= Uint8Array.from({ length: cols * rows }, (_, i) => {
      const p = point(i)
      return +free(p.x, p.z)
    })
    const start = closest(from),
      end = closest(to)
    if (start < 0 || end < 0) return null
    const prev = new Int16Array(cols * rows).fill(-1)
    const queue = [start]
    prev[start] = start
    for (let i = 0; i < queue.length && prev[end] < 0; i++) {
      const curr = queue[i]
      for (const next of [curr - cols, curr + cols, curr - 1, curr + 1]) {
        if (!open[next] || prev[next] >= 0 || Math.abs((curr % cols) - (next % cols)) > 1) continue
        prev[next] = curr
        queue.push(next)
      }
    }
    if (prev[end] < 0) return null
    const rev = [to]
    for (let id = end; id !== start; id = prev[id]) rev.push(point(id))
    rev.push(point(start))
    // Skip unnecessary grid corners on straight, unobstructed stretches.
    const path = [from]
    let i = rev.length - 1
    while (i >= 0) {
      let j = i
      while (j > 0 && clear(path.at(-1), rev[j - 1])) j--
      path.push(rev[j])
      i = j - 1
    }
    return path
  }
}

function track(path) {
  const edges = path.slice(1).map((p, i) => dist(path[i], p))
  const length = edges.reduce((a, b) => a + b, 0)
  return {
    length,
    at(u) {
      let rem = length * limit(u, 0, 1),
        i = 0
      while (i < edges.length - 1 && rem > edges[i]) rem -= edges[i++]
      const a = path[i],
        b = path[i + 1],
        k = edges[i] ? rem / edges[i] : 1
      return {
        x: a.x + (b.x - a.x) * k,
        z: a.z + (b.z - a.z) * k,
        yaw: Math.atan2(a.x - b.x, a.z - b.z),
      }
    },
  }
}

// One shared clock lets a guest and the player meet at opposite sides of the
// threshold even for desks on different sides of the building.
export function createEntrance(world, fp, callbacks) {
  const path = createRoutes(world.colliders)
  function approach(from, x) {
    const door = { x, z: thresholdZ }
    if (from.z < -8 && Math.abs(from.x) < 1.25) return [from, door]
    const aisle = path(from, { x, z: -7.64 })
    return aisle && [...aisle, door]
  }
  let trip,
    guest,
    room,
    staff = []
  function sync(next, agents) {
    const stale = guest && !agents.some((a) => a.key === guest.key && a.seat % 20 === guest.seat)
    const cancelled = trip?.phase === 'enter' && (next !== room || stale)
    if (next !== room || (stale && trip?.phase !== 'inside')) {
      trip = guest = null
      fp.walk = 0
    } else if (stale) {
      // Dismissing a guest in the office still leaves the player inside.
      guest = null
      trip.visitor = null
    }
    room = next
    staff = agents
    if (cancelled) callbacks.officeCancelled?.()
  }
  function enter(seat = null, current) {
    if (trip?.phase === 'enter' || trip?.phase === 'inside') return false
    const agent = seat === null ? null : staff.find((a) => a.seat % 20 === seat)
    if (seat !== null && !agent) return false
    const route = approach({ x: fp.x, z: fp.z }, agent ? -0.51 : 0)
    if (!route) return false
    const player = track(route)
    let visitor, returning
    if (agent) {
      const desk = world.desks[seat]
      const start = { x: desk.x, z: desk.z + 0.94 }
      // Stand and slip out sideways, clearing the chair before taking an aisle.
      const side = { x: desk.x + (desk.x > 0 ? -1.72 : 1.72), z: desk.z + 1.29 }
      const direct = current && dist(current, start) > 0.6 && approach(current, 0.51)
      const fromChair = approach(side, 0.51)
      if (!fromChair) return false
      returning = track([start, ...fromChair])
      visitor = direct ? track(direct) : returning
      guest = { key: agent.key, seat, sit: direct ? 0 : 1, walk: 0, stride: 0, ...visitor.at(0) }
    } else guest = null
    trip = {
      phase: 'enter',
      player,
      visitor,
      returning,
      time: 0,
      duration: limit(0.7 + Math.max(player.length, visitor?.length || 0) / 8, 1, 3.75),
    }
    return true
  }
  function crossed() {
    if (trip || !throughDoor(fp)) return
    trip = { phase: 'inside' }
    callbacks.officeEntered?.()
  }
  function leave() {
    if (trip?.phase !== 'inside') return false
    const player = track([
      { x: fp.x, z: fp.z },
      { x: 0, z: -7.3 },
    ])
    trip = {
      phase: 'leave',
      player,
      visitor: guest ? trip.returning : null,
      time: 0,
      duration: limit(0.6 + (trip.returning?.length || 0) / 8, 1.1, 3.6),
    }
    return true
  }
  function cancel() {
    if (trip?.phase !== 'enter') return false
    fp.walk = 0
    if (guest) {
      trip.phase = 'cancel'
      trip.duration = Math.max(0.25, trip.time)
      trip.time = 0
      trip.from = guest.progress || 0
    } else trip = null
    callbacks.officeCancelled?.()
    return true
  }
  function step(dt) {
    if (!trip || trip.phase === 'inside') return false
    const { phase, player, visitor, duration } = trip
    const u = Math.min(1, (trip.time += dt) / duration)
    if (phase !== 'cancel') {
      const p = player.at(phase === 'leave' ? Math.min(1, (u * duration) / 1.1) : u)
      const angle = p.yaw - fp.yaw,
        blend = 1 - Math.exp(-dt * 13)
      fp.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * blend
      fp.tilt += (0.04 - fp.tilt) * blend
      fp.stride = (fp.stride || 0) + dist(p, fp) * 4.4
      fp.walk = Math.min(1, dist(p, fp) * 10)
      fp.x = p.x
      fp.z = p.z
    }
    if (guest && visitor) {
      const progress = phase === 'enter' ? u : (1 - u) * (trip.from ?? 1)
      const point = visitor.at(progress)
      Object.assign(guest, point, {
        progress,
        sit: phase === 'enter' && visitor !== trip.returning ? 0 : limit(1 - progress * 10, 0, 1),
        walk: Math.min(1, progress * 14, (1 - progress) * 14),
        stride: visitor.length * progress * 4.8,
      })
      if (phase !== 'enter') guest.yaw += Math.PI
      guest.yaw *= 1 - guest.sit
    }
    if (u === 1) {
      fp.walk = 0
      if (phase === 'enter') {
        trip.phase = 'inside'
        callbacks.officeEntered?.()
      } else trip = guest = null
    }
    return true
  }
  return { enter, leave, crossed, cancel, sync, step, guest: () => guest, busy: () => !!trip }
}
