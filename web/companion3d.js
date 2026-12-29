import * as THREE from 'three'
import { createCompanionRig } from './characters.js'

const { sin, cos, hypot, atan2, min, max, exp } = Math
const gap = 1.48
const distance = (a, b) => hypot(a.x - b.x, a.z - b.z)

// Keep a short trail of actual player positions. It rounds the same desks as
// the player and stays put when the player turns around to look at Mia.
export function createCompanion3D(scene, move) {
  const { mesh, animate } = createCompanionRig()
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.31, 16),
    new THREE.MeshBasicMaterial({ color: 0x291a32, transparent: true, opacity: 0.21, depthWrite: false })
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.scale.y = 0.73
  shadow.position.y = 0.023
  shadow.raycast = () => {}
  mesh.castShadow = false // The office's directional shadow map is cached.
  mesh.add(shadow)
  const trail = []
  let position,
    yaw,
    seated,
    walk = 0,
    stalled = 0,
    stride = 0

  function join(fp) {
    seated = !!fp.sitting
    trail.length = 0
    trail.push({ x: fp.x, z: fp.z })
    if (seated) {
      // The chair itself is a collider. Stand at the side of the boss desk.
      position = { x: fp.x + 1.26, z: fp.z }
    } else {
      position = { x: fp.x, z: fp.z }
      for (const angle of [0.54, -0.54, 1.09, -1.09, 0, 1.57, -1.57, 2.25, -2.25, Math.PI]) {
        const a = fp.yaw + angle
        const p = { x: fp.x, z: fp.z }
        move(p, gap * sin(a), gap * cos(a))
        if (distance(p, fp) > distance(position, fp)) position = p
        if (distance(position, fp) > gap - 0.02) break
      }
    }
    yaw = atan2(position.x - fp.x, position.z - fp.z)
    walk = stalled = 0
  }

  function follow(fp, dt) {
    const last = trail.at(-1)
    if (!last || seated !== !!fp.sitting || distance(last, fp) > 1.2) return join(fp)
    if (seated) return
    if (distance(last, fp) > 0.015) trail.push({ x: fp.x, z: fp.z })
    const x = position.x,
      z = position.z
    // When the player doubles back, let them pass. Discard the loop in the
    // trail and step to the side instead of chasing them into the camera.
    const yieldSpace = distance(position, fp) < 0.98
    if (yieldSpace) {
      trail.splice(0, trail.length - 1)
      const angle = atan2(x - fp.x, z - fp.z) + 1.07
      move(position, dt * 3.2 * sin(angle), dt * 3.2 * cos(angle))
    }
    let length = distance(position, trail[0])
    for (let i = 1; i < trail.length; i++) length += distance(trail[i - 1], trail[i])
    // Bound the queue if a scripted move leaves an unreachable waypoint.
    if (length > gap * 4) return join(fp)
    const excess = max(0, length - gap)
    let step = min(dt * 9, excess * (1 - exp(-15 * dt)))
    while (step > 0.001 && trail.length > 1) {
      const next = trail[0]
      const d = distance(position, next)
      const ratio = d ? min(1, step / d) : 1
      move(position, (next.x - position.x) * ratio, (next.z - position.z) * ratio)
      // Collision resolution can shorten a step or slide it along a desk.
      // Keep the waypoint until we actually reach it.
      if (distance(position, next) > 0.002) break
      trail.shift()
      step -= d
    }
    const moved = hypot(position.x - x, position.z - z)
    stalled = excess > 0.1 && moved < 0.001 ? stalled + dt : 0
    if (stalled > 0.5) return join(fp)
    stride += 5.12 * moved
    if (dt) walk += (min(1, moved / (dt * 1.7)) - walk) * (1 - exp(-15 * dt))
    const aim =
      !yieldSpace && moved > 0.01
        ? atan2(x - position.x, z - position.z)
        : atan2(position.x - fp.x, position.z - fp.z)
    yaw += atan2(sin(aim - yaw), cos(aim - yaw)) * (1 - exp(-12 * dt))
  }

  function draw({ fp, camera, dt, t, reduced, focused, compact }, portrait) {
    follow(fp, dt)
    const stage = portrait || scene
    if (mesh.parent !== stage) stage.add(mesh)
    shadow.visible = !portrait
    mesh.visible =
      !focused && (!!portrait || camera.position.y > 2.4 || distance(position, camera.position) > 0.8)
    if (portrait) {
      mesh.position.set(compact ? -0.31 : -0.36, 0, -0.045)
      mesh.rotation.y = Math.PI + (compact ? 0.08 : 0.18)
    } else {
      mesh.position.set(position.x, 0, position.z)
      mesh.rotation.y = yaw
    }
    animate(reduced ? 0 : t, dt, walk, stride, !!portrait, compact)
  }

  function dispose() {
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.skeleton.dispose()
    mesh.material.dispose()
    shadow.geometry.dispose()
    shadow.material.dispose()
  }
  return { draw, dispose }
}
