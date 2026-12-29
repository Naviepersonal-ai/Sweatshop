import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// All props, signs, window views and textures are built locally. Metres, Y up.
const PI = Math.PI
const C = {
  navy: 0x172635,
  blue: 0x294052,
  black: 0x14212f,
  charcoal: 0x37485a,
  bluegrey: 0x577086,
  mint: 0x68dec5,
  teal: 0x368d90,
  orange: 0xf88553,
  marigold: 0xffbc61,
  honey: 0xe7b179,
  oak: 0xc68b55,
  walnut: 0x905239,
  pale: 0xffebc2,
  white: 0xf6f2e3,
  steel: 0xb9c7cf,
  aqua: 0x81c2dd,
}
const colors = [C.mint, C.orange, C.aqua, C.marigold, 0xbda5ee]
const dark = [0x227e78, 0xb45436, 0x3c759e, 0xa06b37, 0x765699]
const states = {
  starting: ['Starting', '#9abcff'],
  working: ['Working', '#7ee6c0'],
  editing: ['Editing files', '#81dec9'],
  running: ['Running commands', '#97c8fc'],
  testing: ['Testing', '#baa7ff'],
  approval: ['Awaiting approval', '#f7ad61'],
  waiting: ['Waiting for an agent', '#f7d17c'],
  stopped: ['Stopped', '#99a7b9'],
  completed: ['Completed', '#91db94'],
  failed: ['Failed', '#ff9288'],
  disconnected: ['Disconnected', '#82919e'],
  unknown: ['Unknown', '#93a4bd'],
}
const inMotion = new Set(['starting', 'working', 'editing', 'running', 'testing'])
const pad = (i) => String(i + 1).padStart(2, '0')
const smallGPU =
  (globalThis.navigator?.hardwareConcurrency ?? 8) <= 4 || (globalThis.navigator?.deviceMemory ?? 8) <= 4

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function canvas(width, height) {
  if (typeof document === 'undefined') return null
  const el = document.createElement('canvas')
  const scale = smallGPU && width >= 2048 ? 0.5 : 1
  el.width = width * scale
  el.height = height * scale
  const ctx = el.getContext('2d')
  ctx?.scale(scale, scale)
  return ctx
}

function texture(ctx, aniso = 1) {
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = aniso
  return map
}

// Bake tiny parts into colour-attributed geometry per pick target. Reuse each
// template for the whole build. Only merged models reach the GPU.
class Library {
  shapes = new Map()
  get(key, make) {
    if (!this.shapes.has(key)) this.shapes.set(key, make())
    return this.shapes.get(key)
  }
  release() {
    for (const shape of this.shapes.values()) shape.dispose()
    this.shapes.clear()
  }
}

class Batch {
  constructor(library) {
    this.lib = library
    this.p = []
    this.n = []
    this.c = []
    this.idx = []
    this.matrix = new THREE.Matrix4()
    this.normal = new THREE.Matrix3()
    this.a = new THREE.Vector3()
    this.b = new THREE.Vector3()
    this.euler = new THREE.Euler()
    this.col = new THREE.Color()
  }
  add(g, color, x, y, z, w = 1, h = 1, d = 1, pitch = 0, yaw = 0, roll = 0) {
    const m = this.matrix.makeRotationFromEuler(this.euler.set(pitch, yaw, roll, 'YXZ'))
    m.scale(this.a.set(w, h, d)).setPosition(x, y, z)
    const n = this.normal.getNormalMatrix(m)
    const origin = this.p.length / 3
    const rgb = this.col.set(color)
    const { position, normal } = g.attributes
    for (let i = 0; i < position.count; i++) {
      const p = this.a.fromBufferAttribute(position, i).applyMatrix4(m)
      const v = this.b.fromBufferAttribute(normal, i).applyNormalMatrix(n)
      this.p.push(p.x, p.y, p.z)
      this.n.push(v.x, v.y, v.z)
      this.c.push(rgb.r, rgb.g, rgb.b)
    }
    if (g.index) for (const i of g.index.array) this.idx.push(origin + i)
    else for (let i = 0; i < position.count; i++) this.idx.push(origin + i)
  }
  box(color, x, y, z, w, h, d, pitch, yaw, roll) {
    this.add(
      this.lib.get('box', () => new THREE.BoxGeometry()),
      color,
      x,
      y,
      z,
      w,
      h,
      d,
      pitch,
      yaw,
      roll
    )
  }
  soft(color, x, y, z, w, h, d, radius, pitch, yaw, roll) {
    const g = this.lib.get([w, h, d, radius].join(':'), () => new RoundedBoxGeometry(w, h, d, 1, radius))
    this.add(g, color, x, y, z, 1, 1, 1, pitch, yaw, roll)
  }
  round(color, x, y, z, r, h, ratio = 1, pitch, yaw, roll) {
    const g = this.lib.get('cyl' + ratio, () => new THREE.CylinderGeometry(1, ratio, 1, 12))
    this.add(g, color, x, y, z, r, h, r, pitch, yaw, roll)
  }
  sphere(color, x, y, z, w, h, d, pitch, yaw, roll) {
    this.add(
      this.lib.get('sphere', () => new THREE.SphereGeometry(1, 8, 5)),
      color,
      x,
      y,
      z,
      w,
      h,
      d,
      pitch,
      yaw,
      roll
    )
  }
  build(material, name) {
    const g = new THREE.BufferGeometry()
    for (const [k, values] of [
      ['position', this.p],
      ['normal', this.n],
      ['color', this.c],
    ]) {
      g.setAttribute(k, new THREE.Float32BufferAttribute(values, 3))
    }
    g.setIndex(this.idx)
    g.computeBoundingBox()
    g.computeBoundingSphere()
    const mesh = new THREE.Mesh(g, material)
    mesh.name = name
    mesh.receiveShadow = mesh.castShadow = true
    return mesh
  }
}

function group(parent, name, x = 0, y = 0, z = 0) {
  const obj = new THREE.Group()
  obj.position.set(x, y, z)
  obj.name = name
  parent.add(obj)
  return obj
}

function panel(parent, name, w, h, x, y, z, ctx, fallback, yaw = 0, pitch = 0, lit = false) {
  const Material = lit ? THREE.MeshStandardMaterial : THREE.MeshBasicMaterial
  const mat = new Material({ color: ctx ? 0xffffff : fallback, map: ctx ? texture(ctx, 4) : null })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat)
  mesh.name = name
  mesh.position.set(x, y, z)
  mesh.rotation.set(pitch, yaw, 0, 'YXZ')
  parent.add(mesh)
  return mesh
}

function plant(b, x, y, z, size, pot = C.white, variant = 0) {
  b.round(pot, x, y + 0.154 * size, z, 0.18 * size, 0.308 * size, 0.76)
  b.round(pot, x, y + 0.298 * size, z, 0.192 * size, 0.052 * size)
  b.round(0x574034, x, y + 0.327 * size, z, 0.164 * size, 0.012 * size)
  const leaves = [0x255f4c, 0x55945d, 0x3e8e72, 0x89b767, 0x377853]
  const leaf = b.lib.get('leaf', () => new THREE.OctahedronGeometry(1, 0))
  for (let i = 0; i < (size > 1 ? 18 : 11); i++) {
    const angle = i * 2.4 + variant
    const reach = (0.27 - 0.015 * i) * size
    const up = (0.09 + 0.015 * i) * size
    b.add(
      leaf,
      leaves[i % 5],
      x + reach * Math.sin(angle) * 0.6,
      y + 0.324 * size + up * 0.69,
      z + reach * Math.cos(angle) * 0.6,
      size * 0.082,
      Math.hypot(reach, up) * 0.78,
      size * 0.044,
      Math.atan2(reach, up),
      angle
    )
  }
}

function mug(b, x, y, z, col) {
  b.round(col, x, y + 0.052, z, 0.045, 0.104, 0.9)
  b.round(0x4c321f, x, y + 0.105, z, 0.038, 0.002)
  b.add(
    b.lib.get('handle', () => new THREE.TorusGeometry(0.027, 0.007, 5, 9)),
    col,
    x + 0.049,
    y + 0.055,
    z
  )
}

function book(b, x, y, z, w, d, col, yaw = 0) {
  b.box(col, x, y + 0.018, z, w, 0.036, d, 0, yaw)
  b.box(C.pale, x + 0.003, y + 0.018, z, w - 0.008, 0.023, d + 0.002, 0, yaw)
}

function chair(lib, material, accent) {
  const b = new Batch(lib)
  for (let i = 0; i < 5; i++) {
    const theta = i * PI * 0.4,
      x = Math.sin(theta),
      z = Math.cos(theta)
    b.box(C.charcoal, x * 0.15, 0.119, z * 0.15, 0.047, 0.048, 0.319, 0.1, theta)
    b.round(C.black, x * 0.285, 0.05, z * 0.285, 0.047, 0.053, 1, PI / 2, theta + PI / 2)
  }
  b.round(C.black, 0, 0.19, 0, 0.061, 0.176)
  b.round(C.steel, 0, 0.314, 0, 0.044, 0.135)
  b.soft(C.navy, 0, 0.38, 0, 0.5, 0.066, 0.434, 0.03)
  b.soft(C.charcoal, 0, 0.426, 0, 0.575, 0.108, 0.53, 0.046)
  b.soft(C.black, 0, 0.775, 0.303, 0.554, 0.69, 0.089, 0.044, -0.12)
  b.soft(0x38536a, 0, 0.796, 0.253, 0.505, 0.6, 0.085, 0.042, -0.12)
  b.soft(accent, 0, 1.075, 0.328, 0.48, 0.079, 0.131, 0.038, -0.12)
  b.box(C.bluegrey, 0, 0.598, 0.345, 0.086, 0.39, 0.046, -0.11)
  b.box(C.bluegrey, 0, 0.767, 0.377, 0.39, 0.06, 0.033, -0.11)
  for (const side of [-1, 1]) {
    b.box(C.navy, 0.321 * side, 0.544, -0.01, 0.032, 0.282, 0.045)
    b.soft(C.black, 0.333 * side, 0.68, -0.047, 0.072, 0.038, 0.307, 0.016)
  }
  return b.build(material, 'Adjustable task chair')
}

function workstation(lib, material, variant, side) {
  const b = new Batch(lib)
  // Desk surface at .78 m with a pedestal to the side for knee clearance.
  b.soft(C.honey, 0, 0.742, 0, 2.2, 0.076, 1.05, 0.027)
  b.soft(C.oak, 0, 0.695, 0, 2.148, 0.028, 0.99, 0.012)
  b.box(C.blue, 0, 0.61, -0.414, 1.98, 0.15, 0.05)
  for (const dir of [-1, 1]) {
    b.box(C.navy, dir * 0.937, 0.371, 0, 0.07, 0.666, 0.088)
    b.soft(C.charcoal, dir * 0.937, 0.041, 0, 0.113, 0.054, 0.893, 0.025)
    b.box(C.charcoal, dir * 0.937, 0.642, 0, 0.094, 0.047, 0.888)
  }
  const drawer = -0.74 * side
  b.soft(C.white, drawer, 0.35, -0.006, 0.397, 0.59, 0.741, 0.021)
  for (let i = 0; i < 3; i++) {
    b.box(0xdee2d9, drawer, 0.158 + 0.186 * i, 0.369, 0.361, 0.168, 0.028)
    b.box(C.bluegrey, drawer, 0.192 + 0.186 * i, 0.388, 0.134, 0.016, 0.014)
  }
  b.soft(C.blue, 0, 0.788, 0.155, 1.227, 0.016, 0.688, 0.008)
  b.box(dark[variant], 0, 0.797, 0.485, 1.159, 0.004, 0.018)
  b.soft(C.black, 0, 0.802, -0.214, 0.415, 0.041, 0.243, 0.012)
  b.box(C.charcoal, 0, 1.006, -0.303, 0.072, 0.397, 0.069)
  b.soft(C.black, 0, 1.185, -0.249, 1.236, 0.718, 0.083, 0.039)
  b.box(C.charcoal, 0, 1.174, -0.295, 0.77, 0.404, 0.065)
  b.box(C.black, 0, 1.544, -0.24, 0.13, 0.043, 0.052)
  b.round(C.aqua, 0, 1.545, -0.211, 0.008, 0.006, 1, PI / 2)
  for (let j = -6; j <= 6; j++) b.box(C.navy, j * 0.047, 1.252, -0.331, 0.015, 0.052, 0.01)
  b.soft(0x1f303b, 0, 0.805, 0.27, 0.542, 0.017, 0.196, 0.008)
  for (let j = 0; j < 4; j++) {
    const keyCount = j === 3 ? 7 : 12
    for (let k = 0; k < keyCount; k++) {
      const u = j === 3 && k === 3 ? 0.108 : 0.0168
      const x =
        j === 3
          ? k === 3
            ? 0
            : Math.sign(k - 3) * (0.115 + 0.043 * (Math.abs(k - 3) - 0.5))
          : (k - 5.5) * 0.043
      b.box(
        k === 0 && j === 0 ? colors[variant] : k === 11 || j === 3 ? C.bluegrey : C.steel,
        x,
        0.817,
        0.204 + j * 0.043,
        u * 2,
        0.012,
        0.032
      )
    }
  }
  b.sphere(C.white, 0.407, 0.815, 0.291, 0.041, 0.029, 0.075)
  b.box(C.charcoal, 0.407, 0.843, 0.266, 0.009, 0.006, 0.027)
  if (variant === 0 || variant === 3) plant(b, -0.82 * side, 0.78, -0.257, 0.502, C.white, variant)
  else {
    b.box(C.navy, -0.845 * side, 0.884, -0.267, 0.201, 0.207, 0.19)
    b.round(C.charcoal, -0.845 * side, 0.881, -0.166, 0.067, 0.018, 1, PI / 2)
    b.round(colors[variant], -0.845 * side, 0.882, -0.154, 0.026, 0.013, 1, PI / 2)
    if (variant === 2) book(b, -0.853 * side, 0.78, 0.187, 0.287, 0.391, colors[variant], 0.128)
  }
  mug(b, 0.735 * side, 0.78, 0.263, variant % 2 ? C.white : colors[variant])
  if (variant % 2) {
    book(b, 0.833 * side, 0.78, -0.228, 0.288, 0.342, C.orange)
    book(b, 0.833 * side, 0.816, -0.228, 0.255, 0.308, C.teal, 0.18)
  } else {
    b.round(C.charcoal, 0.905 * side, 0.796, -0.348, 0.091, 0.032)
    b.box(C.blue, 0.954 * side, 0.943, -0.348, 0.024, 0.325, 0.028, 0, 0, -side * 0.314)
    b.box(C.blue, 0.873 * side, 1.139, -0.348, 0.026, 0.302, 0.031, 0, 0, side * 1.266)
    b.round(colors[variant], 0.736 * side, 1.179, -0.348, 0.054, 0.13, 1.865, 0, 0, -side * 0.356)
    b.round(C.pale, 0.713 * side, 1.112, -0.348, 0.09, 0.015, 1, 0, 0, -side * 0.356)
  }
  return b.build(material, 'Workstation')
}

function fit(ctx, text, max) {
  let value = String(text || '')
  if (ctx.measureText(value).width <= max) return value
  while (value && ctx.measureText(value + '…').width > max) value = value.slice(0, -1)
  return value + '…'
}

function paintScreen(ctx, i, agent) {
  if (!ctx) return
  const [label, accent] = agent ? states[agent.state] || states.unknown : ['Open desk', '#7b93ab']
  ctx.fillStyle = '#102231'
  ctx.fillRect(0, 0, 480, 270)
  ctx.fillStyle = '#1d3345'
  ctx.fillRect(0, 0, 480, 48)
  ctx.font = 'bold 20px monospace'
  ctx.fillStyle = accent
  ctx.fillText('PC / ' + pad(i), 22, 31)
  ctx.fillStyle = '#cedde9'
  ctx.textAlign = 'right'
  ctx.fillText(agent ? (agent.provider || '').toUpperCase() : 'STANDBY', 456, 31)
  ctx.textAlign = 'left'
  if (agent) {
    ctx.fillStyle = '#f4f8ff'
    ctx.font = 'bold 32px system-ui'
    ctx.fillText(fit(ctx, agent.name, 422), 22, 97)
    ctx.fillStyle = accent
    ctx.font = 'bold 27px system-ui'
    ctx.fillText(label, 22, 141)
    ctx.fillStyle = '#bbcee3'
    ctx.font = '22px monospace'
    ctx.fillText(fit(ctx, agent.project || 'Unknown project', 428), 22, 190)
    ctx.fillStyle = '#29465b'
    ctx.fillRect(0, 214, 480, 56)
    ctx.font = 'bold 21px monospace'
    ctx.fillStyle = '#f4f6fc'
    ctx.fillText(fit(ctx, [agent.kind, agent.tool].filter(Boolean).join(' / '), 432), 22, 250)
  } else {
    ctx.fillStyle = '#7992a3'
    ctx.font = 'bold 54px monospace'
    ctx.textAlign = 'center'
    ctx.fillText(pad(i), 240, 166)
    ctx.font = '21px system-ui'
    ctx.fillText(label, 240, 206)
    ctx.textAlign = 'left'
  }
}

// The floor is a single texture, including the broad window light and soft ambient shadows.
// Contact details remain visible on machines with shadow maps disabled.
function floorPaint(desks, areas) {
  const ctx = canvas(2048, 1536)
  if (!ctx) return null
  const rand = randomSequence(302)
  ctx.scale(2048 / 28, 1536 / 20)
  ctx.translate(14, 10)
  ctx.fillStyle = '#916246'
  ctx.fillRect(-14, -10, 28, 20)
  const shades = ['#c88e59', '#cb9969', '#dbac7b', '#d09b6b', '#ca945f', '#e1ab72', '#d79e65', '#d3a16f']
  for (let z = -10; z < 10; z += 0.32) {
    for (let x = -14 - rand() * 2.55; x < 14;) {
      const w = 2.2 + rand() * 1.55
      ctx.fillStyle = shades[Math.floor(rand() * shades.length)]
      ctx.fillRect(x + 0.009, z + 0.009, w - 0.013, 0.309)
      ctx.fillStyle = '#ffe7bc6a'
      ctx.fillRect(x + 0.02, z + 0.016, w - 0.025, 0.01)
      ctx.fillStyle = '#7d47371a'
      for (let k = 0; k < 5; k++)
        ctx.fillRect(
          x + rand() * 0.65 * w,
          z + 0.024 + rand() * 0.25,
          w * 0.25 * rand(),
          0.006 + rand() * 0.01
        )
      x += w
    }
  }
  const daylight = ctx.createLinearGradient(0, -10, 0, 6)
  daylight.addColorStop(0, '#ffe8a572')
  daylight.addColorStop(1, '#fff1d300')
  ctx.fillStyle = daylight
  for (let i = 0; i < 10; i++) {
    const x = 2.8 * i - 14
    ctx.beginPath()
    ctx.moveTo(x, -10)
    ctx.lineTo(x + 2.67, -10)
    ctx.lineTo(x - 4.83, 5)
    ctx.lineTo(x - 7.5, 5)
    ctx.closePath()
    ctx.fill()
  }
  const shade = (x, z, w, d, strength) => {
    ctx.save()
    ctx.translate(x, z)
    ctx.scale(w, d)
    const radial = ctx.createRadialGradient(0, 0, 0.08, 0, 0, 1)
    radial.addColorStop(0, 'rgba(46,30,44,' + strength + ')')
    radial.addColorStop(0.55, 'rgba(55,38,42,' + strength * 0.72 + ')')
    radial.addColorStop(1, 'rgba(55,38,42,0)')
    ctx.fillStyle = radial
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  for (const { x, z } of desks) {
    shade(x - 0.13, z + 0.12, 1.68, 0.99, 0.43)
    shade(x, z + 0.94, 0.68, 0.59, 0.42)
    for (const dir of [-1, 1]) shade(x + 0.925 * dir, z, 0.17, 0.64, 0.43)
  }
  for (const { x, z } of areas) shade(x, z, 3.37, 4.44, 0.41)
  for (let i = -3; i <= 3; i++) shade(i * 3.6, -9.2, 2.8, 1.34, 0.24)
  for (const x of [-5.4, 5.4]) shade(x, 8.93, 3.08, 1.11, 0.4)
  return ctx
}

function typeSign(title, subtitle, accent, brand = false) {
  const ctx = canvas(768, 192)
  if (!ctx) return null
  ctx.fillStyle = '#142635'
  ctx.fillRect(0, 0, 768, 192)
  const tint = '#' + new THREE.Color(accent).getHexString()
  ctx.fillStyle = tint
  ctx.fillRect(0, 0, 9, 192)
  ctx.fillRect(758, 0, 10, 192)
  ctx.textAlign = 'center'
  ctx.fillStyle = tint
  ctx.font = 'bold 29px monospace'
  ctx.fillText(subtitle, 384, 52)
  ctx.font = (brand ? '900 91px' : '800 74px') + ' system-ui'
  ctx.fillStyle = '#fff6e8'
  ctx.fillText(title, 384, 147, 726)
  return ctx
}

function skyline(root, lib) {
  const rand = randomSequence(703)
  const ctx = canvas(4096, 768)
  if (ctx) {
    const sky = ctx.createLinearGradient(0, 0, 0, 768)
    for (const [p, col] of [
      [0, '#5478b8'],
      [0.16, '#ad95c3'],
      [0.35, '#feb085'],
      [0.49, '#ffdb9f'],
      [0.58, '#ae8291'],
      [1, '#29384e'],
    ])
      sky.addColorStop(p, col)
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, 4096, 768)
    const sun = ctx.createRadialGradient(2260, 304, 12, 2260, 304, 232)
    sun.addColorStop(0, '#fff4c6')
    sun.addColorStop(0.32, '#ffe2969f')
    sun.addColorStop(1, '#ffb18d00')
    ctx.fillStyle = sun
    ctx.fillRect(2026, 70, 468, 468)
    ctx.fillStyle = '#fff8d6'
    ctx.beginPath()
    ctx.arc(2260, 304, 43, 0, PI * 2)
    ctx.fill()
    for (let i = 0; i < 74; i++) {
      const x = rand() * 4096,
        y = 110 + rand() * 170
      ctx.fillStyle = '#ffe7c959'
      ctx.fillRect(x, y, rand() * 182 + 21, rand() * 7 + 2)
      ctx.fillRect(x - 18, y + 6, rand() * 128 + 18, rand() * 3 + 3)
    }
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 4096;) {
        const w = Math.floor(25 + rand() * 64),
          h = Math.floor(311 + j * 41 + rand() * 112)
        ctx.fillStyle = ['#c4878b', '#916f89', '#635b77'][j]
        ctx.fillRect(i, h, w, 768 - h)
        ctx.fillRect(i + w * 0.34, h - 6, w * 0.5, 10)
        if (rand() > 0.45) ctx.fillRect(i + w * 0.67, h - 26, 2, 30)
        ctx.fillStyle = ['#ffe4af55', '#ffcf9a88', '#ffdb9ba8'][j]
        for (let x = i + 4; x < i + w - 4; x += 8)
          for (let y = h + 7; y < 562; y += 11) if (rand() > 0.54) ctx.fillRect(x, y, 4, 5)
        i += w + Math.floor(rand() * 5)
      }
    }
    // Inward winding. The texture seam faces south.
    const skyWall = new THREE.Mesh(
      new THREE.CylinderGeometry(64, 64, 76, 80, 1, true),
      new THREE.MeshBasicMaterial({
        map: texture(ctx),
        side: THREE.BackSide,
        fog: false,
      })
    )
    skyWall.material.map.repeat.x = -1
    skyWall.material.map.offset.x = 1
    skyWall.name = 'Evening panorama'
    skyWall.raycast = () => {}
    root.add(skyWall)
  }
  const city = new Batch(lib)
  const lights = new Batch(lib)
  for (let i = 0; i < 35; i++) {
    const theta = (i * PI * 2) / 35,
      dist = 29 + rand() * 13
    const x = dist * Math.sin(theta),
      z = dist * Math.cos(theta)
    const top = -3 + rand() * 7.2,
      w = 2.2 + rand() * 3
    const base = Math.floor(rand() * 4)
    city.box([0x525d7c, 0x6a748f, 0x3a4e6e, 0x6e627d][base], x, top - 10, z, w, 20, 3.6)
    city.box(0x3c4962, x, top + 0.21, z, w * 0.62, 0.42, 2.22)
    if (i % 4 === 1) {
      city.box(0x594b65, x, top + 1, z, 0.047, 1.65, 0.047)
      lights.box(0xff8b65, x, top + 1.89, z, 0.112, 0.139, 0.112)
    }
    for (let k = 0; k < 17; k++) {
      for (let j = -1; j <= 1; j++) {
        if (rand() < 0.51) continue
        const col = k > 5 ? 0x8e7a84 : rand() > 0.33 ? 0xffcc94 : 0xafa6bb
        if (Math.abs(x) > Math.abs(z))
          lights.box(
            col,
            x - Math.sign(x) * (w / 2 + 0.013),
            top - 1.15 * k - 0.65,
            z + j * 0.98,
            0.018,
            0.37,
            0.57
          )
        else
          lights.box(
            col,
            x + j * w * 0.267,
            top - 1.15 * k - 0.65,
            z - Math.sign(z) * 1.815,
            w * 0.16,
            0.37,
            0.018
          )
      }
    }
  }
  const buildings = city.build(
    new THREE.MeshLambertMaterial({ vertexColors: true }),
    'Neighbouring towers'
  )
  const glow = lights.build(new THREE.MeshBasicMaterial({ vertexColors: true }), 'City windows')
  for (const obj of [buildings, glow]) {
    obj.castShadow = obj.receiveShadow = false
    obj.raycast = () => {}
    root.add(obj)
  }
}

// A real opening in the north wall. The polished floor, archway, desk and
// tufted chair continue past the walk-in threshold into the corner suite.
function royalWing(root, library, mat, collider) {
  const hall = group(root, 'Executive suite')
  hall.userData.area = 'throne'
  const b = new Batch(library)
  const gold = 0xffbd49,
    shade = 0x8f4d2c,
    red = 0xac2044,
    velvet = 0x66182e,
    ebony = 0x332235
  b.box(ebony, 0, -0.16, -12.05, 5.7, 0.32, 4.5)
  b.box(0x67445b, 0, 0.001, -12.03, 5.64, 0.008, 4.5)
  b.box(gold, 0, 0.012, -10.47, 2.63, 0.018, 6.91)
  b.box(velvet, 0, 0.024, -10.47, 2.53, 0.012, 6.84)
  b.box(red, 0, 0.035, -10.47, 2.19, 0.012, 6.75)
  for (let s of [-1, 1]) {
    // Forest of fluted walnut columns with gold collars, marquee and jewels.
    const x = s * 1.76
    b.box(ebony, s * 2.18, 2.05, -9.72, 1.36, 4.1, 0.37)
    b.box(red, s * 2.31, 1.88, -9.49, 0.77, 3.76, 0.12)
    b.box(gold, s * 2.31, 1.85, -9.4, 0.56, 0.56, 0.09, 0, 0, PI * 0.25)
    b.box(ebony, s * 2.31, 1.85, -9.34, 0.4, 0.4, 0.07, 0, 0, PI * 0.25)
    b.box(C.mint, s * 2.31, 1.85, -9.27, 0.23, 0.23, 0.09, 0, 0, PI * 0.25)
    b.round(shade, x, 1.6, -9.41, 0.23, 3.2)
    for (let i = -3; i <= 3; i++)
      b.round(
        i % 2 ? gold : C.honey,
        x + 0.218 * Math.sin(i * 0.46),
        1.5,
        -9.41 + 0.218 * Math.cos(i * 0.46),
        0.04,
        2.39
      )
    for (const y of [0.15, 0.32, 2.66, 2.86]) {
      b.round(gold, x, y, -9.41, 0.298, 0.13)
      b.round(shade, x, y - 0.077, -9.41, 0.27, 0.034)
    }
    collider(s * 2.18, -9.55, 1.48, 0.83)
    for (let i = 0; i < 15; i++)
      b.box(gold, s * 1.18, 0.037, -7.28 - i * 0.42, 0.1, 0.013, 0.1, 0, PI / 4)
    // Drawn-back velvet drapes and gilded curtain cord.
    for (let i = 0; i < 6; i++) {
      const xx = s * (2.68 - i * 0.136)
      // Position each fold separately to preserve the scalloped silhouette.
      b.round(i % 2 ? velvet : red, xx, 2, -13.81, 0.13, 4)
      b.round(gold, xx, 1.56, -13.81, 0.136, 0.095)
    }
    b.box(velvet, s * 2.77, 1.97, -12.05, 0.1, 3.94, 4.4)
    for (let j = 0; j < 4; j++) b.box(gold, s * 2.7, 0.2 + j * 1.2, -12.05, 0.08, 0.05, 4.36)
    plant(b, 2.1 * s, 0.03, -11.55, 1.65, gold)
  }
  b.box(ebony, 0, 3.59, -9.64, 5.63, 1.1, 0.64)
  for (const y of [2.95, 3.04, 4.03]) b.box(gold, 0, y, -9.55, 5.75, 0.07, 0.82)
  for (let i = -1; i <= 1; i++) {
    b.box(gold, i * 0.3, 4.21, -9.36, 0.16, 0.41 - Math.abs(i) * 0.1, 0.23, 0, 0, -i * 0.36)
    b.sphere(C.pale, i * 0.36, 4.4, -9.36, 0.097, 0.097, 0.097)
  }
  b.box(gold, 0, 4.09, -9.36, 0.75, 0.11, 0.24)
  panel(
    hall,
    'My office',
    4.26,
    0.84,
    0,
    3.54,
    -9.302,
    typeSign('MY OFFICE', '◆   R O Y A L   S U I T E   ◆', gold),
    ebony
  )
  // Raised chair, cushion, gilt finials and ruby quilting.
  b.soft(gold, 0, 1.57, -13.32, 1.81, 2.84, 0.39, 0.19)
  b.soft(velvet, 0, 1.62, -13.12, 1.56, 2.5, 0.24, 0.12)
  for (let row = 0; row < 6; row++)
    for (let col = -1; col <= 1; col++) {
      const x = col * 0.45 + (row % 2 ? 0.1 : -0.1),
        y = 1.1 + row * 0.28
      b.soft(red, x, y, -12.996, 0.34, 0.34, 0.08, 0.038, 0, 0, PI / 4)
      b.sphere(gold, x, y, -12.938, 0.038, 0.038, 0.04)
    }
  for (const s of [-1, 1]) {
    b.round(gold, s * 0.81, 1.53, -13.17, 0.075, 2.88)
    b.sphere(gold, s * 0.81, 3.02, -13.17, 0.14, 0.14, 0.14)
    b.soft(gold, s * 0.74, 0.9, -12.76, 0.21, 0.72, 1.01, 0.07)
  }
  b.box(gold, 0, 2.93, -13.21, 0.64, 0.64, 0.24, 0, 0, PI / 4)
  b.box(C.teal, 0, 2.93, -13.04, 0.39, 0.39, 0.16, 0, 0, PI / 4)
  b.soft(red, 0, 0.64, -12.7, 1.44, 0.29, 1, 0.12)
  b.soft(ebony, 0, 0.48, -11.92, 3.06, 0.92, 0.75, 0.06)
  b.soft(C.walnut, 0, 0.99, -11.92, 3.35, 0.16, 1.06, 0.04)
  for (const y of [0.14, 0.88]) b.box(gold, 0, y, -11.55, 3.11, 0.052, 0.062)
  for (const s of [-1, 1])
    for (let i = 0; i < 6; i++) b.box(gold, s * (1.02 + i * 0.084), 0.52, -11.54, 0.027, 0.68, 0.051)
  b.box(gold, 0, 0.52, -11.51, 0.39, 0.39, 0.13, 0, 0, PI / 4)
  b.box(C.teal, 0, 0.52, -11.42, 0.25, 0.25, 0.09, 0, 0, PI / 4)
  b.round(gold, -1.14, 1.13, -11.99, 0.17, 0.1)
  b.round(gold, -1.14, 1.36, -11.99, 0.044, 0.48)
  b.soft(0x279972, -1.14, 1.6, -11.99, 0.49, 0.23, 0.29, 0.09)
  for (let i = 0; i < 3; i++)
    book(b, 1, 1.08 + i * 0.055, -11.97, 0.4, 0.31, i % 2 ? C.teal : C.orange, i * 0.18)
  hall.add(b.build(mat, 'Throne, carpet and portico'))
  return hall
}

function envelope(root, library, wood, mat, collider) {
  const b = new Batch(library)
  b.box(C.navy, 0, -0.269, 0, 28.34, 0.43, 20.34)
  b.box(C.oak, 0, -0.069, 0, 28.07, 0.118, 20.07)
  for (const s of [-1, 1]) {
    b.box(C.charcoal, s * 8.4, 0.149, -9.965, 11.2, 0.307, 0.125)
    b.box(C.honey, s * 8.4, 0.322, -9.948, 11.2, 0.085, 0.202)
  }
  b.box(C.navy, 0, 4.274, -9.96, 28.15, 0.25, 0.24)
  b.box(C.oak, 0, 4.11, -9.93, 28.13, 0.112, 0.29)
  b.box(0xf6d5a1, 0, 4.039, -9.877, 28.12, 0.05, 0.27)
  for (let i = -5; i <= 5; i++) {
    if (i === 0) continue
    b.box(C.navy, i * 2.8, 2.14, -9.959, 0.113, 4.275, 0.123)
    b.box(C.bluegrey, i * 2.8 - 0.038, 2.17, -9.89, 0.022, 4, 0.023)
  }
  b.box(C.blue, 0, 3.483, -9.91, 28, 0.068, 0.107)
  // Glass reflections and side-wall frame panels are front-faced. Outside
  // management views see through the near walls, even with low camera angles.
  const glass = canvas(1024, 384)
  if (glass) {
    glass.fillStyle = '#ffe9bc12'
    glass.fillRect(0, 0, 1024, 384)
    glass.fillStyle = '#fffae918'
    for (const x of [92, 400, 710]) {
      glass.beginPath()
      glass.moveTo(x, 0)
      glass.lineTo(x + 88, 0)
      glass.lineTo(x - 167, 384)
      glass.lineTo(x - 255, 384)
      glass.fill()
    }
    for (const s of [-1, 1]) {
      const north = panel(root, 'Panorama glass', 11.2, 4.16, 8.4 * s, 2.08, -9.96, glass, C.white)
      north.material.transparent = true
      north.material.depthWrite = false
      north.material.map.wrapS = THREE.RepeatWrapping
      north.material.map.repeat.x = 1.3
    }
    const g = canvas(512, 512)
    g.drawImage(glass.canvas, 0, 0, 512, 512)
    g.fillStyle = '#1c3042'
    g.fillRect(0, 0, 512, 24)
    g.fillRect(0, 471, 512, 41)
    g.fillRect(0, 0, 14, 512)
    g.fillRect(0, 103, 512, 7)
    g.fillStyle = '#da9d65'
    g.fillRect(0, 468, 512, 6)
    g.fillRect(0, 24, 512, 8)
    for (const [width, x, z, yaw] of [
      [28, 0, 9.985, PI],
      [20, 13.98, 0, -PI / 2],
      [20, -13.98, 0, PI / 2],
    ]) {
      const wall = panel(root, 'Side glazing', width, 4.3, x, 2.15, z, g, C.navy, yaw)
      wall.material.map.repeat.x = Math.ceil(width / 3)
      wall.material.map.wrapS = THREE.RepeatWrapping
      wall.material.transparent = true
      wall.material.depthWrite = false
    }
  }
  for (const x of [-9, -5.6, 5.6, 9]) {
    plant(b, x, 0, -9.22, x === 9 || x === -9 ? 1.96 : 1.49, C.white, x)
    collider(x, -9.22, 0.8, 0.8)
  }
  for (const x of [-7.965, 7.58]) {
    plant(b, x, 0, 8.876, 1.62, C.white)
    collider(x, 8.876, 0.8, 0.8)
  }
  const body = b.build(mat, 'Atrium, reception and lounge')
  root.add(body, wood)
}

// Two purpose-built stations stand along the south windows. They never
// enter the numbered desk list or consume a worker assignment.
function privateDesk(root, library, material, collider, id) {
  const boss = id === 'boss'
  const x = boss ? 5.4 : -5.4,
    z = 8.82
  const name = boss ? 'Your desk' : 'Ellis’s desk'
  const object = group(root, name, x, 0, z)
  object.userData.desk = id
  const accent = boss ? 0xffbf4e : 0xbda2ff
  const wood = boss ? 0x844534 : 0x433655
  const leather = boss ? 0x126755 : 0x553886
  const b = new Batch(library)
  b.soft(leather, 0, 0.013, 0.17, 3.86, 0.023, 1.9, 0.01)
  for (const side of [-1, 1]) {
    b.box(accent, side * 1.84, 0.027, 0.17, 0.027, 0.008, 1.75)
    b.box(accent, 0, 0.027, 0.17 + side * 0.84, 3.67, 0.008, 0.027)
    const px = side * 1.31
    b.soft(wood, px, 0.368, 0, 0.63, 0.7, 0.779, 0.035)
    for (let j = 0; j < 3; j++) {
      b.soft(C.navy, px, 0.167 + j * 0.207, 0.393, 0.544, 0.176, 0.04, 0.017)
      b.box(accent, px, 0.193 + j * 0.207, 0.423, 0.143, 0.023, 0.025)
    }
    b.box(accent, px, 0.072, 0, 0.636, 0.045, 0.784)
    b.round(accent, side * 1.54, 1.5, -0.389, 0.028, 1.49)
  }
  b.soft(wood, 0, 0.729, 0, 3.5, 0.113, 0.93, 0.041)
  b.box(accent, 0, 0.746, 0.463, 3.415, 0.023, 0.017)
  b.soft(leather, 0, 0.793, 0.06, 1.88, 0.013, 0.717, 0.006)
  // Keyboard, ultrawide display and matching ceramic cup.
  b.soft(C.black, 0, 0.815, 0.194, 0.783, 0.036, 0.223, 0.014)
  for (let i = -6; i <= 6; i++)
    for (let j = 0; j < 3; j++)
      b.box(j ? C.bluegrey : accent, i * 0.056, 0.836, 0.133 + j * 0.061, 0.043, 0.011, 0.04)
  b.round(C.navy, 0, 0.829, -0.203, 0.16, 0.056)
  b.box(C.bluegrey, 0, 1.017, -0.241, 0.107, 0.382, 0.066)
  b.soft(C.black, 0, 1.232, -0.234, 1.52, 0.736, 0.079, 0.033)
  b.box(accent, 0, 1.231, -0.275, 0.387, 0.034, 0.007)
  mug(b, 0.789, 0.802, 0.257, accent)
  if (boss) {
    // A gold, three-point crown on an ebony plinth and a banker's lamp.
    b.soft(C.black, 1.321, 0.848, 0.022, 0.533, 0.131, 0.495, 0.052)
    b.round(accent, 1.321, 1.001, 0.022, 0.185, 0.2)
    for (let i = -1; i <= 1; i++) {
      b.box(accent, 1.321 + i * 0.15, 1.151, 0.015, 0.082, 0.221, 0.076, 0, 0, -i * 0.29)
      b.sphere(C.pale, 1.321 + i * 0.174, 1.259, 0.015, 0.049, 0.047, 0.049)
    }
    b.sphere(0xe0374f, 1.321, 1.013, 0.21, 0.051, 0.055, 0.032)
    b.round(accent, -1.271, 0.833, 0.005, 0.174, 0.065)
    b.round(accent, -1.271, 1.023, 0.005, 0.035, 0.409)
    b.soft(0x3ad696, -1.271, 1.255, 0.005, 0.549, 0.196, 0.236, 0.061)
  } else {
    plant(b, -1.26, 0.799, 0.025, 0.827, accent)
    for (let j = 0; j < 4; j++)
      book(
        b,
        1.277,
        0.793 + j * 0.044,
        0.07,
        0.397,
        0.512,
        [C.teal, accent, C.orange, leather][j],
        j * 0.13
      )
    b.soft(C.pale, -0.754, 0.806, 0.191, 0.362, 0.028, 0.415, 0.013)
    for (let i = 0; i < 4; i++) b.box(C.teal, -0.759, 0.822, 0.115 + i * 0.065, 0.214, 0.006, 0.014)
  }
  // A two-sided brass marquee is visible from the floor and from above.
  b.soft(wood, 0, 2.25, -0.378, 3.55, 0.796, 0.136, 0.055)
  b.box(accent, 0, 2.658, -0.378, 3.51, 0.047, 0.163)
  b.box(accent, 0, 1.847, -0.378, 3.51, 0.041, 0.163)
  const face = canvas(768, 160)
  if (face) {
    face.fillStyle = boss ? '#153e3d' : '#3d265a'
    face.fillRect(0, 0, 768, 160)
    face.fillStyle = boss ? '#ffe5a5' : '#ecdaff'
    face.textAlign = 'center'
    face.font = 'bold 88px system-ui'
    face.fillText(boss ? 'YOUR DESK' : 'ELLIS’S DESK', 384, 111)
    for (const xx of [41, 727]) {
      face.save()
      face.translate(xx, 80)
      face.rotate(PI / 4)
      face.fillRect(-14, -14, 28, 28)
      face.restore()
    }
  }
  for (const side of [-1, 1])
    panel(
      object,
      name + ' marquee',
      3.437,
      0.701,
      0,
      2.25,
      -0.378 + side * 0.091,
      face,
      leather,
      side < 0 ? PI : 0
    )
  panel(
    object,
    name + ' screen',
    1.415,
    0.639,
    0,
    1.242,
    -0.174,
    typeSign(
      boss ? 'Browser & games' : 'ELLIS',
      boss ? 'EXECUTIVE    /    CLICK  OR  U' : 'FLOOR MANAGER',
      accent
    ),
    leather
  )
  object.add(b.build(material, name + ' furniture'))
  const seat = chair(library, material, accent)
  seat.position.z = 0.776
  object.add(seat)
  collider(x, z, 3.5, 0.929)
  collider(x, z + 0.776, 0.736, 0.704)
  return { id, x, z, chair: { x, z: z + 0.776 }, object }
}

const wings = [
  { id: 'meeting', title: 'MEETING', x: -11.76, z: -4.34, accent: C.aqua },
  { id: 'manager', title: 'MANAGER', x: -11.76, z: 4.34, accent: C.marigold },
  { id: 'server', title: 'SERVER', x: 11.76, z: -4.34, accent: C.mint },
  { id: 'break', title: 'BREAK', x: 11.76, z: 4.34, accent: C.orange },
]

function room(root, lib, mat, spec, collider) {
  const { x, z, id, title, accent } = spec
  const side = Math.sign(x)
  const obj = group(root, id + ' area', x, 0, z)
  obj.rotation.y = (-side * PI) / 2
  obj.userData.area = id
  const b = new Batch(lib)
  const block = (u, v, w, d) => collider(x - v * side, z + u * side, d, w)
  const rug =
    id === 'meeting' ? 0x567894 : id === 'break' ? 0x995337 : id === 'manager' ? 0x6e6986 : 0x334553
  b.soft(rug, 0, 0.016, 0, 7.609, 0.032, 4.15, 0.016)
  for (const dir of [-1, 1]) {
    b.box(accent, dir * 3.673, 0.034, 0, 0.025, 0.004, 3.873)
    b.box(accent, 0, 0.034, dir * 1.932, 7.374, 0.004, 0.024)
  }
  // Acoustic timber slats frame each wall sign.
  b.soft(C.blue, 0, 1.559, -2.015, 7.695, 3.13, 0.136, 0.056)
  b.box(C.navy, 0, 3.143, -1.935, 7.72, 0.095, 0.265)
  b.box(accent, 0, 3.076, -1.856, 7.656, 0.042, 0.081)
  for (const dir of [-1, 1]) {
    for (let j = 0; j < 8; j++)
      b.box(j % 2 ? C.oak : C.honey, dir * (2.415 + j * 0.166), 1.57, -1.944, 0.081, 3.008, 0.098)
    b.soft(C.charcoal, dir * 3.766, 0.426, -0.477, 0.172, 0.822, 2.958, 0.052)
    b.box(C.honey, dir * 3.766, 0.843, -0.475, 0.194, 0.044, 2.955)
    block(dir * 3.766, -0.477, 0.194, 2.961)
    plant(b, dir * 3.276, 0.039, 0.909, 1.246, C.white, dir)
    block(dir * 3.276, 0.909, 0.59, 0.59)
  }
  block(0, -2, 7.65, 0.209)
  const signZ = id === 'server' ? -0.22 : -1.936
  if (id === 'server') {
    b.soft(C.black, 0, 2.626, -0.311, 2.806, 0.743, 0.133, 0.052)
    for (const dir of [-1, 1]) b.box(C.bluegrey, dir * 1.18, 2.23, -0.32, 0.043, 0.176, 0.045)
  }
  panel(
    obj,
    title,
    2.714,
    0.676,
    0,
    2.62,
    signZ,
    typeSign(title, 'SWEATSHOP   /   ' + (side < 0 ? 'WEST' : 'EAST'), accent),
    C.navy
  )
  if (id === 'meeting') {
    b.soft(C.white, 0, 1.409, -1.831, 3.844, 1.426, 0.093, 0.039)
    // Physical planning board. Blank notes convey no session details.
    for (let i = 0; i < 3; i++) {
      b.box(C.bluegrey, (i - 1) * 1.2, 1.921, -1.776, 1, 0.048, 0.018)
      for (let j = 0; j < 4 - i; j++) {
        const u = (i - 1) * 1.2 - 0.222 + 0.47 * (j % 2)
        b.box(
          colors[(i + j) % 5],
          u,
          1.639 - Math.floor(j / 2) * 0.397,
          -1.771,
          0.324,
          0.296,
          0.021,
          0,
          0,
          0.072 * (j - 2)
        )
      }
    }
    b.box(C.walnut, 0, 0.702, -1.717, 3.857, 0.062, 0.21)
    b.soft(C.honey, 0, 0.77, 0.293, 4.31, 0.123, 1.31, 0.06)
    b.box(C.navy, 0, 0.84, 0.293, 2.751, 0.016, 0.098)
    for (const dir of [-1, 1]) {
      b.box(C.charcoal, dir * 1.557, 0.387, 0.293, 0.136, 0.728, 0.961)
      for (let j = -1; j <= 1; j++) {
        const u = j * 1.314,
          v = 0.29 + dir * 0.882
        b.soft(C.teal, u, 0.483, v, 0.665, 0.132, 0.634, 0.066)
        b.soft(0x429b98, u, 0.717, v + dir * 0.286, 0.665, 0.486, 0.128, 0.063, -dir * 0.14)
        for (const a of [-1, 1])
          for (const c of [-1, 1])
            b.box(C.blue, u + a * 0.226, 0.235, v + c * 0.216, 0.052, 0.414, 0.052)
      }
    }
    plant(b, 0, 0.848, 0.3, 0.613)
    book(b, -1.434, 0.832, 0.652, 0.272, 0.324, C.orange, 0.172)
    mug(b, 1.285, 0.832, -0.056, C.white)
    block(0, 0.296, 4.311, 2.536)
  } else if (id === 'manager') {
    b.soft(C.walnut, 0, 0.767, 0.315, 3.757, 0.129, 1.311, 0.057)
    for (const dir of [-1, 1]) {
      b.soft(C.white, dir * 1.516, 0.404, 0.315, 0.561, 0.717, 1.162, 0.051)
      b.box(C.oak, dir * 1.516, 0.432, 0.909, 0.442, 0.555, 0.04)
      b.box(C.marigold, dir * 1.514, 0.549, 0.939, 0.089, 0.035, 0.029)
      b.box(C.navy, dir * 2.947, 1.003, -1.736, 1.182, 1.982, 0.116)
      for (const end of [-1, 1])
        b.box(C.black, dir * 2.947 + end * 0.566, 1.003, -1.568, 0.062, 1.982, 0.565)
      b.box(C.oak, dir * 2.947, 1.982, -1.568, 1.195, 0.057, 0.565)
      for (let j = 0; j < 4; j++) {
        b.box(C.honey, dir * 2.947, 0.43 + j * 0.432, -1.496, 1.129, 0.048, 0.466)
        for (let k = 0; k < 6; k++)
          b.box(
            colors[(k + j) % 5],
            dir * (2.534 + k * 0.124),
            0.579 + j * 0.432,
            -1.48,
            0.095,
            0.244 + (k % 3) * 0.032,
            0.236
          )
      }
      plant(b, dir * 2.957, 2.009, -1.544, 0.717, C.white)
      block(dir * 2.947, -1.547, 1.207, 0.517)
    }
    b.round(C.navy, 0, 0.19, -0.849, 0.341, 0.046)
    b.round(C.bluegrey, 0, 0.328, -0.849, 0.062, 0.264)
    b.soft(C.charcoal, 0, 0.48, -0.848, 0.764, 0.169, 0.743, 0.068)
    b.soft(C.blue, 0, 0.901, -1.168, 0.751, 0.927, 0.192, 0.081, 0.127)
    b.soft(C.walnut, 0, 0.915, -1.089, 0.691, 0.721, 0.143, 0.06, 0.127)
    b.box(C.navy, 0, 0.839, 0.291, 1.72, 0.018, 0.959)
    b.soft(C.steel, 0, 0.869, 0.314, 0.796, 0.033, 0.491, 0.015)
    b.soft(C.charcoal, 0, 1.117, 0.56, 0.794, 0.513, 0.044, 0.022, 0.132)
    b.round(C.mint, 0, 1.114, 0.589, 0.057, 0.015, 1, PI / 2)
    mug(b, 0.949, 0.836, 0.223, C.teal)
    book(b, -1.22, 0.833, 0.398, 0.425, 0.571, C.orange, 0.124)
    plant(b, 1.438, 0.832, 0.455, 0.786)
    b.box(C.pale, 0, 1.577, -1.926, 2.265, 0.886, 0.043)
    b.box(C.teal, 0, 1.578, -1.892, 2.164, 0.78, 0.033)
    b.round(C.marigold, 0.557, 1.601, -1.857, 0.253, 0.023, 1, PI / 2)
    b.box(C.mint, -0.481, 1.51, -1.856, 0.89, 0.079, 0.019, 0, 0, 0.218)
    block(0, 0.302, 3.76, 1.317)
    block(0, -0.981, 0.842, 0.826)
  } else if (id === 'server') {
    b.soft(C.navy, 0, 0.152, -0.683, 5.828, 0.237, 1.566, 0.069)
    b.box(C.mint, 0, 0.231, 0.103, 5.492, 0.027, 0.017)
    for (let rack = -2; rack <= 2; rack++) {
      const u = rack * 1.113
      b.soft(C.navy, u, 1.223, -0.676, 1.067, 1.956, 1.146, 0.039)
      b.box(C.black, u, 1.231, -0.096, 0.96, 1.811, 0.04)
      for (let j = 0; j < 11; j++) {
        const y = 0.454 + j * 0.154
        b.box(C.charcoal, u, y, -0.061, 0.868, 0.124, 0.042)
        b.box(C.navy, u - 0.114, y, -0.033, 0.575, 0.069, 0.018)
        b.box((j + rack) % 4 ? C.mint : C.marigold, u + 0.342, y, -0.032, 0.063, 0.045, 0.021)
        b.box(C.aqua, u + 0.257, y, -0.032, 0.033, 0.036, 0.022)
      }
      b.box(C.teal, u, 2.014, -0.04, 0.819, 0.038, 0.028)
      for (const dir of [-1, 1]) b.box(C.bluegrey, u + dir * 0.471, 1.237, -0.041, 0.035, 1.766, 0.084)
    }
    for (let i = 0; i < 5; i++) b.box(C.bluegrey, 0, 0.043, 0.943 + i * 0.082, 4.453, 0.011, 0.021)
    block(0, -0.681, 5.849, 1.591)
  } else {
    // Coffee counter, cups, stools and a small sofa.
    b.soft(C.honey, -1, 0.524, -1.136, 4.543, 0.988, 1.235, 0.052)
    b.soft(C.white, -1, 1.035, -1.121, 4.619, 0.106, 1.319, 0.052)
    for (let j = -12; j <= 12; j++) b.box(C.walnut, -1 + j * 0.167, 0.547, -0.51, 0.053, 0.772, 0.044)
    b.soft(C.charcoal, -1.542, 1.396, -1.107, 1.128, 0.632, 0.682, 0.055)
    b.box(C.steel, -1.542, 1.471, -0.751, 1.065, 0.392, 0.038)
    b.box(C.navy, -1.542, 1.42, -0.707, 0.9, 0.114, 0.082)
    for (const dir of [-1, 1]) {
      b.round(C.orange, -1.542 + dir * 0.345, 1.576, -0.715, 0.052, 0.036, 1, PI / 2)
      b.round(C.black, -1.542 + dir * 0.184, 1.293, -0.707, 0.024, 0.163)
      mug(b, -1.542 + dir * 0.184, 1.104, -0.694, C.white)
    }
    b.box(C.honey, -1.315, 1.899, -1.657, 3.653, 0.072, 0.457)
    for (let j = 0; j < 7; j++) mug(b, -2.691 + j * 0.296, 1.938, -1.601, colors[j % 5])
    plant(b, 0.792, 1.089, -1.183, 0.953)
    plant(b, -2.83, 1.089, -1.29, 0.713)
    block(-1, -1.12, 4.622, 1.313)
    for (let i = 0; i < 3; i++) {
      const u = -2.51 + i * 1.289
      b.round(C.black, u, 0.075, 0.182, 0.264, 0.074)
      b.round(C.steel, u, 0.368, 0.182, 0.057, 0.598)
      b.round(C.orange, u, 0.684, 0.182, 0.323, 0.113)
      block(u, 0.182, 0.625, 0.625)
    }
    b.soft(C.orange, 2.506, 0.392, -1.057, 1.673, 0.591, 1.094, 0.131)
    b.soft(C.orange, 2.506, 0.862, -1.47, 1.683, 0.734, 0.302, 0.139)
    b.soft(C.marigold, 2.506, 0.683, -0.958, 1.538, 0.14, 0.72, 0.068)
    b.soft(C.pale, 2.77, 0.911, -1.135, 0.433, 0.429, 0.152, 0.067, -0.23, 0, 0.173)
    block(2.506, -1.064, 1.72, 1.107)
  }
  const built = b.build(mat, title + ' furniture')
  obj.add(built)
  // Signage remains legible from above even when the outer wall faces away.
  const decal = canvas(512, 128)
  if (decal) {
    decal.fillStyle = '#1e3041'
    decal.fillRect(0, 0, 512, 128)
    decal.fillStyle = '#' + new THREE.Color(accent).getHexString()
    decal.fillRect(0, 0, 14, 128)
    decal.fillRect(498, 0, 14, 128)
    decal.font = 'bold 72px system-ui'
    decal.textAlign = 'center'
    decal.fillText(title, 256, 88)
    panel(
      obj,
      title + ' entry marker',
      2.08,
      0.52,
      -2.53 * side,
      0.042,
      1.67,
      decal,
      C.blue,
      (side * PI) / 2,
      -PI / 2
    )
  }
  return { id, x, z, object: obj }
}

export function buildWorld(scene) {
  const root = group(scene, 'Sweatshop • studio')
  const library = new Library()
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83, metalness: 0.03 })
  const desks = [],
    colliders = []
  function collider(x, z, w, d) {
    colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 })
  }
  const hemi = new THREE.HemisphereLight(0xfff5ec, 0xd6daee, 1.71)
  const sun = new THREE.DirectionalLight(0xffe0b8, 2.12)
  sun.position.set(9.4, 16, -15.8)
  sun.castShadow = true
  const shadowSize = smallGPU ? 1024 : 1536
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  // Furniture and the sun are fixed. Reuse their shadows between animation
  // samples. Even an unoccupied floor has a patrolling manager.
  sun.shadow.autoUpdate = false
  sun.shadow.needsUpdate = true
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 15, bottom: -15, near: 0.5, far: 50 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.023
  sun.shadow.bias = -0.00016
  const fill = new THREE.DirectionalLight(0xd5edff, 0.73)
  fill.position.set(-9, 7, 13)
  root.add(hemi, sun, fill)
  const chairModels = colors.map((color) => chair(library, mat, color))
  const templates = new Map(),
    screens = []
  for (let i = 0; i < 20; i++) {
    const row = Math.floor(i / 5),
      col = i % 5
    const x = (col - 2) * 3.6,
      z = (row - 1.5) * 3.6
    const object = group(root, 'Desk ' + pad(i), x, 0, z)
    object.userData.seat = i
    const variant = (i + row * 2) % 5,
      side = i % 2 ? 1 : -1
    const style = variant * side + 10 * side
    if (!templates.has(style)) templates.set(style, workstation(library, mat, variant, side))
    object.add(templates.get(style).clone())
    const seat = chairModels[variant].clone()
    seat.position.z = 0.94
    object.add(seat)
    const ctx = canvas(480, 270)
    paintScreen(ctx, i, null)
    const monitor = panel(object, 'Display ' + pad(i), 1.163, 0.654, 0, 1.185, -0.2, ctx, C.navy)
    monitor.userData.display = true
    monitor.userData.state = null
    screens.push({ ctx, previous: '', map: monitor.material.map })
    desks.push({ x, z, object, chair: seat, monitor })
    collider(x, z, 2.2, 1.05)
    collider(x, z + 0.937, 0.712, 0.812)
  }
  const areas = wings.map((spec) => room(root, library, mat, spec, collider))
  const wood = panel(
    root,
    'Oak floor',
    28,
    20,
    0,
    0,
    0,
    floorPaint(desks, areas),
    C.honey,
    0,
    -PI / 2,
    true
  )
  wood.material.roughness = 0.85
  wood.receiveShadow = true
  skyline(root, library)
  cityBelow(root)
  ceiling(root)
  envelope(root, library, wood, mat, collider)
  const doorway = royalWing(root, library, mat, collider)
  const privateDesks = {
    boss: privateDesk(root, library, mat, collider, 'boss'),
    ellis: privateDesk(root, library, mat, collider, 'ellis'),
  }
  library.release()
  const lights = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.14, 0.014, 0.009),
    new THREE.MeshBasicMaterial(),
    20
  )
  lights.name = 'Computer activity lamps'
  lights.raycast = () => {}
  for (let i = 0; i < 20; i++) {
    const { x, z } = desks[i]
    lights.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x + 0.403, 0.843, z - 0.203))
    lights.setColorAt(i, new THREE.Color(0x425367))
  }
  root.add(lights)
  const current = new Array(20)
  const tint = new THREE.Color()
  let disposed = false,
    stamp = -1,
    lastShadow = -1,
    lastCount = 0
  // Only the monitor in close-up needs a high-resolution map. Reuse one across
  // the whole floor and keep every normal-sized screen up to date underneath.
  let closeup = null,
    enlarged = null,
    focusIndex = null
  function update(t, dt, agents = [], camera, focused = null) {
    if (disposed) return
    const shadowHz = !agents.length ? 6 : smallGPU ? 9 : camera?.userData?.mode === 'first' ? 20 : 14
    if (lastCount !== agents.length || t - lastShadow >= 1 / shadowHz) {
      sun.shadow.needsUpdate = true
      lastShadow = t
      lastCount = agents.length
    }
    if (!Number.isInteger(focused) || !desks[focused]) focused = null
    const refocus = focusIndex !== focused
    if (refocus) {
      if (focusIndex !== null) desks[focusIndex].monitor.material.map = screens[focusIndex].map
      focusIndex = focused
      if (focused !== null) {
        if (!enlarged) {
          closeup = canvas(1440, 810)
          if (closeup) {
            closeup.scale(3, 3)
            enlarged = texture(closeup, 4)
          }
        }
        if (enlarged) desks[focused].monitor.material.map = enlarged
      }
    }
    current.fill(null)
    for (const agent of agents) if (!agent.dismissed) current[agent.seat % 20] = agent
    const tick = Math.floor(t * 12)
    let changed = false
    for (let i = 0; i < 20; i++) {
      const agent = current[i],
        screen = screens[i]
      const key = agent
        ? [agent.key, agent.name, agent.state, agent.kind, agent.tool, agent.project].join('\0')
        : ''
      const repaint = key !== screen.previous
      if (repaint) {
        screen.previous = key
        paintScreen(screen.ctx, i, agent)
        const map = screen.map
        if (map) map.needsUpdate = true
        desks[i].monitor.userData.state = agent?.state ?? null
      }
      if (enlarged && focused === i && (refocus || repaint)) {
        paintScreen(closeup, i, agent)
        enlarged.needsUpdate = true
      }
      const active = inMotion.has(agent?.state)
      if (!repaint && (!active || stamp === tick)) continue
      tint.set(agent ? (states[agent.state] || states.unknown)[1] : 0x425367)
      if (active) tint.multiplyScalar(0.64 + 0.35 * Math.sin(t * 4 + i))
      lights.setColorAt(i, tint)
      changed = true
    }
    if (changed) lights.instanceColor.needsUpdate = true
    stamp = tick
  }
  function dispose() {
    if (disposed) return
    disposed = true
    root.removeFromParent()
    const resources = new Set()
    for (const { map } of screens) if (map) resources.add(map)
    if (enlarged) resources.add(enlarged)
    root.traverse((obj) => {
      if (obj.geometry) resources.add(obj.geometry)
      if (obj.material) {
        resources.add(obj.material)
        if (obj.material.map) resources.add(obj.material.map)
      }
      if (obj.isInstancedMesh) resources.add(obj)
    })
    for (const resource of resources) resource.dispose()
    sun.shadow.dispose()
    root.clear()
    screens.length = 0
    current.fill(null)
  }
  return { desks, areas, doorway, privateDesks, colliders, update, dispose }
}

// Seen below the open edge in management view. A small, repeating neighbourhood
// gives the office an elevation cue without thousands of tiny meshes.
function cityBelow(root) {
  const ctx = canvas(1024, 1024)
  if (!ctx) return
  const rand = randomSequence(779)
  ctx.fillStyle = '#19283b'
  ctx.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      const x = 128 * i,
        y = 128 * j
      ctx.fillStyle = '#223145'
      ctx.fillRect(x + 8, y + 8, 112, 112)
      ctx.fillStyle = '#334155'
      ctx.fillRect(x + 11, y + 9, 104, 2)
      ctx.fillRect(x + 9, y + 11, 2, 103)
      for (let k = 0; k < 3; k++) {
        const u = x + 16 + rand() * 60,
          v = y + 16 + rand() * 60
        ctx.fillStyle = '#1c2a3a'
        ctx.fillRect(u, v + 5, 32, 32)
        ctx.fillStyle = rand() < 0.5 ? '#27384c' : '#2b394d'
        ctx.fillRect(u, v, 32, 32)
        ctx.fillStyle = '#1f2c40'
        ctx.fillRect(u + 5, v + 5, 12, 9)
        ctx.fillStyle = '#b8a493'
        if (rand() > 0.3) ctx.fillRect(u + 21, v + 7, 3, 2)
      }
      for (let k = 0; k < 6; k++) {
        const v = rand() * 112
        ctx.fillStyle = rand() > 0.5 ? '#c4a887' : '#7b7687'
        ctx.fillRect(x + v, y + 4, 5, 1.8)
        ctx.fillRect(x + 4, y + 112 - v, 1.8, 5)
      }
    }
  const below = panel(root, 'Neighbourhood', 224, 224, 0, -23.2, 0, ctx, C.navy, 0, -PI / 2)
  below.material.map.repeat.set(5, 5)
  below.material.map.wrapS = below.material.map.wrapT = THREE.RepeatWrapping
  below.raycast = () => {}
}

// Only the underside is visible. There is no lid over the dollhouse view.
function ceiling(root) {
  const ctx = canvas(2048, 1536)
  if (!ctx) return
  ctx.fillStyle = '#354455'
  ctx.fillRect(0, 0, 2048, 1536)
  for (let x = 0; x < 2048; x += 128) {
    for (let y = 0; y < 1536; y += 128) {
      ctx.fillStyle = '#455160'
      ctx.fillRect(x + 1, y + 1, 126, 126)
      ctx.fillStyle = '#566575'
      ctx.fillRect(x + 2, y + 2, 124, 1)
      if (x % 512 === 0 && y % 512 === 128) {
        ctx.fillStyle = '#303c4a'
        for (let i = 0; i < 10; i++) ctx.fillRect(x + 23, y + 21 + i * 8, 82, 4)
      }
    }
  }
  for (let i = 0; i < 6; i++) {
    const x = 362 + i * 265
    ctx.fillStyle = '#303a48'
    ctx.fillRect(x - 9, 0, 18, 1536)
    for (let y = 64; y < 1536; y += 256) {
      ctx.shadowBlur = 30
      ctx.shadowColor = '#fff1be'
      ctx.fillStyle = '#fff5d2'
      ctx.fillRect(x - 4, y, 8, 125)
      ctx.shadowBlur = 0
    }
  }
  for (const x of [0, 1767])
    for (let k = 0; k < 18; k++) {
      ctx.fillStyle = k % 2 ? '#946849' : '#ad7d53'
      ctx.fillRect(x + 5 + 15 * k, 0, 11, 1536)
    }
  const ceiling = panel(
    root,
    'Ceiling and light tracks',
    28.1,
    20.1,
    0,
    4.233,
    0,
    ctx,
    C.blue,
    0,
    PI / 2
  )
  ceiling.raycast = () => {}
}
