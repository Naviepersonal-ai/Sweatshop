import { miaPortrait } from './companion2d.js'

// World-space props are drawn in the same coordinates as the studio. The
// portrait has its own, finer pixel grid for the front-facing camera.
const ink = '#302738'
const skin = '#edb583'
const gold = '#ffbd4e'
const edge = '#a65939'
const clamp = (n, max = 1) => Math.min(max, Math.max(0, n))
const mix = (a, b, k) => a + (b - a) * k
const ease = (n) => {
  const x = clamp(n)
  return x * x * (3 - 2 * x)
}

export const contactTime = 0.36
export const swingLength = 0.87
export function whipPose(age) {
  if (age == null) return { wind: 0, cast: 0, recoil: 0, pulse: 0, flare: 0 }
  const wind = ease(age / 0.21) * (1 - ease((age - 0.21) / 0.15))
  const cast = ease((age - 0.21) / 0.15) * (1 - ease((age - 0.41) / 0.46))
  const pulse = clamp((age - contactTime) / 0.3)
  return {
    wind,
    cast,
    pulse,
    recoil: pulse === 1 ? 0 : Math.sin(Math.PI * pulse) * (1 - 0.5 * pulse),
    flare: age >= contactTime && pulse < 1 ? 1 - pulse : 0,
  }
}

function drawArm(c, x, y, color, hand) {
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.beginPath()
  c.moveTo(10, -24)
  c.lineTo(16, Math.min(-17, y + 5))
  c.lineTo(x, y)
  c.strokeStyle = ink
  c.lineWidth = 11
  c.stroke()
  c.strokeStyle = color
  c.lineWidth = 6
  c.stroke()
  c.fillStyle = ink
  c.fillRect(x - 5, y - 5, 10, 10)
  c.fillStyle = hand
  c.fillRect(x - 3, y - 3, 6, 6)
}

function camera(c) {
  const r = (x, y, w, h, col) => {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  r(11, -31, 12, 7, ink)
  r(14, -29, 6, 2, '#e7e3cf')
  r(5, -27, 27, 18, ink)
  r(7, -25, 23, 5, '#ddd7cc')
  r(8, -19, 21, 8, '#45475b')
  r(13, -24, 12, 12, ink)
  r(15, -22, 8, 8, '#75d8d0')
  r(16, -21, 6, 6, '#33557b')
  r(16, -21, 3, 3, '#e2ffef')
  r(26, -24, 3, 3, '#ff7054')
  r(25, -28, 4, 2, '#e85d50')
  r(27, -17, 6, 6, ink)
  r(28, -16, 4, 4, skin)
}

function impact(c, x, y, pose) {
  if (!pose.flare) return
  c.save()
  c.translate(x, y)
  c.globalAlpha = Math.min(1, pose.flare * 2)
  const spread = 10 + pose.pulse * 23
  c.fillStyle = '#ffcd4a'
  c.strokeStyle = '#612e37'
  c.lineWidth = 2
  c.beginPath()
  for (let i = 0; i < 16; i++) {
    const a = (i / 8 + 0.08) * Math.PI
    const n = i % 2 ? 5 : 15 + (i % 3) * 3
    const px = Math.cos(a) * n * pose.flare,
      py = Math.sin(a) * n * pose.flare
    if (!i) c.moveTo(px, py)
    else c.lineTo(px, py)
  }
  c.closePath()
  c.fill()
  c.stroke()
  c.fillStyle = '#fffcd5'
  c.fillRect(-3, -3, 7, 7)
  for (let i = 0; i < 7; i++) {
    const theta = (i * 2 * Math.PI) / 7
    const px = Math.round(Math.cos(theta) * spread),
      py = Math.round(Math.sin(theta) * spread)
    c.fillStyle = i % 2 ? '#fff6b8' : '#ffe089'
    c.fillRect(px - 3, py - 1, 7, 3)
    c.fillRect(px - 1, py - 3, 3, 7)
  }
  c.restore()
}

// The hand draws back first. A bend runs down the cord before the tip
// straightens, touches the target and curls back into a loose coil.
export function heldProp(c, player, t, item, action, shirt, hand = skin) {
  const { x, y, dir } = player
  const pose = whipPose(action?.age)
  const { wind, cast } = pose
  const bob = Math.round((1 + Math.sin(t * 3)) * 0.82)
  c.save()
  c.translate(Math.round(x), Math.round(y))
  c.scale(dir, 1)
  const handX = Math.round(17 - 5 * wind + 7 * cast)
  const handY = Math.round(-16 - bob - 19 * wind - 10 * cast)
  drawArm(c, handX, handY, shirt, hand)
  if (item === 'camera') {
    camera(c)
    c.restore()
    return
  }
  const tx = action ? (action.target.x - x) * dir : handX + 65
  const ty = action ? action.target.y - y : handY - 5
  const forward = Math.atan2(ty - handY, tx - handX)
  const angle = mix(-0.94 - 1.35 * wind, forward, cast)
  const hx = handX + 15 * Math.cos(angle),
    hy = handY + 15 * Math.sin(angle)
  const flip = Math.sin(t * 3) * 1.35
  const tipX = mix(hx + 6 - 57 * wind, tx, cast)
  const tipY = mix(hy + 16 + flip - 18 * wind, ty, cast)
  const aX = mix(hx + 34 - 44 * wind, hx + (tx - hx) * 0.32, cast)
  const aY = mix(hy - 5 - 42 * wind, hy + (ty - hy) * 0.3 - 6, cast)
  const bX = mix(hx + 9 - 83 * wind, hx + (tx - hx) * 0.8, cast)
  const bY = mix(hy + 51 - 76 * wind, hy + (ty - hy) * 0.7 - 4, cast)
  // During the forward throw the slack forms a high moving loop.
  const loop = Math.sin(Math.PI * cast) * (action?.age < contactTime ? -44 : 15)
  c.beginPath()
  c.moveTo(hx, hy)
  c.bezierCurveTo(aX, aY + loop, bX, bY + loop, tipX, tipY)
  c.lineWidth = 5
  c.strokeStyle = ink
  c.stroke()
  c.lineWidth = 2.3
  c.strokeStyle = '#ed9254'
  c.stroke()
  c.fillStyle = ink
  c.fillRect(tipX - 3, tipY - 3, 6, 6)
  c.fillStyle = gold
  c.fillRect(tipX - 2, tipY - 2, 4, 4)
  c.save()
  c.translate(handX, handY)
  c.rotate(angle)
  c.fillStyle = ink
  c.fillRect(-7, -4, 24, 8)
  c.fillStyle = '#93473b'
  c.fillRect(-5, -2, 20, 4)
  c.fillStyle = gold
  c.fillRect(11, -3, 4, 6)
  c.fillRect(-6, -3, 3, 6)
  c.fillStyle = hand
  c.fillRect(-2, -3, 6, 6)
  c.restore()
  if (action?.key) impact(c, tx, ty, pose)
  c.restore()
}

// Three-quarter, waist-up portrait. The manager wears the floor sprite's
// gold crown, dark frames, teal jacket, pin and red tie.
export function portrait(c, width, height, manager, pose, zoom, t, side, companion = false) {
  const size = Math.min(height / 83, width / 153) * (1 + 0.26 * (zoom - 1))
  const center = companion ? width / 2 - 31 * size : clamp(Math.max(40 * size, width * 0.32), width / 2)
  const shirt = manager.color
  const light = '#56a7a5',
    dark = '#214b63',
    pale = '#ffe0b0',
    shadow = '#c87854'
  const hair = '#443040',
    brightHair = '#744852'
  const r = (x, y, w, h, color) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  c.save()
  c.translate(side === 1 ? Math.round(center) : Math.round(width - center), height)
  c.scale(side * size, size)
  if (companion) {
    c.save()
    c.translate(62, 0)
    c.scale(-1, 1)
    miaPortrait(c, pose, t)
    c.restore()
  }
  const bob = Math.round(Math.sin(2.4 * t))
  c.translate(0, -68 + bob)
  // The camera arm reaches beyond the lower corner of the frame.
  r(-18, 45, 36, 33, ink)
  r(-22, 48, 44, 32, ink)
  r(-25, 52, 50, 28, ink)
  r(-30, 56, 57, 25, ink)
  r(-35, 60, 40, 22, ink)
  r(-41, 64, 37, 18, ink)
  r(-17, 47, 34, 28, shirt)
  r(-21, 50, 41, 24, shirt)
  r(-24, 54, 16, 20, shirt)
  r(-28, 58, 14, 16, shirt)
  r(-34, 62, 21, 12, shirt)
  r(-40, 66, 21, 8, shirt)
  for (let i = 0; i < 5; i++) r(-34 + i * 4, 62 - i * 3, 5, 2, light)
  for (let i = 0; i < 5; i++) r(-28 + i * 3, 68 - i * 3, 3, 5, dark)
  r(17, 51, 3, 21, dark)
  r(11, 58, 4, 14, dark)
  r(-10, 46, 20, 4, dark)
  r(-5, 44, 10, 6, shadow)
  r(-4, 49, 8, 23, '#fff1ce')
  r(-6, 48, 12, 4, '#fffef2')
  r(-3, 51, 6, 4, '#a33c39')
  r(-2, 51, 4, 3, '#ff8d57')
  r(-2, 55, 4, 15, '#df5740')
  r(-1, 56, 2, 14, '#f4794f')
  for (const d of [-1, 1]) {
    c.save()
    c.scale(d, 1)
    for (let i = 0; i < 5; i++) r(9 - i, 50 + i * 3, 4, 4, dark)
    for (let i = 0; i < 5; i++) r(8 - i, 49 + i * 3, 3, 4, light)
    c.restore()
  }
  r(-16, 53, 6, 5, ink)
  r(-15, 54, 4, 3, gold)
  r(-15, 54, 2, 1, '#fff1ad')
  // Face, ears, layered dark hair and highlighted frames.
  r(-14, 12, 28, 35, ink)
  r(-18, 15, 36, 29, ink)
  r(-20, 21, 40, 17, ink)
  r(-21, 29, 42, 9, ink)
  r(-19, 30, 38, 6, shadow)
  r(-19, 30, 4, 3, skin)
  r(-16, 16, 32, 22, hair)
  r(-13, 14, 26, 23, hair)
  r(-14, 24, 28, 18, skin)
  r(-12, 42, 24, 3, shadow)
  r(-11, 40, 22, 4, skin)
  r(12, 26, 2, 15, shadow)
  r(-12, 25, 2, 12, pale)
  r(-14, 23, 3, 9, hair)
  r(12, 23, 3, 7, hair)
  r(-13, 22, 26, 3, shadow)
  r(-14, 20, 24, 4, hair)
  r(-10, 21, 5, 5, hair)
  r(-5, 22, 6, 5, hair)
  r(1, 22, 5, 3, hair)
  r(13, 17, 3, 3, brightHair)
  r(-15, 18, 4, 2, brightHair)
  r(-11, 17, 6, 2, brightHair)
  for (const d of [-1, 1]) {
    c.save()
    c.scale(d, 1)
    r(1, 28, 14, 10, ink)
    r(3, 30, 10, 6, '#edaf7c')
    r(3, 30, 10, 4, pale)
    r(10, 30, 3, 1, '#fffce3')
    r(11, 31, 2, 1, '#fffce3')
    r(1, 29, 1, 7, '#645064')
    r(3, 28, 8, 1, '#645064')
    r(15, 30, 2, 2, ink)
    if (pose === 'peace' && d === 1) {
      r(5, 33, 6, 1, ink)
      r(6, 32, 4, 1, ink)
    } else if (pose === 'wave') {
      r(5, 32, 6, 2, ink)
      r(6, 31, 4, 1, ink)
    } else {
      r(6, 31, 3, 5, ink)
      r(6, 31, 1, 1, '#fffaf0')
    }
    r(8, 38, 4, 1, '#e28764')
    if (pose === 'flex') {
      r(5, 26, 5, 1, ink)
      r(3, 27, 4, 1, ink)
    }
    c.restore()
  }
  r(-1, 30, 2, 2, ink)
  r(-1, 35, 3, 2, shadow)
  if (pose === 'neutral') {
    r(-3, 40, 6, 1, edge)
    r(3, 39, 1, 1, edge)
  } else {
    r(-5, 39, 10, 2, ink)
    r(-4, 41, 8, 2, '#903945')
    r(-4, 39, 8, 1, '#fffde3')
    r(-2, 42, 4, 1, '#ff9584')
    if (pose === 'flex') r(-4, 40, 8, 2, '#fffde3')
  }
  // Crown with three stepped points and a center jewel.
  r(-17, 11, 34, 6, ink)
  r(-18, 5, 7, 9, ink)
  r(11, 5, 7, 9, ink)
  r(-4, 3, 8, 11, ink)
  r(-2, 1, 4, 3, ink)
  for (const d of [-1, 1]) {
    c.save()
    c.scale(d, 1)
    r(7, 9, 6, 5, ink)
    r(12, 7, 4, 6, gold)
    r(9, 11, 6, 3, gold)
    r(14, 7, 2, 4, '#fff0a8')
    c.restore()
  }
  r(-2, 4, 4, 10, gold)
  r(-1, 3, 2, 3, '#fff0a8')
  r(-15, 13, 30, 2, gold)
  r(-14, 14, 28, 1, '#f7922d')
  r(-2, 11, 4, 4, edge)
  r(-1, 11, 3, 3, '#ef6052')
  r(-1, 11, 1, 1, '#fff0c6')
  // Pose hand, animated at the wrist. Only the free arm changes.
  if (pose === 'neutral') {
    r(19, 52, 4, 31, shirt)
    r(22, 58, 3, 20, dark)
  } else {
    c.save()
    c.translate(29, 48)
    if (pose === 'wave') c.rotate(0.14 * Math.sin(t * 6))
    if (pose === 'flex') {
      r(-9, -6, 17, 17, ink)
      r(-7, -4, 13, 12, shirt)
      r(-8, 2, 15, 5, dark)
      r(-5, -3, 8, 2, light)
      r(-9, -11, 17, 10, ink)
      r(-6, -9, 11, 7, skin)
      r(-10, -16, 14, 10, ink)
      r(-8, -14, 10, 7, skin)
      r(-6, -12, 1, 3, shadow)
      r(-3, -12, 1, 3, shadow)
      r(-9, -9, 8, 3, pale)
      r(-10, -8, 4, 3, shadow)
    } else {
      r(-6, -11, 13, 26, ink)
      r(-4, -8, 9, 20, skin)
      r(-4, -8, 2, 16, pale)
      r(-8, -12, 16, 11, ink)
      r(-6, -10, 12, 8, skin)
      if (pose === 'peace') {
        for (const d of [-1, 1]) {
          c.save()
          c.scale(d, 1)
          r(1, -18, 6, 9, ink)
          r(3, -23, 6, 8, ink)
          r(5, -21, 2, 6, pale)
          r(3, -16, 2, 8, skin)
          c.restore()
        }
        r(-5, -11, 10, 4, skin)
        r(-5, -9, 10, 1, shadow)
        r(-2, -7, 6, 2, pale)
      } else {
        r(-7, -20, 14, 12, ink)
        for (let i = 0; i < 4; i++) {
          r(-7 + i * 3, -22 - (i % 2) * 2, 4, 13, ink)
          r(-6 + i * 3, -20 - (i % 2) * 2, 2, 11, pale)
        }
        r(-10, -14, 5, 9, ink)
        r(-8, -12, 4, 6, skin)
        r(-5, -10, 10, 4, skin)
      }
    }
    c.restore()
    r(12, 51, 16, 14, ink)
    r(23, 50, 12, 14, ink)
    r(13, 53, 20, 8, shirt)
    r(12, 58, 20, 4, dark)
    r(16, 53, 9, 2, light)
    r(24, 49, 10, 5, '#fff1ce')
    r(14, 64, 9, 10, shirt)
  }
  c.restore()
}
