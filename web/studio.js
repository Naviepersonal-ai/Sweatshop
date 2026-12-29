// Original pixel-art set. Static layers are baked once per office.
export const W = 1040,
  H = 714
export const desks = Array.from({ length: 20 }, (_, i) => ({
  x: 216 + (i % 5) * 152,
  y: 198 + Math.floor(i / 5) * 132,
  i,
}))
// These are furniture, independent of the twenty numbered agent seats.
export const staffDesks = [
  { x: 70, y: 637, owner: 'ellis', label: 'ELLIS’S DESK' },
  { x: 970, y: 637, owner: 'boss', label: 'YOUR DESK' },
]
export const areas = [
  { x: 65, y: 198, id: 'meeting', label: 'Meeting' },
  { x: 975, y: 198, id: 'manager', label: 'Manager' },
  { x: 65, y: 509, id: 'break', label: 'Lounge' },
  { x: 975, y: 509, id: 'server', label: 'Servers' },
]
const ink = '#382c3c',
  dark = '#302938',
  cream = '#ffe4b2'
export function rect(c, x, y, w, h, fill) {
  c.fillStyle = fill
  c.fillRect(Math.round(x), Math.round(y), w, h)
}
export function rounded(c, x, y, w, h, r, color) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fillStyle = color
  c.fill()
}
export function mono(c, text, x, y, color, size = 12) {
  c.fillStyle = color
  c.textAlign = 'center'
  c.font = '500 ' + size + 'px "HQ Mono",monospace'
  c.fillText(text, x, y)
}
function layer(c, x, y, fn) {
  c.save()
  c.translate(x, y)
  fn((...args) => rect(c, ...args))
  c.restore()
}
function plant(c, x, y, size = 1) {
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  const r = (...args) => rect(c, ...args)
  r(-13, 1, 29, 5, '#562f3940')
  r(-9, -12, 18, 15, ink)
  r(-7, -11, 14, 12, '#b96347')
  r(-6, -7, 7, 7, '#ee9c64')
  r(-11, -15, 22, 7, ink)
  r(-10, -14, 20, 4, '#ffd09a')
  for (const [dx, dy, col] of [
    [-5, -22, '#325346'],
    [5, -24, '#346651'],
    [-14, -16, '#246252'],
    [11, -12, '#396c52'],
    [-12, -26, '#3a8058'],
    [10, -26, '#599d55'],
    [2, -34, '#76aa57'],
    [-4, -19, '#589956'],
    [3, -14, '#82b75f'],
  ]) {
    r(dx - 6, dy - 7, 12, 10, ink)
    r(dx - 4, dy - 10, 8, 15, ink)
    r(dx - 5, dy - 6, 10, 8, col)
    r(dx - 3, dy - 8, 6, 12, col)
    r(dx - 2, dy - 7, 4, 4, '#d8ef872e')
    r(dx, dy - 2, 2, 7, '#21383955')
  }
  c.restore()
}
function mug(c, x, y, color) {
  layer(c, x, y, (r) => {
    r(-5, 0, 12, 3, '#70525855')
    r(3, -8, 4, 6, ink)
    r(-5, -10, 10, 11, ink)
    r(-4, -9, 8, 9, color)
    r(-3, -8, 6, 2, '#664032')
    r(-3, -5, 2, 4, '#ffffff70')
  })
}
function wood(c, x, y, w, h) {
  layer(c, x, y, (r) => {
    r(2, 7, w + 4, h + 6, '#59384345')
    r(0, 0, w, h + 7, ink)
    r(2, 3, w - 4, h + 2, '#a75b43')
    r(2, 3, w - 4, h - 1, '#6f443d')
    r(2, 2, w - 4, h - 2, '#f7cd90')
    r(3, 4, w - 6, h - 6, '#e6a767')
    r(5, 6, w - 10, 1, '#f4c88f')
    r(6, h - 6, 12, 1, '#dc9659')
    r(9, h - 4, 40, 1, '#f6bc76')
  })
}
function rug(c, x, y, w, h, col) {
  layer(c, x, y, (r) => {
    r(0, 0, w, h, '#76483e')
    r(2, 2, w - 4, h - 4, col)
    r(6, 7, w - 12, 2, '#eddbb672')
    r(6, h - 9, w - 12, 2, '#eddbb672')
    for (let i = 8; i < w - 8; i += 7) {
      r(i, -2, 3, 3, '#eed1a3')
      r(i, h - 1, 3, 3, '#eed1a3')
    }
  })
}
function windowWall(c, rng) {
  const r = (...a) => rect(c, ...a)
  const sky = c.createLinearGradient(0, 0, 0, 119)
  sky.addColorStop(0, '#6a6599')
  sky.addColorStop(0.53, '#db8f92')
  sky.addColorStop(1, '#ffcb8d')
  r(0, 0, W, 122, sky)
  for (let i = 0; i < 55; i++) {
    const x = rng() * W,
      y = rng() * 40
    r(x, y, 3, 1, '#fff2c980')
    r(x + 1, y - 1, 1, 3, '#fff2c980')
  }
  c.fillStyle = '#ffdaa1'
  c.beginPath()
  c.arc(730, 63, 34, 0, Math.PI * 2)
  c.fill()
  for (let i = 0; i < 25; i++) {
    const x = rng() * W,
      y = rng() * 58 + 11,
      w = 12 + rng() * 65
    r(x, y, w, 3, '#ffb79e77')
    r(x + 12, y - 4, w * 0.46, 4, '#ffb79e66')
  }
  for (let i = 0; i < 3; i++)
    for (let x = 0; x < W;) {
      const h = Math.round(rng() * 42 + 30 - i * 10),
        y = 110 - h,
        w = Math.floor(18 + rng() * 45)
      const shade = ['#93728a', '#675f83', '#444963'][i]
      r(x, y, w, h, shade)
      r(x + w - 6, y, 6, h, '#33294736')
      if (rng() > 0.4) {
        r(x + 8, y - 6, w / 2, 6, shade)
        r(x + 12, y - 14, 2, 12, shade)
        r(x + 12, y - 15, 2, 2, '#ffc178')
      }
      for (let yy = y + 5; yy < 100; yy += 7)
        for (let xx = x + 3; xx < x + w - 8; xx += 7)
          if (rng() > 0.5) r(xx, yy, 4, 3, rng() > 0.6 ? '#ffd896c7' : '#c9bfe582')
      x += w
    }
  for (let x = 0; x < W; x += 104) {
    r(x, 0, 8, 111, '#302c44')
    r(x + 8, 0, 2, 112, '#58516d')
    c.fillStyle = '#ffd5c82a'
    c.beginPath()
    c.moveTo(x + 18, 0)
    c.lineTo(x + 46, 0)
    c.lineTo(x + 89, 106)
    c.lineTo(x + 60, 106)
    c.fill()
    r(x + 9, 4, 3, 102, '#fffed83a')
  }
  r(0, 0, W, 7, '#322939')
  r(0, 104, W, 17, ink)
  r(0, 105, W, 4, '#e3a478')
  r(0, 110, W, 6, '#94534a')
  for (const x of [160, 370, 680, 890]) {
    r(x - 2, 0, 4, 35, ink)
    r(x - 6, 29, 12, 7, ink)
    r(x - 13, 35, 26, 8, ink)
    r(x - 16, 41, 32, 4, ink)
    r(x - 13, 44, 26, 3, '#ffd381')
    const glow = c.createRadialGradient(x, 49, 2, x, 52, 38)
    glow.addColorStop(0, '#ffd18b9e')
    glow.addColorStop(1, '#ffce8200')
    r(x - 38, 12, 76, 79, glow)
  }
  layer(c, 520, 53, (r) => {
    r(-72, -29, 144, 55, ink)
    r(-69, -26, 138, 49, '#604453')
    r(-66, -23, 132, 43, '#302f49')
    r(-63, -20, 126, 1, '#b88677')
    r(-63, 16, 126, 1, '#795f62')
    c.shadowBlur = 8
    c.shadowColor = '#7df8d5'
    c.fillStyle = '#98f4dd'
    c.font = 'bold 21px "HQ Mono",monospace'
    c.textAlign = 'center'
    c.fillText('SWEATSHOP', 0, 6, 122)
  })
}
function decorate(c) {
  // Meeting space, whiteboard and chairs.
  rug(c, 18, 158, 96, 105, '#63898a')
  layer(c, 65, 157, (r) => {
    r(-44, -37, 88, 40, ink)
    r(-41, -34, 82, 34, '#eee8d9')
    for (let i = 0; i < 6; i++) {
      r(-35 + i * 12, -25 + (i % 2) * 10, 9, 10, ['#ee9176', '#f6ca59', '#77b6b2'][i % 3])
      r(-34 + i * 12, -23 + (i % 2) * 10, 5, 1, '#734a5644')
    }
    r(-30, -2, 60, 3, '#945d43')
  })
  for (let x of [35, 67])
    for (let y of [172, 222]) {
      rect(c, x, y, 27, 19, ink)
      rect(c, x + 2, y + 2, 23, 14, '#495471')
      rect(c, x + 2, y + 2, 23, 4, '#75839b')
    }
  wood(c, 24, 182, 82, 38)
  mug(c, 38, 204, '#f68269')
  rect(c, 52, 189, 23, 18, '#fff2d5')
  rect(c, 57, 193, 14, 2, '#6492af')
  rect(c, 56, 198, 11, 2, '#d0947e')
  plant(c, 28, 286, 0.82)
  // Manager and bookshelf.
  rug(c, 927, 160, 96, 104, '#b86253')
  layer(c, 975, 142, (r) => {
    r(-44, -24, 88, 49, ink)
    r(-42, -22, 84, 44, '#704545')
    for (let i = 0; i < 2; i++) {
      r(-42, i * 22 - 3, 84, 4, '#cb8654')
      for (let j = 0; j < 11; j++)
        r(
          -39 + j * 7,
          i * 22 - 18 + (j % 4),
          5,
          15 - (j % 4),
          ['#74a895', '#bd735d', '#dbac67', '#6c7ca4'][(i + j) % 4]
        )
    }
    r(-15, 28, 32, 35, ink)
    r(-13, 30, 28, 28, '#664058')
  })
  wood(c, 931, 195, 86, 34)
  plant(c, 944, 209, 0.45)
  rect(c, 961, 181, 32, 26, ink)
  rect(c, 964, 184, 26, 20, '#485475')
  rect(c, 959, 207, 36, 4, '#9294a3')
  mug(c, 1006, 214, '#97d7dd')
  plant(c, 1008, 283, 0.82)
  // Tea station, table and sofa.
  rug(c, 17, 443, 99, 134, '#567582')
  wood(c, 19, 417, 92, 24)
  layer(c, 30, 423, (r) => {
    r(0, -29, 23, 30, ink)
    r(2, -27, 19, 12, '#778393')
    r(6, -23, 11, 5, '#46566f')
    r(5, -11, 12, 8, '#b7684e')
    r(39, -25, 32, 28, ink)
    r(41, -23, 28, 22, '#d2c0a5')
    r(43, -21, 18, 16, '#494457')
    r(64, -21, 3, 3, '#f47e68')
    r(-2, 96, 73, 43, ink)
    r(-1, 99, 70, 35, '#738e78')
    for (let i = 0; i < 2; i++) {
      r(3 + i * 32, 102, 30, 21, '#9dbc88')
      r(3 + i * 32, 124, 30, 9, '#7fa572')
    }
    r(-6, 117, 9, 19, '#5b836b')
    r(64, 117, 9, 19, '#5b836b')
    r(43, 106, 14, 14, '#f0c781')
  })
  wood(c, 34, 472, 61, 24)
  mug(c, 57, 486, cream)
  plant(c, 88, 485, 0.42)
  // Racks and a small cable tray.
  layer(c, 930, 422, (r) => {
    r(-3, 6, 96, 145, '#61393a55')
    for (const dx of [0, 46]) {
      r(dx, 0, 43, 137, ink)
      r(dx + 2, 3, 39, 130, '#555774')
      r(dx + 5, 6, 33, 123, '#22283e')
      for (let i = 0; i < 10; i++) {
        const y = 8 + i * 12
        r(dx + 7, y, 29, 9, '#454764')
        r(dx + 9, y + 1, 13, 6, dark)
        r(dx + 9, y + 3, 13, 1, '#616179')
        r(dx + 25, y + 2, 3, 3, i % 4 ? '#64dfb8' : '#e4ac61')
        r(dx + 30, y + 2, 3, 3, '#7a9bb3')
      }
    }
  })
  plant(c, 26, 376, 1.14)
  for (const x of [135, 295, 445, 596, 745, 905]) plant(c, x, 132, 0.9)
  for (const x of [138, 902]) {
    for (const y of [290, 520]) {
      rect(c, x - 6, y - 35, 12, 72, ink)
      rect(c, x - 4, y - 33, 8, 68, '#905746')
      for (let i = -1; i <= 1; i++) plant(c, x, y + 9 + i * 22, 0.54)
    }
  }
}
// Two walnut workstations with their owners' colors, personal effects and
// inset brass plates. Leave the south aisle open in front of each chair.
function privateStation(c, d) {
  const boss = d.owner === 'boss'
  const trim = boss ? '#ffce69' : '#d8baff'
  const velvet = boss ? '#7a3148' : '#503468'
  const lining = boss ? '#336f72' : '#625489'
  layer(c, d.x, d.y, (r) => {
    rug(c, -57, -29, 114, 81, velvet)
    r(-53, -25, 106, 66, '#321f3b55')
    for (const x of [-48, 27]) {
      r(x, -2, 21, 33, ink)
      r(x + 2, 5, 17, 24, '#723c3b')
      for (const y of [11, 20]) {
        r(x + 3, y, 15, 8, '#a45643')
        r(x + 7, y + 2, 7, 2, trim)
      }
    }
    r(-53, -23, 106, 35, ink)
    r(-51, -21, 102, 31, '#8b4742')
    r(-51, -21, 102, 27, '#bc7050')
    r(-51, 6, 102, 2, trim)
    r(-32, -19, 64, 23, ink)
    r(-30, -17, 60, 19, lining)
    r(-9, -14, 18, 3, ink)
    r(-4, -22, 8, 10, ink)
    r(-24, -45, 48, 30, ink)
    r(-22, -43, 44, 26, trim)
    r(-21, -42, 42, 24, '#27293e')
    r(-17, -7, 34, 9, ink)
    for (let i = 0; i < 8; i++) {
      r(-15 + i * 4, -6, 3, 2, '#e4c7b9')
      r(-15 + i * 4, -3, 3, 2, '#b9a9bd')
    }
    if (boss) {
      // Gold crown wallpaper, green glass lamp and gilt-edged diary.
      r(-10, -31, 20, 7, trim)
      r(-10, -23, 20, 2, '#ffa454')
      for (const x of [-10, -2, 6]) r(x, x === -2 ? -38 : -35, 4, 6 + (x === -2 ? 3 : 0), trim)
      r(-2, -30, 4, 4, '#e7585b')
      r(-46, -10, 14, 4, ink)
      r(-41, -29, 4, 21, trim)
      r(-49, -31, 20, 11, ink)
      r(-47, -29, 16, 7, '#318279')
      r(-47, -22, 16, 2, '#fff2b3')
      r(33, -16, 13, 18, ink)
      r(34, -15, 11, 16, velvet)
      r(36, -15, 1, 16, trim)
      r(39, -11, 4, 3, trim)
    } else {
      // Desk organizer, task list wallpaper and a small fern.
      for (let i = 0; i < 3; i++) {
        r(-16, -38 + i * 6, 4, 4, i === 2 ? trim : '#75dbbd')
        r(-8, -37 + i * 6, 21 - i * 4, 2, '#baaafa')
        r(31 + i, -16 - i * 3, 14, 16, ink)
        r(32 + i, -15 - i * 3, 12, 14, ['#ee876c', trim, '#fbdda3'][i])
      }
      r(37, -19, 6, 2, '#90535b')
      plant(c, -39, -5, 0.53)
    }
    rounded(c, -56, 39, 112, 22, 5, ink)
    rounded(c, -54, 41, 108, 18, 4, trim)
    rounded(c, -53, 42, 106, 16, 3, velvet)
    mono(c, d.label, 0, 55, cream, 13)
  })
}

export function staffChair(c, d) {
  const boss = d.owner === 'boss'
  layer(c, d.x, d.y, (r) => {
    r(-15, 33, 30, 3, ink)
    r(-5, 23, 10, 12, ink)
    rounded(c, -19, 10, 38, 22, 4, ink)
    rounded(c, -17, 12, 34, 17, 3, boss ? '#ffd481' : '#d0adfc')
    r(-15, 14, 30, 13, boss ? '#842b49' : '#63428f')
    for (const x of [-8, 0, 8]) r(x - 1, 19, 2, 3, cream)
  })
}
// The east passage occupies the existing service aisle between desks 10 and
// 15. The pair of gilded doors slide apart when the player nears the runner.
export const officeDoor = Object.freeze({ x: 975, y: 370 })
function passage(c) {
  layer(c, officeDoor.x, officeDoor.y, (r) => {
    const gold = '#e4a744',
      light = '#ffe59a',
      shade = '#935135'
    // A marble landing and a velvet runner connect the entrance to the aisle.
    r(-59, -21, 115, 73, '#35213557')
    r(-57, -19, 112, 69, ink)
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 6; i++) {
        const x = -55 + 18 * i,
          y = -17 + 16 * j
        r(x, y, 18, 16, (i + j) % 2 ? '#6e5966' : '#ead0ac')
        r(x, y, 18, 1, '#ffffff44')
      }
    r(-91, 7, 121, 34, '#573044')
    r(-90, 9, 118, 30, '#8d2645')
    r(-89, 11, 115, 26, '#bd3f4e')
    r(-28, -11, 56, 50, '#8d2645')
    r(-26, -11, 52, 48, '#bd3f4e')
    for (const y of [12, 35]) {
      r(-90, y, y === 12 ? 69 : 114, 2, gold)
      for (let j = 0; j < 4; j++) r(-94, y + (j - 2) * 4, 4, 2, light)
    }
    r(-22, -7, 2, 19, gold)
    r(22, -7, 2, 42, gold)
    for (let x = -80; x < 6; x += 16) {
      r(x, 21, 6, 6, '#9c2743')
      r(x + 2, 19, 2, 10, '#9c2743')
      r(x - 2, 23, 10, 2, '#9c2743')
      r(x + 2, 23, 2, 2, '#f99b65')
    }
    // Faceted arch, columns, sconces and topaz finials.
    r(-51, -66, 102, 72, ink)
    r(-46, -72, 92, 74, ink)
    r(-39, -77, 78, 74, ink)
    r(-46, -64, 92, 65, shade)
    r(-40, -69, 80, 66, gold)
    r(-36, -67, 72, 65, light)
    r(-35, -64, 70, 65, ink)
    for (const s of [-1, 1]) {
      const x = s * 41
      r(x - 9, -63, 18, 67, ink)
      r(x - 6, -58, 12, 57, shade)
      r(x - 5, -58, 9, 56, gold)
      r(x - 4, -58, 3, 55, light)
      for (const y of [-63, -58, -10, -4]) {
        r(x - 8, y, 16, 4, shade)
        r(x - 8, y, 16, 2, light)
      }
      r(x - 6, -45, 12, 20, ink)
      r(x - 4, -43, 8, 15, '#ec8850')
      r(x - 3, -42, 6, 12, light)
      r(x - 1, -41, 3, 9, '#fffdd9')
      const glow = c.createRadialGradient(x, -36, 0, x, -36, 18)
      glow.addColorStop(0, '#ffdb76ae')
      glow.addColorStop(1, '#ffdb7600')
      r(x - 18, -54, 36, 36, glow)
    }
    r(-33, -82, 66, 20, ink)
    r(-31, -80, 62, 16, gold)
    r(-29, -78, 58, 12, '#452c47')
    mono(c, 'MY OFFICE', 0, -68, light, 10)
    r(-13, -87, 26, 6, ink)
    for (const x of [-11, -1, 9]) {
      r(x - 2, -90, 6, 8, ink)
      r(x, -88, 2, 5, light)
    }
    r(-10, -85, 21, 3, gold)
    r(-1, -85, 2, 2, '#ff5667')
    r(-33, -3, 66, 5, shade)
    r(-33, -3, 66, 2, light)
  })
}

export function doorway(c, aperture, hover) {
  layer(c, officeDoor.x, officeDoor.y, (r) => {
    r(-32, -61, 64, 58, '#322238')
    // Warm light from the throne room and the carpet continuing inside.
    if (aperture > 0) {
      r(-28, -59, 56, 55, '#5d3440')
      r(-21, -55, 42, 28, '#f59e6d')
      r(-20, -54, 40, 22, '#ffdc99')
      for (const x of [-14, 12]) r(x, -54, 2, 27, '#884748')
      r(-18, -25, 36, 20, '#ba4050')
      for (let i = 0; i < 4; i++) {
        r(-14 - i * 3, -24 + i * 5, 28 + i * 6, 2, '#dd7a59')
      }
    }
    const width = 32 - Math.round(aperture * 28)
    for (const s of [-1, 1]) {
      const x = s === 1 ? 32 - width : -32
      r(x, -61, width, 58, ink)
      r(x + 1, -60, width - 2, 55, hover ? '#ba4961' : '#963c54')
      if (width < 10) continue
      for (const [y, h] of [
        [-56, 27],
        [-26, 17],
      ]) {
        r(x + 3, y, width - 6, h, '#e09a48')
        r(x + 4, y + 1, width - 8, h - 2, '#6e3046')
      }
      const knob = s === 1 ? x + 2 : x + width - 6
      r(knob, -36, 4, 12, '#f7b14d')
      r(knob, -35, 3, 3, '#ffedab')
    }
    if (hover) {
      c.strokeStyle = '#ffe9ae'
      c.lineWidth = 2
      c.strokeRect(-51, -80, 102, 86)
    }
  })
}

export function bake() {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')
  let seed = 584
  const rng = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
  rect(c, 0, 0, W, H, ink)
  for (let row = 0; row < 32; row++) {
    const y = row * 19 + 116
    for (let x = 6 - (row % 3) * 33; x < W - 5; x += 100) {
      const col = ['#cf905e', '#ce8c5c', '#d69463', '#d99863', '#d79967'][Math.floor(rng() * 5)]
      rect(c, x, y, 100, 19, '#ac674d')
      rect(c, x, y, 99, 18, col)
      rect(c, x, y, 99, 1, '#f4b58094')
      for (let j = 0; j < 6; j++)
        rect(
          c,
          x + rng() * 65,
          y + 3 + rng() * 12,
          5 + Math.floor(rng() * 29),
          1,
          rng() > 0.5 ? '#9c5f461e' : '#ffdaad36'
        )
    }
  }
  const sun = c.createLinearGradient(0, 120, 0, 500)
  sun.addColorStop(0, '#ffe5a849')
  sun.addColorStop(1, '#ffd68100')
  for (let i = 0; i < 10; i++) {
    c.fillStyle = sun
    c.beginPath()
    c.moveTo(i * 104 + 10, 117)
    c.lineTo(i * 104 + 102, 117)
    c.lineTo(i * 104 + 217, 500)
    c.lineTo(i * 104 + 120, 500)
    c.fill()
  }
  windowWall(c, rng)
  for (const x of [0, W - 9]) {
    rect(c, x, 0, 9, H, ink)
    rect(c, x + 3, 118, 3, H - 125, '#f6af6a')
  }
  rect(c, 0, H - 13, W, 13, ink)
  rect(c, 6, H - 12, W - 12, 4, '#91504a')
  rect(c, 451, H - 16, 138, 10, '#ffbb75')
  rect(c, 451, H - 9, 138, 6, '#ac654b')
  decorate(c)
  passage(c)
  for (const d of staffDesks) privateStation(c, d)
  for (const a of areas) {
    const y = a.y + (a.y < 300 ? 65 : 71)
    rounded(c, a.x - 41, y - 17, 82, 24, 5, ink)
    mono(c, a.label.toUpperCase(), a.x, y, cream, 13)
  }
  return canvas
}
export function station(c, d) {
  layer(c, d.x, d.y, (r) => {
    r(-50, -12, 103, 65, '#57303833')
    r(-14, 6, 28, 42, '#52333b33')
    for (const x of [-45, 36]) {
      r(x, 0, 10, 31, ink)
      r(x + 2, 12, 6, 16, '#98654d')
    }
    wood(c, -50, -25, 100, 40)
    r(-10, -9, 22, 3, '#99624d')
    r(-8, -11, 16, 4, ink)
    r(-4, -20, 8, 12, ink)
    r(-25, -45, 50, 33, ink)
    r(-23, -43, 46, 29, '#555873')
    r(-22, -42, 44, 26, '#232539')
    r(-3, -15, 6, 1, '#b4ad9d')
    r(-18, -3, 36, 13, ink)
    r(-17, -2, 34, 9, '#676170')
    for (let i = 0; i < 7; i++) {
      r(-15 + i * 4, 0, 3, 2, '#d8c5af')
      r(-15 + i * 4, 3, 3, 2, '#bcb6b9')
    }
    r(23, -6, 14, 16, '#695261')
    r(26, -4, 8, 11, ink)
    r(27, -3, 6, 7, '#a5a0b4')
    if (d.i % 3 === 0) plant(c, -37, -5, 0.45)
    else mug(c, -37, -5, [cream, '#95d0cd', '#eb8c61'][d.i % 3])
    if (d.i % 4 !== 1) {
      r(28, -21, 15, 10, '#efca87')
      r(30, -21, 13, 9, ['#f8c25a', '#f8e197', '#94c5bc', '#f1a084'][d.i % 4])
      r(32, -19, 8, 1, '#6a3d4855')
      r(32, -16, 6, 1, '#6a3d4855')
    }
  })
}
