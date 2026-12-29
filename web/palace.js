// The chamber has a fixed vertical pixel grid. Taller or wider windows reveal
// different amounts of the city, while the chair and desk keep their proportions.
import { person, makeCrown } from './sprites.js'
import { drawMia, restingMia } from './companion2d.js'

const H = 240
const king = { look: 0, color: '#387687', manager: true }
const ink = '#21182f',
  brass = '#8a4930',
  gold = '#e7953b',
  glint = '#ffcc69',
  ivory = '#fff1af'
const round = Math.round
const clamp = (x, low, high) => Math.min(high, Math.max(low, x))

// Build the architecture at native resolution once, with the origin at the
// centre of the back wall. Deliberate stair steps keep curved edges crisp.
function furnish(w, height, top, companion) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = height
  let c = canvas.getContext('2d')
  const half = w / 2
  const floorEnd = height - top
  c.translate(half, top)
  const r = (x, y, width, height, color) => {
    c.fillStyle = color
    c.fillRect(round(x), round(y), round(width), round(height))
  }
  function both(fn) {
    fn()
    c.save()
    c.scale(-1, 1)
    fn()
    c.restore()
  }
  function shine(x, y, radius, color) {
    const gradient = c.createRadialGradient(x, y, 0, x, y, radius)
    gradient.addColorStop(0, color)
    gradient.addColorStop(1, color.slice(0, 7) + '00')
    r(x - radius, y - radius, radius * 2, radius * 2, gradient)
  }
  function band(top, bottom, ...colors) {
    const grad = c.createLinearGradient(0, top, 0, bottom)
    colors.forEach((color, i) => grad.addColorStop(i / (colors.length - 1), color))
    return grad
  }
  function disc(x, y, rx, ry, col) {
    for (let i = -ry; i <= ry; i++) {
      const a = round(rx * Math.sqrt(1 - (i * i) / (ry + 0.25) ** 2))
      r(x - a, y + i, a * 2 + 1, 1, col)
    }
  }
  function jewel(x, y, size, col) {
    for (let i = -size; i <= size; i++) {
      const a = size - Math.abs(i)
      r(x - a, y + i, 2 * a + 1, 1, col)
    }
  }
  function frame(x, y, width, height, ...colors) {
    colors.forEach((color, i) => r(x + i, y + i, width - 2 * i, height - 2 * i, color))
  }
  function bead(x, y, s) {
    disc(x, y, s, s, ink)
    disc(x, y, s - 1, s - 1, brass)
    disc(x, y - 1, s - 2, s - 2, gold)
    r(x - 1, y - 2, 2, 2, ivory)
  }
  let seed = 179
  const random = (n) =>
    Math.floor(n * ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296))

  // Sunset behind three layers of buildings. The lights, clouds and rooflines
  // keep their positions when the visitor moves or a photo is taken.
  const sun = -Math.min(half - 44, 109)
  r(-half, 0, w, 142, band(0, 125, '#282455', '#695391', '#dc788a', '#ffbb76', '#ffe196'))
  shine(sun, 72, 77, '#ffab727a')
  for (let i = 0; i < w / 3; i++) {
    const x = random(w) - half,
      y = random(62)
    r(x, y, 1, 1, '#ffeded8c')
    if (i % 13 === 0) {
      r(x - 1, y, 3, 1, '#ffefa688')
      r(x, y - 1, 1, 3, '#ffefa688')
    }
  }
  disc(sun, 72, 19, 19, '#fff1b1')
  for (let i = 0; i < w / 8; i++) {
    const x = random(w) - half,
      y = random(45) + 39
    r(x, y, random(35) + 4, 2, '#ffafb672')
    r(x - 6, y + 2, random(37) + 15, 1, '#ffcfb077')
  }
  for (let layer = 0; layer < 3; layer++) {
    const color = ['#ae6481', '#684c7c', '#343559'][layer]
    for (let x = -half; x < half;) {
      const width = 8 + random(11) + layer * 3
      const y = 78 + random(24) + layer * 10
      r(x, y, width, 140 - y, color)
      if (random(3) === 0) {
        r(x + 2, y - 4, width - 5, 5, color)
        r(x + 4, y - 11, 1, 10, color)
        r(x + 4, y - 11, 1, 1, '#ffe5ae')
      }
      r(x, y, 2, 140 - y, '#ffad8750')
      r(x + width - 5, y, 5, 140 - y, '#26113844')
      for (let j = y + 3; j < 136; j += 5)
        for (let i = x + 3; i < x + width - 4; i += 4)
          if (random(3) > 0) r(i, j, 2, 2, random(2) ? '#ffce8dce' : '#f2b9db45')
      x += width + 1
    }
  }
  // A tall stepped clock tower against the right-hand window.
  const tower = -sun + 5
  for (let l = 0; l < 4; l++) {
    const a = 12 - l * 3,
      y = 91 - 6 * l
    r(tower - a, y, 2 * a, 8, '#413862')
    r(tower - a, y, 2 * a, 1, '#ffad87')
    for (let i = 2; i < 2 * a - 2; i += 3) r(tower + i - a, y + 2, 1, 3, '#fbcea7')
  }
  r(tower - 11, 97, 22, 34, '#39395a')
  r(tower - 1, 58, 2, 15, '#443866')
  r(tower - 1, 57, 2, 2, '#ffdaa0')
  disc(tower, 100, 7, 7, ink)
  disc(tower, 100, 5, 5, '#ffc78d')
  r(tower, 96, 1, 5, brass)
  r(tower, 100, 3, 1, brass)
  both(() => {
    for (let x = 62; x < half; x += 72) {
      r(x, 0, 5, 136, ink)
      r(x + 1, 0, 1, 135, '#c27d6c')
      r(x + 5, 0, 2, 135, '#ffdebb51')
      for (let y = 0; y < 132; y++) r(x + 8 + Math.floor(y / 3), y, 11, 1, '#ffdeb019')
    }
  })
  r(-half, 131, w, 20, ink)
  r(-half, 132, w, 3, glint)
  r(-half, 136, w, 6, '#683641')
  r(-half, 142, w, 2, brass)

  // Polished purple marble, brass inlays and a velvet runner.
  r(-half, 147, w, floorEnd - 147, band(147, floorEnd, '#8c576e', '#594363', '#29283f'))
  for (let x = -Math.ceil(half / 35) * 35; x < half; x += 35) {
    for (let y = 147; y < floorEnd; y++) {
      const left = Math.floor(x * (1 + (y - 147) / 142))
      const right = Math.floor((x + 35) * (1 + (y - 147) / 142))
      if ((Math.floor(y / 19) + Math.floor(x / 35)) % 2 === 0) r(left, y, right - left, 1, '#21162c24')
      r(left, y, 1, 1, '#32243e99')
      r(left + 1, y, 1, 1, '#fac69044')
    }
  }
  for (let y = 152; y < floorEnd; y += 19) {
    r(-half, y, w, 1, '#291c3e88')
    r(-half, y + 1, w, 1, '#edb98238')
  }
  both(() => {
    const spread = Math.min(0.39, Math.max(0.08, (half - 90) / (floorEnd - 147)))
    for (let y = 147; y < floorEnd; y++) {
      const edge = 84 + Math.floor((y - 147) * spread)
      r(0, y, edge, 1, '#351934')
      r(0, y, edge - 2, 1, '#cd7e47')
      r(0, y, edge - 4, 1, '#6d1f41')
      r(0, y, edge - 13, 1, '#f2aa54')
      r(0, y, edge - 14, 1, '#8f2442')
      r(0, y, edge - 17, 1, '#ac2e49')
      r(edge - 30, y, 13, 1, '#cf485447')
    }
    for (let y = 156; y < floorEnd; y += 13) {
      const x = 75 + Math.floor((y - 147) * spread)
      jewel(x, y, 3, glint)
      jewel(x, y, 1, brass)
    }
  })
  for (let center = 217; center < floorEnd + 16; center += 45) {
    for (let size = 4; size <= 16; size += 4) {
      for (let y = -size; y <= size; y++) {
        const dx = (size - Math.abs(y)) * 2
        r(-dx, center + y, 3, 1, '#dc755780')
        r(dx - 2, center + y, 3, 1, '#dc755780')
      }
    }
  }
  // Curtains tied back at the edge, with brass rope, tassels and fluted posts.
  const lamp = clamp(round(half * 0.68), 79, 147)
  both(() => {
    const edge = half - 17
    frame(edge, 0, 17, 157, ink, brass, gold, brass, '#552a40')
    r(edge + 5, 0, 2, 146, glint)
    r(edge + 11, 0, 1, 146, gold)
    for (let y = 0; y < 162; y++) {
      const slope = y < 83 ? (83 - y) / 83 : (y - 83) / 89
      const width = 12 + round(slope * slope * clamp(half * 0.36, 34, 93))
      const x = edge - width
      r(x, y, width + 3, 1, ink)
      r(x + 1, y, width + 1, 1, gold)
      r(x + 3, y, width - 1, 1, '#6b173b')
      for (let i = 0; i < 3; i++) {
        r(x + 4 + (i * (width - 2)) / 3, y, Math.max(2, (width - 2) / 5), 1, '#b02c46')
        r(x + 5 + (i * (width - 2)) / 3, y, 1, 1, '#ed5545')
      }
    }
    for (let i = 0; i < 6; i++) r(edge - 16 + i * 3, 84 - i, 4, 5, i % 2 ? gold : glint)
    r(edge - 14, 87, 1, 14, gold)
    bead(edge - 14, 101, 3)
    r(edge - 16, 104, 5, 6, glint)
    r(edge - 15, 104, 2, 6, gold)
    // Hanging polished lantern and crystal drops.
    r(lamp - 1, 0, 2, 30, ink)
    r(lamp, 0, 1, 30, gold)
    jewel(lamp, 29, 4, ink)
    jewel(lamp, 29, 3, gold)
    for (let i = 0; i < 6; i++) {
      r(lamp - i * 2, 31 + i, 4 * i + 1, 1, brass)
      r(lamp - i * 2, 31 + i, 2 * i + 1, 1, gold)
    }
    frame(lamp - 8, 36, 17, 14, ink, gold, ivory)
    for (const dx of [-4, 3]) r(lamp + dx, 38, 2, 10, '#d18c4d')
    frame(lamp - 11, 34, 23, 5, ink, glint, gold)
    frame(lamp - 10, 47, 21, 5, ink, gold, glint)
    for (let i = -1; i <= 1; i++) {
      r(lamp + i * 6, 52, 1, 5, gold)
      jewel(lamp + i * 6, 58 - Math.abs(i) * 3, 2, ivory)
    }
    shine(lamp, 43, 27, '#ffca6955')
  })
  // Velvet pelmet with a scalloped bullion fringe.
  const span = Math.max(80, round(half / 2))
  both(() => {
    for (let i = 0; i < half; i++) {
      const a = (Math.PI * (i % span)) / span
      const y = round(8 + Math.sin(a) * 13)
      r(i, 0, 1, y + 4, ink)
      r(i, 0, 1, y + 3, gold)
      r(i, 0, 1, y + 1, glint)
      r(i, 0, 1, y, '#711839')
      r(i, 0, 1, y - 2, '#b02d48')
      r(i, 0, 1, y - 5, '#7f1f40')
      r(i, 0, 1, y - 7, '#4b1732')
      if (i % 6 === 0) r(i, y + 3, 1, 2, glint)
    }
    bead(span, 8, 5)
    r(span - 1, 11, 2, 9, gold)
    jewel(span, 20, 2, glint)
  })
  if (top > 0) {
    r(-half, -top, w, top, band(-top, 0, '#231733', '#5c2d41'))
    for (let x = -half; x < half; x += 14) {
      r(x, -top, 4, top, '#29162b88')
      r(x + 4, -top, 1, top, '#eda66a4d')
    }
    r(-half, -top, w, 2, brass)
    r(-half, -2, w, 2, gold)
    if (top > 18)
      for (let x = -90; x <= 90; x += 30) {
        jewel(x, -round(top / 2), 5, brass)
        jewel(x, -round(top / 2), 3, glint)
        jewel(x, -round(top / 2), 1, ivory)
      }
  }
  r(-half, 0, w, 4, ink)
  r(-half, 2, w, 1, glint)
  jewel(0, 10, 9, ink)
  jewel(0, 10, 7, gold)
  jewel(0, 10, 5, ivory)
  jewel(0, 10, 3, '#22868e')
  r(-1, 8, 2, 2, '#96f6da')
  // Twin laurel trees in high gloss ceramic pots.
  function topiary(x, y) {
    disc(x, y, 20, 4, '#23183088')
    for (let i = 0; i < 16; i++) {
      const n = 9 + Math.floor((15 - i) / 4)
      r(x - n, y - 16 + i, n * 2, 1, ink)
      r(x - n + 2, y - 16 + i, n * 2 - 4, 1, '#215266')
      r(x - n + 4, y - 16 + i, 3, 1, '#388b8c')
    }
    frame(x - 14, y - 20, 28, 6, ink, gold, glint)
    jewel(x, y - 9, 4, gold)
    jewel(x, y - 9, 2, ivory)
    r(x - 2, y - 34, 4, 14, ink)
    r(x - 1, y - 34, 1, 14, brass)
    for (let i = 0; i < 3; i++) {
      const dx = x + [-8, 8, 0][i],
        dy = y - 34 - (i === 2 ? 11 : 0)
      disc(dx, dy, 12, 11, ink)
      disc(dx, dy, 10, 9, '#15515b')
      disc(dx - 2, dy - 3, 8, 6, '#257566')
      for (let j = 0; j < 12; j++) {
        const xx = dx + random(13) - 8,
          yy = dy + random(10) - 9
        r(xx, yy, 3, 2, j % 3 === 0 ? '#9bc869' : '#48a66e')
      }
      jewel(dx - 2, dy, 1, glint)
    }
  }
  both(() => topiary(half - 31, 173))

  // A gilded throne. The stepped arch echoes the city skyline. Studs and
  // diagonal piping give the wine-coloured upholstery its quilted texture.
  shine(0, 69, 78, '#ffb35688')
  for (let x = -52; x <= 52; x++) {
    const y = round(40 + (x / 51) ** 2 * 30)
    r(x, y, 1, 151 - y, ink)
    const xx = Math.abs(x)
    if (xx > 49) continue
    r(x, y + 3, 1, 149 - y, brass)
    r(x, y + 5, 1, 143 - y, gold)
    if (xx > 46) continue
    r(x, y + 6, 1, 143 - y, ivory)
    r(x, y + 9, 1, 141 - y, gold)
    if (xx > 43) continue
    r(x, y + 12, 1, 138 - y, brass)
    r(x, y + 15, 1, 134 - y, ink)
    if (xx > 40) continue
    r(x, y + 17, 1, 132 - y, '#751539')
    r(x, y + 19, 1, 130 - y, '#a51e43')
    r(x, y + 20, 1, 129 - y, '#ee4c50')
    for (let j = y + 22; j < 150; j++) {
      const a = (x + 160 + j) % 16,
        b = (x + 160 - j) % 16
      r(x, j, 1, 1, a === 0 || b === 0 ? '#791437' : a === 1 || b === 1 ? '#d7384a' : '#af1e42')
      if (a === 0 && b === 0) r(x, j, 2, 2, glint)
    }
  }
  both(() => {
    frame(42, 74, 13, 75, ink, brass, gold, glint, brass)
    r(45, 73, 2, 58, ivory)
    bead(48, 68, 8)
    frame(40, 75, 17, 6, ink, glint, gold)
    frame(38, 126, 21, 27, ink, gold, brass)
    frame(35, 122, 25, 8, ink, glint, gold, '#ffd982')
    jewel(48, 137, 6, gold)
    jewel(48, 137, 3, ivory)
    for (let i = 0; i < 5; i++) {
      const x = 16 + i * 7,
        y = round(41 + (x / 51) ** 2 * 30)
      jewel(x, y, 5, ink)
      jewel(x, y, 4, gold)
      jewel(x, y - 1, 2, ivory)
    }
  })
  jewel(0, 44, 16, ink)
  jewel(0, 44, 14, gold)
  jewel(0, 44, 11, ivory)
  jewel(0, 44, 9, brass)
  jewel(0, 44, 7, '#1a555d')
  jewel(0, 43, 5, '#28c3ab')
  jewel(-2, 42, 2, '#cffff0')
  // Slide the desk toward the camera to expose the extended seat and lap.
  const deskShift = companion ? 35 : 0
  if (companion) {
    frame(-63, 151, 120, 33, ink, gold, brass)
    frame(-67, 147, 124, 22, ink, gold, '#711839', '#cb3650')
    r(-63, 150, 115, 3, '#ef5e58')
    r(-64, 161, 118, 4, '#961b42')
    frame(-66, 166, 123, 7, ink, glint, gold, brass)
    for (let i = -60; i < 55; i += 9) jewel(i, 163, 1, glint)
  }
  // A walnut writing desk with brass handles, fluting, a central royal seal
  // and two deep leather inlays, leaving the sitter's hands visible.
  disc(0, 185 + deskShift, 101, 12, '#2c102994')
  // Keep the desktop, lamp and quill on one small foreground layer. When
  // the boss rounds the corner they pass behind all three together.
  const desk = document.createElement('canvas')
  desk.width = 176
  desk.height = 80
  c = desk.getContext('2d')
  c.translate(88, -110)
  frame(-82, 154, 164, 30, ink, brass, '#5c2936')
  frame(-43, 158, 86, 25, brass, gold, ink, '#70333e')
  frame(-40, 161, 80, 20, '#592538', '#71313d')
  both(() => {
    frame(44, 155, 36, 34, ink, gold, '#612939')
    for (let i = 0; i < 2; i++) {
      frame(48, 162 + i * 11, 28, 10, ink, '#ab5a40', '#793640')
      frame(57, 165 + i * 11, 10, 4, brass, glint)
    }
    frame(77, 159, 6, 29, ink, gold, brass)
    frame(76, 185, 8, 5, ink, glint, brass)
    r(17, 172, 17, 1, gold)
    jewel(35, 172, 2, glint)
  })
  frame(-88, 141, 176, 21, ink, brass, glint, '#b45e44')
  r(-85, 156, 170, 2, '#ffce85')
  r(-85, 159, 170, 1, brass)
  frame(-40, 143, 80, 11, '#61303c', glint, '#16444a', '#326964')
  disc(0, 172, 14, 13, ink)
  disc(0, 172, 12, 11, gold)
  disc(0, 172, 10, 9, brass)
  disc(0, 172, 9, 8, '#391f39')
  r(-6, 170, 13, 5, gold)
  for (const dx of [-5, 0, 5]) {
    r(dx - 1, 167, 3, 6, glint)
    r(dx, 167, 1, 1, ivory)
  }
  r(-5, 176, 11, 1, glint)
  jewel(0, 172, 1, '#8f2f43')
  // Banker's lamp and inkpot with a feather quill.
  frame(-78, 145, 18, 5, ink, brass, glint)
  frame(-72, 119, 6, 27, ink, gold, glint)
  frame(-83, 116, 28, 12, ink, glint, '#17756c')
  r(-80, 119, 22, 2, '#53d8a1')
  r(-81, 127, 24, 2, ivory)
  r(-58, 129, 1, 8, brass)
  r(-59, 136, 3, 2, gold)
  shine(-69, 132, 19, '#fff0a366')
  frame(-54, 140, 11, 10, ink, brass, '#44405c')
  r(-52, 139, 7, 2, ink)
  for (let i = 0; i < 16; i++) {
    const x = -49 + Math.floor(i * 0.65)
    const a = Math.min(i, 3, 16 - i)
    r(x - a, 140 - i, 1 + 2 * a, 1, i % 4 === 0 ? glint : ivory)
    r(x, 140 - i, 1, 1, '#d68a46')
  }
  // Papers, sealing wax, books and a brushed metal laptop.
  frame(-11, 145, 24, 8, '#592934', '#ffcb81', '#ffebaf')
  r(-8, 148, 12, 1, brass)
  r(-8, 150, 7, 1, brass)
  jewel(8, 150, 2, '#c53a43')
  for (let i = 0; i < 3; i++) {
    const x = 56 + (i % 2) * 2,
      y = 145 - i * 5
    frame(x, y, 21, 6, ink, ['#c0314c', '#27656b', '#bf7541'][i])
    r(x + 4, y + 1, 1, 4, glint)
    r(x + 15, y + 2, 5, 2, ivory)
  }
  frame(22, 129, 31, 20, ink, '#ca895b', '#735261', '#413449')
  frame(20, 147, 35, 4, ink, '#f1ae62')
  jewel(37, 138, 4, gold)
  jewel(37, 138, 2, '#ffeaa3')
  r(47, 145, 2, 1, '#94ffce')
  return { room: canvas, desk, deskShift, companion }
}

function approachThrone(c, progress, half, bottom, t, { companion, deskShift }) {
  // Round opposite desk legs, then turn towards the chair. Leave room for
  // each sprite even in portrait windows.
  const aisle = Math.min(112, half - 20)
  const approach = clamp(progress / 0.37, 0, 1)
  const turn = clamp((progress - 0.37) / 0.22, 0, 1)
  const cross = clamp((progress - 0.5) / 0.38, 0, 1)
  const x = -aisle + (aisle - 42) * (1 - approach) ** 2
  const turnY = 196 + deskShift
  const y = 153 + (turnY - 153) * (1 - turn) ** 2 + (bottom + 36 - turnY) * (1 - approach)
  const across = cross ** 2 * (3 - 2 * cross)
  const dir = progress < 0.47 ? -1 : 1
  if (companion) {
    drawMia(c, x + (aisle - 26) * across, y, t, true, dir, 3)
    person(c, -x - (aisle - 13) * across, y, king, t, true, false, -dir, 3)
  } else person(c, x + aisle * across, y, king, t, true, false, dir, 3)
}

let chamber, crown, stage
export function drawPalace(
  ctx,
  { width, height, guest, time = 0, arrival = 1, leaving = false, entry = 1, companion = false }
) {
  if (width <= 0 || height <= 0) return { x: 0, y: 0 }
  // Preserve the full throne in portrait windows. Extend the carpet below it.
  const scale = Math.min(height / H, width / 210)
  const half = Math.min(1024, Math.ceil(width / (2 * scale)))
  const rows = Math.min(2048, Math.ceil(height / scale))
  const top = round((rows - H) * 0.35)
  const w = half * 2
  if (
    !chamber ||
    chamber.room.width !== w ||
    chamber.room.height !== rows ||
    chamber.companion !== companion
  ) {
    chamber = furnish(w, rows, top, companion)
    stage ??= document.createElement('canvas')
    stage.width = w
    stage.height = rows
  }
  // Composite the sprites and background on the same integer grid first.
  // Scaling individual fillRects on a Retina display introduces thin seams.
  const c = stage.getContext('2d')
  const t = time / 1000
  c.save()
  c.imageSmoothingEnabled = false
  c.drawImage(chamber.room, 0, 0)
  c.translate(half, top)
  const progress = clamp(entry, 0, 1)
  const seated = progress >= 0.88
  const behind = progress >= 0.47 && !seated
  if (behind) approachThrone(c, progress, half, rows - top, t, chamber)
  if (!companion) c.drawImage(chamber.desk, -88, 110)
  const bob = round((1 + Math.sin(t * 3)) * 0.35)
  crown ??= makeCrown()
  if (seated) {
    // Settle into the original seated pose and lower the full ceremonial
    // crown onto the small gold circlet worn on the floor.
    const settle = 1 - ((1 - progress) / 0.12) ** 2
    const lift = round(5 * (1 - settle))
    const seat = companion ? 13 : 0
    c.save()
    c.beginPath()
    c.rect(seat - 25, 58, 50, companion ? 93 : 84)
    c.clip()
    person(c, seat, 158 - lift, king, t, false, false, companion ? -1 : 1, 3)
    c.restore()
    const size = round(25 * settle)
    if (size) c.drawImage(crown, seat - size, 65 - 3 * bob - 3 * lift, 2 * size + 1, round(30 * settle))
    if (companion) {
      // The king's trousers and knees support the resting pose.
      for (const x of [seat - 16, seat + 2]) {
        c.fillStyle = '#302738'
        c.fillRect(x, 143 - lift, 16, 30)
        c.fillStyle = '#59617b'
        c.fillRect(x + 3, 146 - lift, 10, 30)
        c.fillStyle = '#78839b'
        c.fillRect(x + 3, 146 - lift, 10, 4)
      }
      restingMia(c, t, lift)
    }
  }
  if (companion) c.drawImage(chamber.desk, -88, 110 + chamber.deskShift)
  if (!seated && !behind) approachThrone(c, progress, half, rows - top, t, chamber)
  for (const [i, [x, y]] of [
    [-50, 66],
    [0, 40],
    [42, 123],
    [-76, 117 + chamber.deskShift],
    [companion ? 27 : 14, 85 - 3 * bob],
    [75, 148 + chamber.deskShift],
  ].entries()) {
    if (i === 4 && !seated) continue
    const glow = Math.sin(t * 1.95 + i * 1.63)
    if (glow < 0.61) continue
    const n = round((glow - 0.61) * 9)
    c.fillStyle = '#ffffe4'
    c.fillRect(x - n, y, n * 2 + 1, 1)
    c.fillRect(x, y - n, 1, n * 2 + 1)
  }
  // Guests cross the carpet and turn to face the throne. No nameplates or
  // chat are drawn on the canvas, so the same frame is safe for the shutter.
  const step = clamp(arrival, 0, 1)
  const stop = clamp(half * 0.51, 58, 100)
  const x = round(stop + (half + 27 - stop) * (1 - step)),
    y = round(218 + 42 * (1 - step))
  if (guest) {
    person(c, x, y, guest, t, step < 1, false, leaving ? 1 : -1, 3)
    if (guest.crowned) c.drawImage(crown, x - 25, y - 100, 51, 30)
  }
  c.restore()
  ctx.save()
  ctx.imageSmoothingEnabled = false
  const left = (width - w * scale) / 2
  if (height > rows * scale || left > 0) {
    ctx.fillStyle = ink
    ctx.fillRect(0, 0, width, height)
  }
  ctx.drawImage(stage, left, 0, w * scale, rows * scale)
  ctx.restore()
  const hair = guest?.crowned ? 100 : [2, 6].includes(guest?.look) ? 87 : 76
  return { x: width / 2 + x * scale, y: (top + y - hair) * scale }
}
