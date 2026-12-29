import * as THREE from 'three'
import { buildWorld } from './world.js'
import { createPeople } from './characters.js'
import { createCompanion3D } from './companion3d.js'
import { createSpeech } from './speech.js'
import { createGear3D } from './props3d.js'
import { createPatrol, supervisor } from './patrol.js'
import { createEntrance, createRoutes } from './entrance3d.js'

const { clamp, degToRad, radToDeg, lerp } = THREE.MathUtils
const walkCodes = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
])
const radius = 0.26
const origin = () => ({ x: 0, z: 8.35, yaw: 0, tilt: 0.16, fov: 68 })
const overview = () => ({ x: 0, z: 0, yaw: degToRad(15), tilt: degToRad(46), zoom: 1 })
const neutral = {
  breakImpact() {},
  whip() {
    return 'miss'
  },
  capture() {
    return null
  },
  enterOffice: () => false,
  leaveOffice: () => false,
  cancelOffice: () => false,
  update() {},
  setMode() {},
  focus() {},
  resize() {},
  zoom() {},
  dispose() {},
}

// Use an axis sweep for sliding along furniture. A substep is shorter than the
// radius, so a dropped frame cannot send the player through a thin partition.
export function movePlayer(player, dx, dz, colliders) {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.1))
  const blocked = (x, z) =>
    colliders.some((b) => {
      const ex = x - clamp(x, b.minX, b.maxX),
        ez = z - clamp(z, b.minZ, b.maxZ)
      return ex * ex + ez * ez < radius * radius
    })
  for (let i = 0; i < steps; i++) {
    const x = clamp(player.x + dx / steps, -14 + radius, 14 - radius)
    const z = clamp(player.z + dz / steps, -10 + radius, 10 - radius)
    if (!blocked(x, player.z)) player.x = x
    if (!blocked(player.x, z)) player.z = z
  }
}

export function nearestSeat(player, desks, occupied) {
  let best = 1.95,
    result = null
  for (const seat of occupied) {
    const d = desks[seat]
    if (!d) continue
    const distance = Math.hypot(player.x - d.x, player.z - clamp(player.z, d.z - 0.12, d.z + 0.94))
    if (distance < best) {
      best = distance
      result = seat
    }
  }
  return result
}

// A long lens keeps parallel desk rows visually aligned in management view
// while preserving a continuous projection for first-person transitions.
// Project the room corners onto the camera axes to fit any desktop aspect.
export function fitOverview(state, aspect) {
  const yaw = state.yaw,
    pitch = state.tilt
  const sy = Math.sin(yaw),
    cy = Math.cos(yaw),
    sp = Math.sin(pitch),
    cp = Math.cos(pitch)
  const slope = Math.tan(degToRad(10))
  let distance = 0
  for (const x of [-14, 14])
    for (const z of [-10, 10])
      for (const y of [-1.3, 2.3]) {
        const depth = x * sy + z * cy
        const lateral = Math.abs(x * cy - z * sy)
        const vertical = Math.abs(y * cp - depth * sp)
        const along = y * sp + depth * cp
        distance = Math.max(distance, along + Math.max(lateral / aspect, vertical) / slope)
      }
  return distance * 1.035
}

function highlight(color, opacity) {
  const shape = new THREE.Shape()
  function cornerRect(path, w, h, r) {
    path.moveTo(-w + r, -h)
    path.lineTo(w - r, -h)
    path.quadraticCurveTo(w, -h, w, -h + r)
    path.lineTo(w, h - r)
    path.quadraticCurveTo(w, h, w - r, h)
    path.lineTo(-w + r, h)
    path.quadraticCurveTo(-w, h, -w, h - r)
    path.lineTo(-w, -h + r)
    path.quadraticCurveTo(-w, -h, -w + r, -h)
  }
  cornerRect(shape, 1.29, 1.21, 0.26)
  const hole = new THREE.Path()
  cornerRect(hole, 1.22, 1.14, 0.19)
  shape.holes.push(hole)
  const mesh = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.visible = false
  return mesh
}

function disposeRing(mesh) {
  mesh?.removeFromParent()
  mesh?.material.dispose()
  mesh?.geometry.dispose()
}

function isInput(el) {
  return !!el?.isContentEditable || !!el?.closest?.('textarea, input, select, [contenteditable="true"]')
}

export function create3D(canvas, callbacks = {}) {
  let stopped = false,
    frame = 0,
    renderer,
    world,
    entrance,
    orderId,
    managerOrder = {},
    floorId,
    deskPose = null,
    pendingSit = false,
    approach = null,
    route,
    people,
    companion,
    props,
    balloons,
    resizeObserver,
    selectedRing,
    hoverRing
  const cleanup = new AbortController()
  const original = { cursor: canvas.style.cursor, touchAction: canvas.style.touchAction }
  const scene = new THREE.Scene()
  const patrol = createPatrol((i, key) => {
    if (
      !managerOrder.dismissed &&
      !managerOrder.atDesk &&
      !managerOrder.cuffed &&
      entrance.guest()?.key !== key &&
      callbacks.visit?.(i, key) === true
    )
      props.managerSwing(i, key)
  })
  const camera = new THREE.PerspectiveCamera(20, 1, 0.035, 400)
  const keys = new Set()
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const rotation = new THREE.Euler(0, 0, 0, 'YXZ')
  const pose = new THREE.Object3D()
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let gear = {},
    agents = [],
    occupied = new Set(),
    selected = null,
    nearby = null,
    focused = null,
    hover = null
  let mode = 'iso',
    iso = overview(),
    fp = origin(),
    drag = null,
    pointer = null,
    pendingPick = false
  let elapsed = 0,
    last = 0,
    nextFrame = 0,
    lastPick = -1,
    transition = null,
    dirty = true
  let fitted = 0,
    currentZoom = 1,
    currentFov = fp.fov,
    stride = 0,
    bob = 0
  const selfie = () => gear.item === 'camera' && gear.selfie
  const walking = () => mode === 'first' || selfie()
  const blocked = () => focused !== null || callbacks.blocked?.() || isInput(document.activeElement)

  function dispose() {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(frame)
    cleanup.abort()
    resizeObserver?.disconnect()
    release()
    Object.assign(canvas.style, original)
    disposeRing(selectedRing)
    disposeRing(hoverRing)
    balloons?.dispose()
    companion?.dispose()
    props?.dispose()
    people?.dispose()
    world?.dispose()
    renderer?.dispose()
    if (nearby !== null) callbacks.nearest?.(null)
  }
  function fail(error) {
    if (stopped) return
    console.error('Office renderer stopped', error)
    dispose()
    queueMicrotask(() => callbacks.error?.('3D rendering is unavailable. You can keep working in 2D.'))
  }
  function on(target, type, fn, options = {}) {
    target.addEventListener(type, fn, { ...options, signal: cleanup.signal })
  }
  function resize() {
    if (stopped) return
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight)
    const ratio = Math.min(window.devicePixelRatio || 1, 1.65, Math.sqrt(2_000_000 / (w * h)))
    if (
      camera.userData.viewportWidth === w &&
      camera.userData.viewportHeight === h &&
      renderer.getPixelRatio() === ratio
    )
      return
    // A camera toggle and a ResizeObserver can report the same change. Avoid
    // clearing the WebGL surface twice while the viewfinder is on screen.
    renderer.setDrawingBufferSize(w, h, ratio)
    nextFrame = 0
    camera.aspect = w / h
    camera.userData.viewportHeight = h
    camera.userData.viewportWidth = w
    dirty = true
    pendingPick = true
  }
  function beginTransition(duration) {
    transition = reduceMotion.matches
      ? null
      : {
          start: elapsed,
          duration,
          pos: camera.position.clone(),
          quat: camera.quaternion.clone(),
          fov: camera.fov,
          distance: camera.userData.distance || 1,
        }
    keys.clear()
    release()
    hover = null
    pendingPick = true
  }
  function setMode(next) {
    if (stopped || !['first', 'iso'].includes(next) || (mode === next && focused === null)) return
    cancelOffice()
    approach = null
    props.cancel()
    if (gear.item === 'camera') transition = null
    else if (last) beginTransition(0.69)
    mode = next
    focused = null
    dirty = true
  }
  function focus(seat) {
    if (stopped || focused === seat) return
    if (seat !== null && (!Number.isInteger(seat) || !world.desks[seat])) return
    if (seat !== null) {
      cancelOffice()
      leaveDesk()
      approach = null
    }
    props.cancel()
    if (last && !selfie()) beginTransition(0.56)
    focused = seat
  }
  function officeAnchor() {
    const rect = canvas.getBoundingClientRect()
    const p = new THREE.Vector3(0, 1.74, -11.83).project(camera)
    if (!Number.isFinite(p.x + p.y) || Math.abs(p.z) > 1)
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    return {
      x: rect.left + rect.width * clamp((1 + p.x) * 0.5, 0, 1),
      y: rect.top + rect.height * clamp((1 - p.y) * 0.5, 0, 1),
    }
  }
  function deskAnchor(id) {
    const desk = world.privateDesks[id]
    if (!desk) return null
    const rect = canvas.getBoundingClientRect()
    const p = new THREE.Vector3(desk.x, 2.25, desk.z - 0.31).project(camera)
    return { x: rect.left + ((1 + p.x) * rect.width) / 2, y: rect.top + ((1 - p.y) * rect.height) / 2 }
  }
  function sitAtDesk() {
    if (stopped || focused !== null || gear.item) return false
    if (deskPose) return true
    // The office may still be returning a guest. Finish that walk before seating.
    pendingSit = entrance.busy()
    if (pendingSit) return true
    approach = null
    props.cancel()
    reset()
    if (mode === 'iso') zoom(0)
    else beginTransition(0.52)
    deskPose = { ...world.privateDesks.boss.chair, sitting: true, yaw: 0 }
    return true
  }
  function leaveDesk() {
    if (pendingSit) {
      pendingSit = false
      return true
    }
    if (!deskPose || stopped) return false
    deskPose = null
    if (mode === 'first') beginTransition(0.48)
    return true
  }
  function enterOffice(seat = null) {
    if (stopped || focused !== null || gear.item === 'camera') return false
    leaveDesk()
    approach = null
    const guest = agents.find((a) => a.seat % 20 === seat)
    if (!entrance.enter(seat, guest && people.guestLocation(guest.key))) return false
    props.cancel()
    props.cancelManager()
    reset()
    if (mode === 'iso') zoom(0)
    return true
  }
  function leaveOffice() {
    if (stopped) return false
    reset()
    nextFrame = 0
    return entrance.leave()
  }
  function cancelOffice() {
    return !stopped && entrance.cancel()
  }
  function update({
    agents: next = [],
    selectedKey = null,
    speech,
    gear: equipment = {},
    room,
    order,
    companion: following = false,
  }) {
    if (stopped) return
    if (companion && (!following || floorId !== room)) {
      companion.dispose()
      companion = null
    }
    if (following)
      companion ??= createCompanion3D(scene, (p, dx, dz) => movePlayer(p, dx, dz, world.colliders))
    agents = next.filter((a) => !a.dismissed)
    entrance.sync(room, agents)
    if (floorId !== room || equipment.item) leaveDesk()
    if (
      floorId !== room ||
      equipment.item !== 'whip' ||
      order?.dismissed ||
      orderId !== order?.id ||
      managerOrder.atDesk !== order?.atDesk
    )
      approach = null
    floorId = room
    managerOrder = { ...order }
    if (orderId !== order?.id) {
      props.cancelManager()
      if (props.targetingManager()) props.cancel()
    }
    orderId = order?.id
    const priorSelfie = selfie()
    gear = { ...equipment }
    if (!!selfie() !== !!priorSelfie) {
      transition = null
      reset()
    }
    if (gear.item === 'camera') transition = null
    patrol.update(room, agents, order)
    props.sync(gear, room, agents, managerOrder)
    balloons.update(
      managerOrder.dismissed ? agents : [...agents, supervisor],
      gear.item === 'camera' ? [] : speech
    )
    occupied = new Set(agents.map((a) => a.seat % 20))
    selected = selectedKey
    pendingPick = true
  }
  function zoom(delta) {
    if (stopped || focused !== null || selfie() || !Number.isFinite(delta)) return
    if (delta === 0) {
      beginTransition(0.36)
      iso = overview()
      fp.fov = 68
      dirty = true
    } else if (mode === 'iso') {
      iso.zoom = clamp(iso.zoom * Math.pow(1.17, delta), 0.82, 4.8)
    } else fp.fov = clamp(fp.fov - 6 * delta, 36, 85)
    pendingPick = true
  }

  function press(event) {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      blocked() ||
      isInput(event.target)
    )
      return
    if (!walkCodes.has(event.code)) return
    if (!event.code.startsWith('Shift')) {
      if (leaveDesk()) callbacks.stand?.()
      approach = null
    }
    keys.add(event.code)
    if (!event.code.startsWith('Shift')) event.preventDefault()
  }
  function release() {
    if (drag && canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id)
    drag = null
  }
  function reset() {
    keys.clear()
    release()
    pointer = hover = null
    pendingPick = false
  }
  function down(e) {
    if (isInput(document.activeElement) && !callbacks.blocked?.()) document.activeElement.blur()
    if (blocked() || drag || !e.isPrimary || ![0, 2].includes(e.button)) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, button: e.button, moved: false }
    canvas.setPointerCapture(e.pointerId)
  }
  function move(e) {
    if (!e.isPrimary) return
    pointer = { x: e.clientX, y: e.clientY }
    pendingPick = true
    if (!drag || e.pointerId !== drag.id || blocked()) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    drag.x = e.clientX
    drag.y = e.clientY
    hover = null
    if (walking()) {
      const sensitivity = 0.0038 * (fp.fov / 68)
      fp.yaw -= dx * sensitivity
      fp.tilt = clamp(fp.tilt + dy * sensitivity, -1.36, 1.36)
    } else if (drag.button === 2) {
      iso.yaw = clamp(iso.yaw - dx * 0.005, -0.9, 0.9)
      iso.tilt = clamp(iso.tilt + dy * 0.005, 0.47, 1.26)
      dirty = true
    } else {
      const unit = (2 * fitted * Math.tan(degToRad(10))) / Math.max(1, canvas.clientHeight) / currentZoom
      pan(-dx * unit, (-dy * unit) / Math.sin(iso.tilt))
    }
  }
  function up(e) {
    if (drag?.id !== e.pointerId) return
    const click = !drag.moved && drag.button === 0 && !blocked()
    release()
    if (!click) return
    const hit = pick(e.clientX, e.clientY)
    if (gear.item === 'camera') return
    if (deskPose && hit?.desk === 'boss') {
      callbacks.desk?.('boss')
      return
    }
    if (leaveDesk()) {
      callbacks.stand?.()
      if (!hit || hit.desk === 'boss') return
    }
    if (hit?.area === 'throne') enterOffice()
    else if (hit?.desk) callbacks.desk?.(hit.desk)
    else if (hit?.manager && !managerOrder.dismissed) callbacks.manager?.()
    else if (hit?.seat !== undefined) callbacks.select?.(hit.seat, hit.display === true)
    else if (hit?.area) callbacks.area?.(hit.area)
  }
  function pick(x, y) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    ndc.set(((x - rect.left) * 2) / rect.width - 1, 1 - ((y - rect.top) * 2) / rect.height)
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return null
    ray.setFromCamera(ndc, camera)
    const targets = []
    scene.traverseVisible((obj) => {
      if (
        obj.userData.seat !== undefined ||
        obj.userData.area ||
        obj.userData.manager ||
        obj.userData.desk
      )
        targets.push(obj)
    })
    const hits = ray.intersectObjects(targets, true)
    for (const hit of hits) {
      let obj = hit.object,
        target = null
      while (obj) {
        if (!obj.visible) {
          target = null
          break
        }
        if (
          obj.userData.seat !== undefined ||
          obj.userData.area ||
          obj.userData.manager ||
          obj.userData.desk
        )
          target = obj.userData
        obj = obj.parent
      }
      if (target) return { ...target, display: hit.object.userData.display === true }
    }
    return null
  }
  function pan(x, z) {
    const c = Math.cos(iso.yaw),
      s = Math.sin(iso.yaw)
    iso.x = clamp(iso.x + c * x + s * z, -13, 13)
    iso.z = clamp(iso.z - s * x + c * z, -9, 9)
  }
  // A targeted order from the manager panel can originate across the
  // floor. Approach through an aisle and aim before starting the swing.
  function followEllis() {
    const target = people.managerLocation()
    if (!target || managerOrder.dismissed) return 'miss'
    const start = { x: fp.x, z: fp.z }
    const distance = Math.hypot(start.x - target.x, start.z - target.z)
    let waypoints = distance >= 1.25 && distance < 2.73 ? [start] : null
    if (!waypoints) {
      const candidates = []
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8
        const x = target.x + 2.14 * Math.cos(a),
          z = target.z + 2.14 * Math.sin(a)
        if (Math.abs(x) < 13.6 && Math.abs(z) < 9.72)
          candidates.push({
            x,
            z,
            cost: Math.hypot(x - start.x, z - start.z) + (target.sit && z < 9 ? 20 : 0),
          })
      }
      for (const p of candidates.sort((a, b) => a.cost - b.cost)) {
        waypoints = route(start, p)
        if (waypoints) break
      }
    }
    if (!waypoints) return 'miss'
    approach = { waypoints: waypoints.slice(1), target }
    reset()
    return 'approach'
  }
  function advanceApproach(dt) {
    const { waypoints, target } = approach
    const point = waypoints[0]
    if (point) {
      const distance = Math.hypot(point.x - fp.x, point.z - fp.z)
      const fraction = Math.min(1, (dt * 6.5) / Math.max(0.001, distance))
      fp.x += (point.x - fp.x) * fraction
      fp.z += (point.z - fp.z) * fraction
      if (fraction === 1) waypoints.shift()
    }
    const aim = waypoints[0] || target
    const delta = Math.atan2(fp.x - aim.x, fp.z - aim.z) - fp.yaw
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta))
    const smooth = 1 - Math.exp(-dt * 14)
    fp.yaw += turn * smooth
    fp.tilt += ((point ? 0.07 : target.sit ? 0.29 : 0.11) - fp.tilt) * smooth
    if (!point && Math.abs(turn) < 0.08) {
      approach = null
      props.whip(-1, fp, true)
    }
  }
  function navigate(dt) {
    if (approach) {
      advanceApproach(dt)
      bob = 0
      return
    }
    if (entrance.step(dt)) {
      reset()
      pendingPick = true
      bob = 0
      return
    }
    if (pendingSit && !entrance.busy()) sitAtDesk()
    if (blocked()) {
      reset()
      return
    }
    const pressed = (a, b) => Number(keys.has(a) || keys.has(b))
    const x = pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft')
    const z = pressed('KeyS', 'ArrowDown') - pressed('KeyW', 'ArrowUp')
    const len = Math.hypot(x, z)
    const step = (dt * (pressed('ShiftLeft', 'ShiftRight') ? 6.5 : 3.5)) / (len || 1)
    if (len) {
      pendingPick = true
      if (walking()) {
        const c = Math.cos(fp.yaw),
          s = Math.sin(fp.yaw)
        const ox = fp.x,
          oz = fp.z
        movePlayer(fp, step * (x * c + z * s), step * (z * c - x * s), world.colliders)
        stride += Math.hypot(fp.x - ox, fp.z - oz) * 5.4
        if (gear.item !== 'camera') entrance.crossed()
      } else pan((x * step * 2) / currentZoom, (z * step * 2) / currentZoom)
    }
    const wave = len && !reduceMotion.matches ? Math.sin(stride) * 0.026 : 0
    bob = lerp(bob, wave, Math.min(1, dt * 16))
  }

  function position(dt) {
    let fov
    camera.userData.mode = focused === null ? (walking() ? 'first' : mode) : 'focus'
    camera.userData.photo = gear.item === 'camera'
    if (focused !== null) {
      const desk = world.desks[focused]
      pose.position.set(desk.x + 0.04, 1.225, desk.z + 0.46)
      pose.quaternion.setFromEuler(rotation.set(-0.06, 0.06, 0, 'YXZ'))
      fov = clamp(2 * radToDeg(Math.atan(Math.max(0.431, 0.712 / camera.aspect) / 0.665)), 58, 115)
    } else if (deskPose && mode === 'first') {
      pose.position.set(deskPose.x, 1.48, deskPose.z)
      pose.quaternion.setFromEuler(rotation.set(-0.17, 0, 0, 'YXZ'))
      fov = 72
    } else if (selfie()) {
      fov = 62 / gear.zoom || 62
      pose.position.set(fp.x, 1.74 + bob, fp.z)
      pose.quaternion.setFromEuler(rotation.set(-fp.tilt, fp.yaw, 0, 'YXZ'))
    } else if (mode === 'first') {
      currentFov = lerp(currentFov, fp.fov, reduceMotion.matches ? 1 : 1 - Math.exp(-15 * dt))
      fov = currentFov
      pose.position.set(fp.x, 1.66 + bob, fp.z)
      pose.quaternion.setFromEuler(rotation.set(-fp.tilt, fp.yaw, 0, 'YXZ'))
    } else {
      if (dirty) {
        fitted = fitOverview(iso, camera.aspect)
        dirty = false
      }
      currentZoom = lerp(currentZoom, iso.zoom, reduceMotion.matches ? 1 : 1 - Math.exp(-15 * dt))
      fov = 2 * radToDeg(Math.atan(Math.tan(degToRad(10)) / currentZoom))
      pose.quaternion.setFromEuler(rotation.set(-iso.tilt, iso.yaw, 0, 'YXZ'))
      pose.position.set(0, 0, fitted).applyQuaternion(pose.quaternion)
      pose.position.x += iso.x
      pose.position.y += 1.3
      pose.position.z += iso.z
      camera.far = Math.max(400, fitted + 180)
    }
    const distance = focused !== null ? 0.665 : walking() ? 3 : fitted
    if (transition) {
      const u = clamp((elapsed - transition.start) / transition.duration, 0, 1)
      const a = u * u * (3 - 2 * u)
      // The management camera can be a hundred metres from the workstation.
      // Ease the distance logarithmically so its last metre does not jump.
      const ratio = distance / transition.distance
      const alpha = Math.abs(ratio - 1) < 0.001 ? a : (Math.pow(ratio, a) - 1) / (ratio - 1)
      camera.position.lerpVectors(transition.pos, pose.position, alpha)
      camera.userData.distance = lerp(transition.distance, distance, alpha)
      if (transition.pos.y < 3 && pose.position.y < 3) {
        camera.position.y +=
          Math.sin(Math.PI * a) * Math.min(3, transition.pos.distanceTo(pose.position) * 0.55)
      }
      camera.quaternion.slerpQuaternions(transition.quat, pose.quaternion, a)
      camera.fov = lerp(transition.fov, fov, a)
      if (u === 1) {
        transition = null
        pendingPick = true
      }
    } else {
      camera.userData.distance = distance
      camera.position.copy(pose.position)
      camera.quaternion.copy(pose.quaternion)
      camera.fov = fov
    }
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  function mark(ring, seat) {
    const desk = world.desks[seat]
    ring.visible = !!desk && focused === null && gear.item !== 'camera'
    if (desk) ring.position.set(desk.x, 0.032, desk.z + 0.405)
  }

  function render(now) {
    if (stopped) return
    frame = requestAnimationFrame(render)
    if (document.hidden || callbacks.suspended?.() || now < nextFrame) return
    const zooming =
      mode === 'iso' ? Math.abs(currentZoom - iso.zoom) > 0.001 : Math.abs(currentFov - fp.fov) > 0.01
    const moving =
      approach ||
      entrance.busy() ||
      props.active() ||
      transition ||
      (pendingPick && pointer) ||
      keys.size ||
      drag ||
      (zooming && focused === null)
    const fps = moving ? 45 : focused !== null || (!agents.length && !selfie() && !companion) ? 12 : 30
    nextFrame = now + 1000 / fps - 0.5
    const dt = last ? Math.min(0.08, (now - last) / 1000) : 1 / 60
    last = now
    elapsed += dt
    try {
      navigate(dt)
      position(dt)
      world.update(elapsed, dt, agents, camera, focused)
      const hold = !!approach || props.targetingManager()
      if (
        focused === null &&
        !props.managerActive() &&
        !entrance.busy() &&
        !managerOrder.dismissed &&
        !managerOrder.atDesk &&
        !managerOrder.cuffed &&
        !people.commuting() &&
        !hold
      )
        patrol.step(dt)
      people.update(elapsed, dt, agents, selected, camera, entrance.guest(), managerOrder, hold)
      updateGear(dt, false)
      const boxes = balloons.draw(
        now,
        camera.userData.viewportWidth,
        camera.userData.viewportHeight,
        (a) => (focused === null ? people.headPosition(a.key, camera) : null)
      )
      people.hideCoveredLabels(boxes, camera)
      const near = mode === 'first' ? nearestSeat(fp, world.desks, occupied) : null
      if (near !== nearby) {
        nearby = near
        callbacks.nearest?.(near)
      }
      if (pendingPick && pointer && !drag && !transition && elapsed - lastPick > 0.1) {
        hover = pick(pointer.x, pointer.y)
        pendingPick = false
        lastPick = elapsed
      }
      const active = agents.find((a) => a.key === selected)
      const seat = active ? active.seat % 20 : null
      mark(selectedRing, seat)
      mark(hoverRing, hover?.seat !== seat ? hover?.seat : null)
      const cursor = blocked() ? 'default' : drag?.moved ? 'grabbing' : hover ? 'pointer' : 'grab'
      if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor
      renderer.render(scene, camera)
      props.overlay(renderer)
    } catch (error) {
      fail(error)
    }
  }

  function updateGear(dt, capture) {
    props.draw({
      camera,
      companion,
      first: mode === 'first',
      fp: deskPose || fp,
      dt,
      t: elapsed,
      focused: focused !== null,
      capture,
      reduced: reduceMotion.matches,
    })
  }
  function whip(seat) {
    if (stopped || focused !== null) return 'miss'
    if (
      entrance.busy() ||
      approach ||
      props.targetingManager() ||
      (seat === -1 && props.managerActive())
    )
      return 'busy'
    leaveDesk()
    if (seat === -1 && mode === 'first' && gear.item === 'whip') return followEllis()
    return props.whip(seat, fp, mode === 'first')
  }
  function capture() {
    if (
      stopped ||
      focused !== null ||
      gear.item !== 'camera' ||
      !canvas.clientWidth ||
      !canvas.clientHeight ||
      renderer.getContext().isContextLost()
    )
      return null
    // Copy in the same task as the draw because the WebGL buffer is
    // discarded after presentation. Never capture DOM chat, props or HUD.
    position(0)
    world.update(elapsed, 0, agents, camera)
    people.update(elapsed, 0, agents, null, camera, entrance.guest(), managerOrder)
    selectedRing.visible = hoverRing.visible = false
    updateGear(0, true)
    renderer.render(scene, camera)
    props.overlay(renderer)
    const photo = document.createElement('canvas')
    photo.width = canvas.width
    photo.height = canvas.height
    try {
      photo.getContext('2d', { alpha: false }).drawImage(canvas, 0, 0)
    } finally {
      // Present the same viewfinder again before the browser composites the
      // frame. The held camera used to disappear for a frame at every shot.
      if (!selfie()) {
        updateGear(0, false)
        renderer.render(scene, camera)
      }
      nextFrame = 0
    }
    return photo
  }
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'low-power',
    })
    renderer.setClearColor(0x1b2b3f)
    renderer.toneMapping = THREE.NoToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    world = buildWorld(scene)
    entrance = createEntrance(world, fp, callbacks)
    route = createRoutes(world.colliders)
    people = createPeople(scene, world, patrol)
    props = createGear3D(scene, people, callbacks)
    balloons = createSpeech(canvas)
    selectedRing = highlight(0x61fbd3, 1)
    hoverRing = highlight(0xffefb1, 0.88)
    scene.add(selectedRing, hoverRing)
    resize()
    canvas.style.touchAction = 'none'
    on(window, 'keydown', press)
    on(window, 'keyup', (e) => keys.delete(e.code))
    on(window, 'blur', reset)
    on(document, 'visibilitychange', reset)
    on(canvas, 'webglcontextlost', () => fail(new Error('WebGL context lost')))
    on(canvas, 'pointerdown', down)
    on(canvas, 'pointermove', move)
    on(canvas, 'pointerup', up)
    on(canvas, 'pointercancel', reset)
    on(canvas, 'pointerleave', () => {
      if (!drag) pointer = hover = null
    })
    on(canvas, 'lostpointercapture', () => {
      drag = null
    })
    on(canvas, 'contextmenu', (e) => e.preventDefault())
    on(
      canvas,
      'wheel',
      (e) => {
        if (blocked() || e.ctrlKey || !e.deltaY) return
        e.preventDefault()
        zoom(-Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) * (e.deltaMode ? 1 : 0.025)))
      },
      { passive: false }
    )
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)
    frame = requestAnimationFrame(render)
    return {
      update,
      setMode,
      focus,
      zoom,
      resize,
      breakImpact: props.breakImpact,
      whip,
      capture,
      portrait: (a) => people.portrait(renderer, a),
      officeAnchor,
      deskAnchor,
      sitAtDesk,
      leaveDesk,
      enterOffice,
      leaveOffice,
      cancelOffice,
      dispose,
    }
  } catch (error) {
    fail(error)
    return neutral
  }
}
