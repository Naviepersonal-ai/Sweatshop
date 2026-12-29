import * as THREE from 'three'
import { createManager } from './characters.js'
import { createReflex, supervisor } from './patrol.js'

const { sin, cos, PI } = Math
const { clamp, smoothstep } = THREE.MathUtils
const up = new THREE.Vector3(0, 1, 0)
const touch = 0.38
const duration = 0.89
const reach = 3.2
const pieces = 34

// Forward and lateral components in the walking player's horizontal plane.
// Aiming a swing behind the player or across the room is a miss.
export function inReach(fp, point) {
  const x = point.x - fp.x,
    z = point.z - fp.z
  const length = Math.hypot(x, z)
  return length < reach && -(x * sin(fp.yaw) + z * cos(fp.yaw)) > length * 0.52
}

export function swingPhase(age) {
  const wind = sin(PI * clamp(age / 0.33, 0, 1))
  const cast = smoothstep(age, 0.155, touch) * (1 - smoothstep(age, touch + 0.05, duration))
  const hit = Math.max(0, age - touch)
  const flinch = age < touch ? 0 : sin(PI * clamp(hit / 0.34, 0, 1)) * Math.exp(-3.7 * hit) * 1.7
  return { wind, cast, hit, flinch }
}

const skin = 0xedb583
const teal = 0x387687
const ink = 0x242035
const brass = 0xffba4c
const cream = 0xffedc4

// Reuse the same primitives across the grip, lens, dials and gesture fingers.
function parts() {
  const cube = new THREE.BoxGeometry()
  const tube = new THREE.CylinderGeometry(1, 1, 1, 12)
  const soft = new THREE.SphereGeometry(1, 10, 8)
  const shades = new Map()
  function make(parent, geometry, color, x, y, z, w, h, d) {
    if (!shades.has(color))
      shades.set(
        color,
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.63,
          flatShading: true,
          metalness: color === brass ? 0.36 : 0,
        })
      )
    const mesh = new THREE.Mesh(geometry, shades.get(color))
    mesh.position.set(x, y, z)
    mesh.scale.set(w, h, d)
    parent.add(mesh)
    return mesh
  }
  const box = (parent, ...args) => make(parent, cube, ...args)
  const oval = (parent, ...args) => make(parent, soft, ...args)
  const round = (parent, color, x, y, z, r, h) => make(parent, tube, color, x, y, z, r, h, r)
  return { box, oval, round }
}

function cameraBody({ box, round, oval }) {
  const camera = new THREE.Group()
  camera.name = 'Pocket camera'
  box(camera, ink, 0, 0, 0, 0.296, 0.168, 0.106)
  for (const s of [-1, 1]) {
    box(camera, cream, 0, s * 0.084, 0, 0.302, 0.031, 0.113)
    box(camera, brass, s * 0.15, 0.038, 0, 0.022, 0.03, 0.052)
  }
  box(camera, 0x5b4339, 0.11, 0, 0, 0.074, 0.135, 0.133)
  for (let i = 0; i < 6; i++) box(camera, 0x392b2e, 0.081 + i * 0.011, 0, -0.069, 0.005, 0.126, 0.005)
  round(camera, ink, -0.113, 0.108, 0, 0.028, 0.02)
  round(camera, brass, 0.101, 0.106, 0, 0.029, 0.017)
  round(camera, 0xf05f50, 0.101, 0.118, 0, 0.02, 0.009)
  box(camera, ink, -0.012, 0.114, 0, 0.087, 0.053, 0.09)
  box(camera, 0x4e7290, -0.012, 0.116, 0.048, 0.054, 0.025, 0.009)
  for (const [d, r, c] of [
    [0.064, 0.075, ink],
    [0.078, 0.069, brass],
    [0.093, 0.064, ink],
    [0.103, 0.046, 0x265370],
  ]) {
    round(camera, c, -0.026, 0, -d, r, 0.019).rotation.x = PI / 2
  }
  oval(camera, 0x61d7f6, -0.04, 0.018, -0.113, 0.011, 0.008, 0.006)
  box(camera, 0x172137, -0.035, 0, 0.056, 0.188, 0.125, 0.01)
  box(camera, 0x4d8286, -0.035, 0, 0.064, 0.17, 0.106, 0.01)
  box(camera, 0x204354, -0.035, -0.026, 0.071, 0.17, 0.053, 0.006)
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      box(camera, cream, -0.035 + s * 0.038, t * 0.026, 0.076, 0.018, 0.004, 0.004)
      box(camera, cream, -0.035 + s * 0.045, t * 0.021, 0.076, 0.004, 0.014, 0.004)
    }
  oval(camera, brass, 0.094, 0.021, 0.068, 0.014, 0.014, 0.008)
  return camera
}

function ridingCrop({ round }) {
  const grip = new THREE.Group()
  grip.name = 'Braided whip'
  round(grip, ink, 0, 0, 0, 0.028, 0.338)
  for (let i = 0; i < 10; i++) {
    round(grip, i % 2 ? 0x7d4226 : 0xb56837, 0, -0.127 + i * 0.028, 0, 0.031, 0.029).rotation.z =
      i % 2 ? 0.2 : -0.2
  }
  for (const s of [-1, 1]) round(grip, brass, 0, 0.162 * s, 0, 0.041, 0.035)
  round(grip, ink, 0, 0.203, 0, 0.026, 0.051)
  round(grip, brass, 0, 0.232, 0, 0.026, 0.011)
  return grip
}

function handModel({ box, oval }) {
  const hand = new THREE.Group()
  hand.name = 'Manager grip'
  const arm = box(hand, teal, 0.067, -0.137, 0.088, 0.126, 0.298, 0.13)
  arm.rotation.set(-0.57, 0, 0.43)
  const cuff = box(hand, cream, 0.037, -0.076, 0.053, 0.125, 0.04, 0.13)
  cuff.rotation.copy(arm.rotation)
  oval(hand, skin, 0.031, -0.006, 0.01, 0.067, 0.079, 0.064)
  for (let i = 0; i < 4; i++) oval(hand, skin, -0.011, -0.047 + 0.029 * i, -0.004, 0.045, 0.018, 0.048)
  oval(hand, skin, -0.022, 0.036, 0.038, 0.024, 0.045, 0.024).rotation.z = 0.74
  return hand
}

// A single instanced, tapered strand. The tip lags the grip until the end
// of the cast, then a wave runs back along the line as it coils again.
function lashPath() {
  const cord = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1, 7),
    new THREE.MeshStandardMaterial({ roughness: 0.74, flatShading: true }),
    pieces
  )
  cord.name = 'Whip cord'
  cord.frustumCulled = false
  cord.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const transform = new THREE.Object3D()
  const dir = new THREE.Vector3(),
    prev = new THREE.Vector3(),
    next = new THREE.Vector3()
  const slack = new THREE.Vector3(),
    delta = new THREE.Vector3(),
    side = new THREE.Vector3()
  for (let i = 0; i < pieces; i++)
    cord.setColorAt(
      i,
      new THREE.Color(i >= pieces - 3 ? 0xffbc4b : i % 6 === 0 ? 0xd98749 : i % 2 ? 0x6e321f : 0x4a271f)
    )
  function draw(origin, goal, angle, wind, cast, first, age) {
    const s = first ? 0.34 : 1
    const forwardX = -sin(angle),
      forwardZ = -cos(angle)
    side.set(cos(angle), 0, -sin(angle))
    prev.copy(origin)
    delta.subVectors(goal, origin)
    for (let i = 0; i < pieces; i++) {
      const u = (i + 1) / pieces
      const coil = u * PI * 3.4
      const vertical = 0.13 * sin(u * PI * 2) - 0.64 * u + 0.27 * (cos(coil) - 1) + wind * u * 0.67
      const forward = (0.17 * sin(coil) + 0.52 * u) * (1 - wind * 0.84)
      slack.copy(origin).addScaledVector(side, s * (0.24 * sin(coil) - 0.17 * u))
      slack.x += s * forward * forwardX
      slack.z += s * forward * forwardZ
      slack.y += s * vertical
      const tension = cast * (1 - 0.41 * u * (1 - cast))
      const wave = Math.sin(PI * u) * tension
      next.copy(origin).addScaledVector(delta, u)
      next.y += (0.15 + (1 - cast) * (0.56 + 0.45 * sin(9 * u - age * 31))) * wave
      next.addScaledVector(side, wave * (1 - cast) * 0.74 * sin(u * 7 - age * 19))
      next.lerp(slack, 1 - tension)
      dir.subVectors(next, prev)
      const length = dir.length()
      transform.position.lerpVectors(prev, next, 0.5)
      transform.quaternion.setFromUnitVectors(up, dir.normalize())
      const r = (first ? 0.0125 : 0.032) * (1 - 0.52 * u)
      transform.scale.set(r, length + r * 0.69, r)
      transform.updateMatrix()
      cord.setMatrixAt(i, transform.matrix)
      prev.copy(next)
    }
    cord.instanceMatrix.needsUpdate = true
  }
  return { cord, draw }
}

function burst() {
  const stars = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(),
    new THREE.MeshBasicMaterial(),
    12
  )
  stars.frustumCulled = false
  stars.name = 'Contact sparks'
  const local = new THREE.Object3D()
  const point = new THREE.Vector3()
  for (let i = 0; i < stars.count; i++)
    stars.setColorAt(i, new THREE.Color([0xffdc5f, 0xffffff, 0xff9836][i % 3]))
  function draw(target, camera, hit, first) {
    const progress = clamp(hit / 0.38, 0, 1)
    const unit = first ? 0.71 : 1.4
    stars.position.copy(target)
    stars.quaternion.copy(camera.quaternion)
    for (let i = 0; i < stars.count; i++) {
      const a = (i * PI) / 6 + 0.031
      const dist = unit * (0.21 + 0.43 * Math.sqrt(progress)) * (1 + 0.26 * (i % 2))
      point.set(cos(a) * dist, sin(a) * dist, 0.083)
      local.position.copy(point)
      local.rotation.z = a
      const size = unit * (1 - progress * progress)
      local.scale.set(size * (i % 2 ? 0.16 : 0.24), size * 0.045, size * 0.03)
      local.updateMatrix()
      stars.setMatrixAt(i, local.matrix)
    }
    stars.instanceMatrix.needsUpdate = true
  }
  return { stars, draw }
}

function makeFingers(rig, parts) {
  const fingers = new THREE.Group()
  rig.limbs[0].hand.add(fingers)
  const digits = []
  for (let i = 0; i < 4; i++) {
    const finger = parts.oval(
      fingers,
      skin,
      -0.04 + i * 0.027,
      -0.141,
      0,
      0.015,
      0.048 - i * 0.002,
      0.02
    )
    digits.push(finger)
  }
  return function gesture(pose) {
    fingers.visible = pose === 'wave' || pose === 'peace'
    if (!fingers.visible) return
    const peace = pose === 'peace'
    for (const [i, digit] of digits.entries()) {
      digit.visible = !peace || i === 0 || i === 3
      digit.rotation.z = (i - 1.5) * (peace ? 0.34 : 0.11)
      digit.scale.y = peace ? 0.067 : 0.049
    }
  }
}

// The portrait is an articulated model rendered with its own short lens.
// This keeps the close-up clear if the player backs into a partition.
function portraitStage() {
  const stage = new THREE.Scene()
  const lens = new THREE.PerspectiveCamera(60, 1, 0.05, 6)
  const key = new THREE.DirectionalLight(0xffebcb, 1.64)
  key.position.set(-3, 4, 5)
  const rim = new THREE.DirectionalLight(0xfad192, 1.75)
  rim.position.set(3, 4, -4)
  stage.add(key, rim, new THREE.HemisphereLight(0xfff7f0, 0xe9dbf7, 1.73))
  function frame(aspect, zoom, pair) {
    lens.aspect = aspect
    const width = pair && aspect >= 1.1 ? 2.36 : 1.89
    const h = Math.max(
      width / Math.max(0.25, aspect),
      1.79 / (1 + 0.55 * (clamp(zoom || 1, 1, 1.6) - 1))
    )
    // Keep the bottom cropped even when a tall window needs extra headroom.
    const y = 2.14 - 0.35 * h
    lens.position.set(0, pair ? Math.max(y, 0.56 * h + 0.08) : y, 1.44)
    lens.fov = THREE.MathUtils.radToDeg(2 * Math.atan(h / (2 * lens.position.z)))
    lens.updateProjectionMatrix()
  }
  return { stage, lens, frame }
}

function managerPose(rig, gesture, pose, t, wind, cast, camera) {
  const { hip, torso, head, eyes, limbs } = rig
  const selfie = !!pose
  const lean = pose === 'peace' ? 0.105 : pose === 'wave' ? -0.073 : 0
  hip.position.set(0, 0.959, 0)
  torso.rotation.set(
    -0.014 + 0.011 * sin(2.18 * t),
    selfie ? 0.12 : 0.41 * wind - 0.26 * cast,
    lean * 0.4
  )
  head.rotation.set(0.028, selfie ? -0.13 : -0.04, lean)
  eyes.scale.y = selfie ? 1 : 1 - 0.92 * Math.max(0, 1 - Math.abs((t % 4.1) - 0.056) / 0.056)
  gesture(pose)
  for (const { s, arm, elbow, hand } of limbs) {
    const raised = pose === 'flex' || (s < 0 && (pose === 'wave' || pose === 'peace'))
    const extending = selfie && s > 0 && !raised
    if (raised) {
      const flex = pose === 'flex'
      arm.rotation.set(0.15, 0.19 * s, (flex ? 1.6 : 1.18) * s)
      elbow.rotation.set(0.09, 0, (flex ? 1.96 : 1.64) * s)
      hand.rotation.set(0, 0, (flex ? -0.3 : 0.24) * s + (pose === 'wave' ? 0.29 * sin(5 * t) : 0))
    } else if (extending) {
      arm.rotation.set(0.81, -0.21, 0.43)
      elbow.rotation.set(0.47, 0, 0)
      hand.rotation.set(-0.24, 0, 0)
    } else if (!selfie && s > 0) {
      arm.rotation.set(0.34 + 1.07 * cast + 0.34 * wind, 0.28, 0.23 + 0.95 * wind)
      elbow.rotation.set((camera ? 1.7 : 1.19) + 0.61 * wind - 0.93 * cast, 0, 0)
      hand.rotation.set(0, 0, 0)
    } else {
      arm.rotation.set(-0.13, 0, 0.073 * s)
      elbow.rotation.set(0.28, 0, 0)
      hand.rotation.set(0, 0, 0)
    }
  }
}

export function createGear3D(scene, people, callbacks = {}) {
  const root = new THREE.Group()
  root.name = 'Office gear'
  scene.add(root)
  const shapes = parts()
  const rig = createManager()
  const reflex = createReflex()
  const manager = rig.mesh
  const portrait = portraitStage()
  const gesture = makeFingers(rig, shapes)
  const grip = ridingCrop(shapes),
    cameraProp = cameraBody(shapes),
    hand = handModel(shapes)
  const rope = lashPath(),
    sparks = burst()
  const { cord } = rope,
    { stars } = sparks
  root.add(manager, hand, grip, cord, stars, cameraProp)
  // Ellis uses the free hand opposite the clipboard. The prop has an
  // independent timeline so a player swing cannot claim a manager impact.
  const staffProp = new THREE.Group()
  staffProp.name = 'Manager equipment'
  staffProp.visible = false
  scene.add(staffProp)
  const spare = grip.clone(),
    strand = lashPath(),
    flash = burst()
  spare.name = 'Manager grip handle'
  strand.cord.name = 'Manager cord'
  flash.stars.name = 'Manager sparks'
  staffProp.add(spare, strand.cord, flash.stars)
  let task
  function cancelManager() {
    task = null
    staffProp.visible = false
  }
  function managerSwing(seat, key) {
    if (disposed || task || !roster.some((a) => a.key === key && a.seat % 20 === seat && !a.dismissed))
      return false
    task = { seat, key, age: 0, landed: false }
    return true
  }
  function drawManager(dt, camera, reduced, hidden) {
    staffProp.visible = false
    if (!task || hidden || people.arriving(task.key)) return
    task.age += dt
    if (task.age >= duration) return cancelManager()
    const { age, key, seat } = task
    const { wind, cast, hit, flinch } = swingPhase(age)
    const yaw = people.managerGrip(wind, cast, gripPoint)
    if (
      yaw === false ||
      !people.sleeve(key, aim, reduced ? 0 : flinch, task.reflex) ||
      gripPoint.distanceTo(aim) > reach
    )
      return cancelManager()
    staffProp.visible = true
    spare.position.copy(gripPoint)
    spare.rotation.set(-0.25 + 0.91 * wind - 0.83 * cast, yaw, -0.18 + 0.25 * wind - 0.12 * cast, 'YXZ')
    spare.translateY(0.05)
    spare.localToWorld(tip.set(0, 0.231, 0))
    strand.draw(tip, aim, yaw, wind, cast, false, age)
    flash.stars.visible = age >= touch && hit < 0.38
    if (flash.stars.visible) flash.draw(aim, camera, hit, false)
    if (age >= touch && !task.landed) {
      task.landed = true
      task.reflex = reflex(key)
      callbacks.managerImpact?.(seat, key)
    }
  }
  const aim = new THREE.Vector3(),
    gripPoint = new THREE.Vector3(),
    tip = new THREE.Vector3()
  const previous = new THREE.Vector3()
  const pivot = new THREE.Quaternion(),
    tiltQ = new THREE.Quaternion(),
    tilt = new THREE.Euler()
  let gear = {},
    room,
    roster = [],
    reactions = null,
    swing = null,
    perch = null,
    disposed = false
  let dismissed = false
  function sync(next = {}, floor, agents, order = {}) {
    dismissed = !!order.dismissed
    if (room !== floor) reactions = null
    if (dismissed || order.atDesk || order.cuffed) cancelManager()
    if (room !== floor || gear.item !== next.item) {
      swing = null
      perch = null
    }
    if (
      swing?.key &&
      (swing.seat === -1
        ? dismissed
        : !agents.some((a) => !a.dismissed && a.key === swing.key && a.seat % 20 === swing.seat))
    )
      cancel()
    if (
      task &&
      (room !== floor ||
        !agents.some((a) => a.key === task.key && a.seat % 20 === task.seat && !a.dismissed))
    )
      cancelManager()
    room = floor
    roster = agents.filter((a) => !a.dismissed)
    gear = { ...next }
  }
  // The cutaway owns its contact. Only pose visible workers here, with
  // no prop, target acquisition, impact event or visit to another desk.
  function breakImpact(keys) {
    if (disposed) return
    const chosen = new Set(keys)
    const workers = roster
      .filter((a) => chosen.has(a.key) && people.guestLocation(a.key))
      .map(({ key }) => ({ key, motion: reflex(key) }))
    reactions = workers.length ? { workers, age: 0 } : null
  }
  function cancel() {
    swing = perch = null
  }
  function whip(seat, fp, first) {
    if (disposed || gear.item !== 'whip') return 'miss'
    if (swing) return 'busy'
    if (seat === -1) {
      // Ellis is only targetable explicitly. Generic swings still select
      // occupied worker stations and never add the manager to the roster.
      if (dismissed || !people.sleeve(supervisor.key, aim, 0, 0, true) || (first && !inReach(fp, aim)))
        return 'miss'
      swing = { age: 0, seat: -1, key: supervisor.key, landed: false }
      if (!first) perch = { x: aim.x + 1.4, z: Math.min(9.59, aim.z + 0.82) }
      return 'swing'
    }
    let worker
    let best = Infinity
    for (const a of roster) {
      if (Number.isInteger(seat) && a.seat % 20 !== seat) continue
      if (!people.sleeve(a.key, aim) || (first && !inReach(fp, aim))) continue
      const distance = Math.hypot(aim.x - fp.x, aim.z - fp.z)
      if (distance < best) {
        worker = a
        best = distance
      }
    }
    swing = { age: 0, seat: worker ? worker.seat % 20 : null, key: worker?.key, landed: false }
    if (worker && !first) {
      people.sleeve(worker.key, aim)
      // The overview manager stands beside the chair, clear of the next row.
      perch = { x: aim.x + 1.32, z: aim.z + 0.96 }
    }
    return worker ? 'swing' : 'miss'
  }
  function draw({ camera, first, fp, dt, t, focused, capture = false, reduced = false, companion }) {
    if (reactions) {
      if (reduced || (reactions.age += dt) >= 0.34) reactions = null
      else {
        const { flinch } = swingPhase(touch + reactions.age)
        for (const { key, motion } of reactions.workers) people.sleeve(key, aim, flinch, motion)
      }
    }
    const photo = gear.item === 'camera'
    drawManager(dt, camera, reduced, focused || photo || capture)
    const selfie = photo && gear.selfie
    const whip = gear.item === 'whip'
    const stage = selfie ? portrait.stage : root
    const compact = companion && selfie && camera.aspect < 1.1
    companion?.draw(
      {
        camera,
        fp: !selfie && !first && perch ? { ...perch, yaw: 0.95 } : fp,
        dt,
        t,
        focused,
        reduced,
        compact,
      },
      selfie ? portrait.stage : null
    )
    if (manager.parent !== stage) stage.add(manager)
    manager.visible = !!selfie || (!first && !focused)
    root.visible = !selfie && !focused && (!first || (!capture && (photo || whip)))
    if (selfie) {
      portrait.frame(camera.aspect, gear.zoom, !!companion)
      manager.position.set(
        companion ? (compact ? 0.31 : 0.36) : -0.08 * smoothstep(camera.aspect, 1.35, 1.95),
        0,
        0
      )
      manager.rotation.y = companion ? PI - (compact ? 0.08 : 0.18) : PI
      managerPose(rig, gesture, gear.pose || 'neutral', reduced ? 0 : t, 0, 0, false)
      if (compact && (gear.pose === 'wave' || gear.pose === 'peace')) {
        rig.limbs[0].arm.rotation.z = -1
        rig.limbs[0].elbow.rotation.z = -2.11
      }
      return
    }
    if (!root.visible) return
    if (swing) {
      swing.age += dt
      if (swing.age >= duration) swing = null
    }
    const age = swing?.age ?? 0
    const { wind, cast, hit, flinch } = swingPhase(age)
    if (
      swing?.key &&
      (!people.sleeve(swing.key, aim, reduced ? 0 : flinch, swing.reflex, swing.seat === -1) ||
        (first && !swing.landed && !inReach(fp, aim)))
    ) {
      swing.key = null
    }
    const landed = swing?.key && age >= touch
    if (landed && !swing.landed) {
      swing.landed = true
      swing.reflex = reflex(swing.key)
      callbacks.impact?.(swing.seat, swing.key)
    }
    stars.visible = !!landed && hit < 0.38
    if (stars.visible) sparks.draw(aim, camera, hit, first)
    cameraProp.visible = photo && !capture
    grip.visible = cord.visible = whip
    hand.visible = first
    let yaw = fp.yaw
    if (first) {
      const h = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      const w = h * camera.aspect
      // Keep the pocket camera inside the player's collision radius, at a
      // uniform apparent size. Even the narrow lens clears nearby walls.
      const scale = clamp(Math.min(h / 0.68, w / 0.69), 0.42, 1.38) * (photo ? 0.34 : 1)
      const offset = photo ? 0.54 * 0.34 : 0.46
      gripPoint.set(
        offset * w * (photo ? 0.77 : 0.68) + scale * (0.026 * wind - 0.03 * cast),
        -offset * h * (photo ? 0.74 : 0.6) + scale * (0.115 * wind + 0.072 * cast),
        -offset + 0.083 * wind - 0.138 * cast
      )
      gripPoint.applyQuaternion(camera.quaternion).add(camera.position)
      pivot.copy(camera.quaternion)
      hand.scale.setScalar(scale)
      grip.scale.setScalar(scale)
      cameraProp.scale.setScalar(scale * 0.83)
      hand.position.copy(gripPoint)
      hand.quaternion.copy(pivot)
    } else {
      const base = perch || fp
      manager.position.set(base.x, 0, base.z)
      if (swing?.key) yaw = Math.atan2(base.x - aim.x, base.z - aim.z)
      else if (perch) yaw = 0.95
      manager.rotation.y = yaw
      managerPose(rig, gesture, null, reduced ? 0 : t, wind, cast, photo)
      // Walking uses the same planted, alternating gait as the office crew.
      for (const { s, thigh, shin, foot } of rig.limbs) {
        const wave = (fp.walk || 0) * sin(fp.stride || 0) * s
        const lift = Math.max(0, (fp.walk || 0) * cos(fp.stride || 0) * s)
        thigh.rotation.x = 0.43 * wave + 0.28 * lift
        shin.rotation.x = -0.66 * lift
        foot.rotation.x = -thigh.rotation.x - shin.rotation.x + 0.13 * lift
      }
      rig.hip.position.y -= 0.04 * (fp.walk || 0) * Math.abs(sin(fp.stride || 0))
      if (fp.sitting) {
        rig.hip.position.y = 0.583
        for (const { thigh, shin, foot, arm, elbow } of rig.limbs) {
          thigh.rotation.x = 1.45
          shin.rotation.x = -1.45
          foot.rotation.x = 0
          arm.rotation.x = 0.21
          elbow.rotation.x = 1.37
        }
        return
      }
      if ((!photo && !whip) || capture) {
        rig.limbs[1].arm.rotation.set(-0.09, 0, 0.09)
        rig.limbs[1].elbow.rotation.x = 0.26
        return
      }
      rig.limbs[1].hand.localToWorld(gripPoint.set(0, -0.052, 0))
      grip.scale.setScalar(1.14)
      cameraProp.scale.setScalar(1.2)
      pivot.copy(manager.quaternion)
    }
    if (photo) {
      cameraProp.position.copy(gripPoint)
      cameraProp.quaternion.copy(pivot)
      cameraProp.translateX(first ? -0.129 * cameraProp.scale.x : -0.12)
      cameraProp.translateZ(first ? -0.036 * cameraProp.scale.x : -0.03)
      cameraProp.rotateX(-0.22)
      cameraProp.rotateY(0.13)
      return
    }
    grip.position.copy(gripPoint)
    grip.quaternion.copy(pivot)
    tilt.set(-0.28 + 0.93 * wind - 0.76 * cast, 0, 0.17 - 0.31 * wind + 0.12 * cast)
    grip.quaternion.multiply(tiltQ.setFromEuler(tilt))
    // The player grips the end of the handle so the ferrule stays clear of
    // their forearm when the wrist snaps forward.
    grip.translateY(first ? 0.064 * grip.scale.x : 0.054)
    grip.localToWorld(tip.set(0, 0.231, 0))
    if (!swing?.key) {
      previous.set(0.19, -0.36, -2.4).applyQuaternion(pivot)
      aim.copy(gripPoint).add(previous)
    }
    rope.draw(tip, aim, yaw, wind, cast, first, age)
  }
  function overlay(renderer) {
    if (manager.parent !== portrait.stage) return
    renderer.autoClear = false
    try {
      renderer.clearDepth()
      renderer.render(portrait.stage, portrait.lens)
    } finally {
      renderer.autoClear = true
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    root.add(manager, staffProp)
    root.removeFromParent()
    const owned = new Set()
    root.traverse((obj) => {
      if (obj.geometry) owned.add(obj.geometry)
      if (obj.material) owned.add(obj.material)
      if (obj.skeleton) owned.add(obj.skeleton)
      if (obj.isInstancedMesh) owned.add(obj)
    })
    for (const resource of owned) resource.dispose()
    root.clear()
    portrait.stage.clear()
  }
  return {
    sync,
    whip,
    draw,
    overlay,
    cancel,
    dispose,
    managerSwing,
    breakImpact,
    cancelManager,
    managerActive: () => !!task,
    targetingManager: () => swing?.key === supervisor.key,
    active: () => !!swing || !!task || !!reactions,
  }
}
