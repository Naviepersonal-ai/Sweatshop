// The floor manager follows local orders, never a provider worker.
// Locations live on the intersections of four aisles and four desk rows, so
// the same patrol can be drawn in pixel and world units without path searches.
export const supervisor = Object.freeze({
  key: '__manager',
  name: 'Ellis',
  role: 'Floor manager',
  color: '#9462cf',
  look: 7,
  state: 'manager',
})

export function duty(order) {
  if (order.dismissed) return 'Off floor'
  if (order.cuffed) return order.atDesk ? 'Cuffed at desk' : 'Cuffed'
  if (order.atDesk) return 'Desk duty'
  if (order.key) return 'On assignment'
  return order.paused ? 'Patrol paused' : 'On patrol'
}
export function offPatrol(order) {
  return !!(order?.dismissed || order?.cuffed || order?.atDesk)
}

function priority(state) {
  if (state === 'approval' || state === 'failed') return 2
  if (state === 'waiting') return 1
  return 0
}

function stand(seat) {
  const col = seat % 5
  return { x: col < 2 ? col : col - 1, y: Math.floor(seat / 5), dir: col < 2 ? -1 : 1 }
}

// The cross aisle remains free of desks and rolled-out chairs.
export function location(patrol, desks) {
  const first = desks[0]
  const y = first.y !== undefined ? 'y' : 'z'
  const dx = desks[1].x - first.x
  const dy = desks[5][y] - first[y]
  return {
    x: first.x + (0.5 + patrol.x) * dx,
    [y]: first[y] + (patrol.y + (y === 'y' ? 0.54 : 0.57)) * dy,
  }
}

export function createPatrol(onVisit) {
  const rounds = new Map()
  let target,
    room,
    elapsed,
    wait,
    cursor,
    order,
    visited,
    agents = []
  const state = {}
  function reset(next) {
    room = next
    rounds.clear()
    target = null
    order = undefined
    visited = undefined
    elapsed = cursor = 0
    wait = 1.8
    Object.assign(state, { x: 1, y: 3, dx: 0, dy: -1, walking: false, stride: 0, checking: false })
  }
  reset()
  function update(floor, staff, nextOrder) {
    if (floor !== room) reset(floor)
    agents = staff.filter((a) => !a.dismissed)
    if (order?.id !== nextOrder?.id || offPatrol(nextOrder)) {
      target = null
      wait = 0
      state.checking = false
      state.walking = false
    }
    order = nextOrder
    for (const key of rounds.keys()) if (!agents.some((a) => a.key === key)) rounds.delete(key)
    if (target?.key && !agents.some((a) => a.key === target.key && a.seat % 20 === target.seat)) {
      target = null
      state.checking = false
      wait = 0
    }
  }
  function choose() {
    if (order?.key && visited !== order.id) {
      const a = agents.find((x) => x.key === order.key)
      if (a) {
        const seat = a.seat % 20
        return { ...stand(seat), seat, key: a.key, request: order.id }
      }
    }
    let best = -Infinity
    let goal
    for (const a of agents) {
      const seat = a.seat % 20
      const { x, y, dir } = stand(seat)
      const age = elapsed - (rounds.get(a.key) ?? -30)
      if (age < 13 && !(a.slacking && order?.auto)) continue
      const distance = Math.abs(state.x - x) + Math.abs(state.y - y)
      // A newly blocked desk gets attention first. Waiting time eventually
      // outweighs urgency so other workers get a turn too.
      const score =
        age + priority(a.state) * 24 - distance * 2 + (a.slacking && order?.auto && age > 2 ? 120 : 0)
      if (score > best) {
        goal = { x, y, dir, key: a.key, seat }
        best = score
      }
    }
    if (goal) return goal
    // With no desks due, keep walking the perimeter of the office.
    const seat = [10, 0, 4, 19, 15][cursor++ % 5]
    return stand(seat)
  }
  function step(dt) {
    if (offPatrol(order)) return
    if (
      order?.paused &&
      (!order.key || visited === order.id || !agents.some((a) => a.key === order.key))
    )
      return
    elapsed += dt
    if (wait > 0) {
      wait -= dt
      return
    }
    if (!target) {
      target = choose()
      state.checking = false
    }
    // Finish the current aisle before turning, including after reassignment.
    const vertical = !Number.isInteger(state.y) || (Number.isInteger(state.x) && state.y !== target.y)
    const axis = vertical ? 'y' : 'x'
    const gap = target[axis] - state[axis]
    if (gap !== 0) {
      const n = Math.min(Math.abs(gap), dt * (target.request != null ? 1.5 : 0.89))
      state.dx = vertical ? 0 : Math.sign(gap)
      state.dy = vertical ? Math.sign(gap) : 0
      state[axis] = Math.abs(gap) <= n ? target[axis] : state[axis] + Math.sign(gap) * n
      state.stride += n * 18
      state.walking = true
      if (state.x !== target.x || state.y !== target.y) return
    }
    const desk = target
    target = null
    state.walking = false
    state.checking = !!desk.key
    state.dx = desk.dir
    state.dy = -0.62
    wait = desk.key ? 3.1 : 0.55
    if (desk.key) {
      if (desk.request != null) visited = desk.request
      rounds.set(desk.key, elapsed)
      onVisit?.(desk.seat, desk.key)
    }
  }
  return { state, update, step }
}

// Give the first reflex a consistent character and rotate subsequent
// reactions. Maps stay bounded even with frequent staff changes.
export function createReflex() {
  const next = new Map()
  return (key) => {
    const n = next.get(key) ?? Array.from(key).reduce((v, c) => (v * 33 + c.codePointAt(0)) % 5, 0)
    if (next.size >= 128 && !next.has(key)) next.delete(next.keys().next().value)
    next.set(key, (n + 1) % 5)
    return n
  }
}
