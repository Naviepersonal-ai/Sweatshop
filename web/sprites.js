import { active } from './format.js'

// Each cell in the drawing below is a pixel on the character's own grid.
export function person(
  c,
  x,
  y,
  agent,
  t = 0,
  walk = false,
  chair = false,
  dir = 1,
  scale = 2,
  motion = null
) {
  const style = agent.look ?? 0,
    shirt = agent.color || '#59d4bd',
    manager = agent.manager
  const skin = ['#edb583', '#ffd1a2', '#b97655', '#eeaa77', '#9c6148', '#ffd1b8', '#db9464', '#e6b08a'][
    style
  ]
  const hair = ['#443040', '#f5ae62', '#332a37', '#89523d', '#392d46', '#a54f42', '#414366', '#73513b'][
    style
  ]
  const outline = '#302738'
  const phase = t * (walk ? 12 : 3) + style * 1.94
  const asleep = chair && agent.slacking && !motion?.dy
  const working = !asleep && !agent.cuffed && active(agent.state)
  const up = walk
    ? Math.round(Math.abs(Math.sin(phase)) * 1.6)
    : Math.round((1 + Math.sin(phase)) * 0.35)
  const swing = walk ? Math.round(Math.sin(phase) * 2) : 0
  const startled = motion?.dy < 0
  c.save()
  c.translate(Math.round(x), Math.round(y))
  // A standing character recoils with both feet. A seated character leaves
  // the chair stationary and moves only the upper body.
  if (startled && !chair) c.translate(motion.dx, motion.dy)
  c.scale(dir * scale, scale)
  function r(x, y, w, h, col) {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  if (!chair) {
    r(-7, -1, 14, 2, '#34274433')
    r(-5, -2, 10, 3, '#34274433')
    for (const d of [-1, 1]) {
      const dx = d > 0 ? 1 : -5
      r(dx, -7 - up, 4, 6 + up + d * swing, outline)
      r(dx + 1, -6 - up, 2, 3 + up + d * swing, '#59617b')
      r(dx, -2 + d * swing, 5, 2, outline)
      r(dx, -2 + d * swing, 4, 1, '#e7e1da')
    }
  }
  c.translate(0, -up)
  if (chair) {
    r(-8, -16, 16, 14, outline)
    r(-9, -14, 18, 10, outline)
    r(-7, -15, 14, 13, '#45516b')
    r(-6, -14, 12, 1, '#75809a')
    r(-7, -4, 14, 4, outline)
    r(-5, -3, 10, 1, '#525666')
  }
  if (startled && chair) c.translate(motion.dx / (dir * scale), motion.dy / scale)
  if (asleep) c.translate(0, 1 + Math.round(Math.sin(t * 2)))
  const offset = chair ? 2 : 0
  c.translate(0, offset)
  r(-5, -13, 10, 8, outline)
  r(-6, -12, 12, 5, outline)
  r(-4, -12, 8, 6, shirt)
  r(-4, -8, 8, 2, '#1c193836')
  r(-3, -12, 6, 1, '#ffffff60')
  r(-2, -13, 4, 2, skin)
  r(-1, -11, 2, 1, '#37233788')
  if (manager) {
    r(-2, -12, 4, 5, '#fff0d8')
    r(-1, -11, 2, 4, '#e27850')
    r(-5, -9, 2, 1, '#ffdc66')
  } else if (style % 2) {
    r(-2, -11, 1, 2, '#fff7cc')
    r(2, -11, 1, 2, '#fff7cc')
  } else {
    r(1, -10, 2, 2, '#ffefe8')
  }
  for (const d of [-1, 1]) {
    if (motion?.item && d === 1) continue
    const xx = d < 0 ? -7 : 4,
      dy = chair && working ? Math.round(Math.sin(phase * 4 + d) * 0.95) : swing * d
    const raised =
      startled || (chair && ['approval', 'waiting', 'unknown'].includes(agent.state) && d === 1)
    r(xx, -12 + dy, 4, 6, outline)
    r(xx + 1, -11 + dy, 2, 4, shirt)
    const hy = agent.cuffed ? -7 : raised ? -15 : chair ? -7 + dy : -8 + dy
    r(xx + (chair ? -d : 0), hy, 4, 4, outline)
    r(xx + 1 + (chair ? -d : 0), hy + 1, 2, 2, skin)
  }
  if (agent.cuffed) {
    // Bright metal wrist bands and two short links on the sprite. This is
    // entirely visual and can be removed without changing the worker state.
    for (const x of [chair ? -7 : -8, chair ? 2 : 3]) {
      r(x, -8, 6, 4, outline)
      r(x + 1, -7, 4, 2, '#a2b7cf')
      r(x + 1, -7, 3, 1, '#eaf7ff')
      r(x + 3, -6, 1, 1, '#66748b')
    }
    for (const x of [-4, -1, 2]) {
      const y = x === -1 ? -4 : -5
      r(x, y, 4, 3, outline)
      r(x + 1, y + 1, 2, 1, '#cfe7ff')
    }
  }
  c.translate(0, chair && working ? Math.round(0.5 * Math.sin(phase * 2)) : 0)
  // Hair silhouettes, skin, ears, bangs and accessories.
  if (style === 1 || style === 5) {
    r(-7, -21, 14, 11, outline)
    r(-6, -19, 12, 8, hair)
  }
  if (style === 2 || style === 6) {
    r(-5, -28, 7, 5, outline)
    r(-4, -27, 5, 4, hair)
  }
  r(-5, -24, 10, 12, outline)
  r(-7, -22, 14, 8, outline)
  r(-6, -23, 12, 8, hair)
  r(-4, -24, 8, 2, hair)
  r(-4, -20, 9, 7, skin)
  r(5, -19, 1, 4, skin)
  r(-6, -18, 2, 3, skin)
  r(-4, -14, 9, 1, '#80332136')
  r(-6, -22, 12, 2, hair)
  r(-5, -20, 2, 3, hair)
  if (style % 3 === 0) {
    r(-3, -21, 6, 2, hair)
    r(-2, -20, 2, 2, hair)
    r(-4, -23, 2, 1, '#ffffff44')
  } else if (style % 3 === 1) {
    r(1, -20, 5, 1, hair)
    r(3, -19, 3, 1, hair)
    r(-2, -22, 6, 1, '#ffffff45')
  } else {
    for (let i = -5; i <= 4; i += 3) {
      r(i, -25, 2, 2, outline)
      r(i, -24, 2, 3, hair)
      r(i, -20, 2, 1, hair)
    }
  }
  if (style === 4 || style === 7) {
    r(-6, -24, 11, 4, outline)
    r(-5, -24, 9, 3, shirt)
    r(-6, -21, 14, 2, outline)
    r(-5, -21, 12, 1, shirt)
  }
  const blink = asleep || (t + style * 0.72) % 4.1 < 0.13
  for (const a of [-2, 3]) {
    r(a, -18, 1, blink ? 1 : 2, outline)
    if (style === 0 || style === 5 || manager) {
      r(a - 1, -19, 4, 1, outline)
      r(a - 1, -16, 4, 1, outline)
      r(a - 1, -18, 1, 2, outline)
      r(a + 2, -18, 1, 2, outline)
      r(1, -18, 1, 1, outline)
    } else r(a - 1, -16, 2, 1, '#eb816666')
  }
  r(0, -15, 2, 1, '#813d41')
  if (startled) r(-1, -15, 3, 2, outline)
  else if (agent.state === 'failed') r(-1, -14, 4, 1, '#813d41')
  if (style === 3 || style === 6) {
    r(-7, -22, 1, 5, outline)
    r(-8, -19, 3, 4, outline)
    r(-7, -18, 2, 2, shirt)
    r(-5, -24, 9, 1, '#cedae2')
  }
  if (manager) {
    r(-7, -24, 14, 3, outline)
    r(-6, -25, 2, 3, outline)
    r(-1, -26, 2, 3, outline)
    r(4, -25, 2, 3, outline)
    r(-6, -23, 12, 1, '#ffbd4e')
    r(-5, -24, 2, 2, '#ffd575')
    r(-1, -25, 2, 2, '#ffe69f')
    r(4, -24, 1, 2, '#ffdc71')
  }
  c.restore()
}

// Bake one pixel crown for the floor. All leaders, including ties, reuse it.
export function makeCrown() {
  const pattern = [
    '       xxx       ',
    'xxx   xhlgx   xxx',
    'xhlx  xhlgx  xlhx',
    'xhlgxxhlllgxxhlgx',
    ' xhllhllllllhllx ',
    ' xhlgllgrgllglgx ',
    ' xgggggrrrgggggx ',
    ' xhllllgrgllllgx ',
    ' xgggggggggggggx ',
    ' xxxxxxxxxxxxxxx ',
  ]
  const colors = {
    x: '#3a2331',
    g: '#ea9028',
    l: '#ffce39',
    h: '#fff7b6',
    r: '#db3653',
  }
  const tile = document.createElement('canvas')
  tile.width = pattern[0].length
  tile.height = pattern.length
  const c = tile.getContext('2d')
  pattern.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (colors[row[x]]) {
        c.fillStyle = colors[row[x]]
        c.fillRect(x, y, 1, 1)
      }
    }
  })
  return tile
}

const portraits = new Map()
let crown
export function portraitKey(agent, render3D) {
  return [render3D ? '3d' : '2d', agent.look, agent.color, !!agent.crowned].join(':')
}

function pixelPortrait(agent) {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 96
  const c = cv.getContext('2d')
  c.fillStyle = agent.color + '40'
  c.fillRect(0, 0, 96, 96)
  c.imageSmoothingEnabled = false
  const still = { ...agent, state: 'completed' }
  if (agent.crowned) {
    person(c, 48, 117, still, 1.4, false, false, 1, 3)
    crown ??= makeCrown()
    c.drawImage(crown, 14, 2, 68, 40)
  } else {
    person(c, 48, 119, still, 1.4, false, false, 1, 4)
  }
  return cv.toDataURL()
}

export function avatar(agent, render3D) {
  const key = portraitKey(agent, render3D)
  let url = portraits.get(key)
  if (!url) {
    url = render3D ? render3D(agent) : pixelPortrait(agent)
    if (!url) return avatar(agent)
    if (portraits.size >= 256) portraits.delete(portraits.keys().next().value)
    portraits.set(key, url)
  }
  return '<img class="avatar' + (render3D ? ' portrait-3d' : '') + '" alt="" src="' + url + '">'
}
