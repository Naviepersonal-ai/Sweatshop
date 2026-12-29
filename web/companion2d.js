// Mia has her own sprite and palette. She has no seat, worker state or actions.
const ink = '#171426',
  black = '#29253d',
  shine = '#48405d',
  mauve = '#98517f',
  streak = '#e492c4',
  lavender = '#ba96ef',
  lilac = '#e3cbff',
  violet = '#805da6',
  honey = '#ecab80',
  warm = '#c8745e',
  peach = '#ffd4a1',
  blush = '#ee806f',
  pink = '#ff709a',
  gold = '#ffbf4b',
  light = '#fff2b6',
  white = '#fff2e5'

const palette = {
  x: ink,
  b: black,
  h: shine,
  m: mauve,
  r: streak,
  s: honey,
  d: warm,
  p: peach,
  c: blush,
  g: gold,
  y: light,
  w: white,
  v: violet,
  l: lavender,
  a: lilac,
  f: pink,
  u: '#a04456',
}
function stamp(c, x, y, rows) {
  for (const [j, row] of rows.entries()) {
    for (let i = 0; i < row.length;) {
      const ch = row[i]
      let stop = i + 1
      while (row[stop] === ch) stop++
      if (palette[ch]) {
        c.fillStyle = palette[ch]
        c.fillRect(x + i, y + j, stop - i, 1)
      }
      i = stop
    }
  }
}
const hair = [
  '    xxxxxxxx    ',
  '  xxbbbbbbbbxx  ',
  ' xbbhhbbbhhbbbx ',
  ' xbmrbbbxbbhbbx ',
  'xbmrbxbssxbbbbbx',
  'xbmbxpssssdxxbbx',
  'xbrxpssssssdsxbx',
  'xbrxssssssssssbx',
  'xbmxsssssssssdbx',
  'xygxscssssscsgyx',
  'xgxbxdssssssdxgx',
  'xbggbxdsssdxggbx',
  'xbrbbxxxxxxxbbbx',
]
const hoodie = [
  ' xllllllllllx ',
  '  xxxxxxxxxx  ',
  '  xbafbfabbx  ',
  '  xxbfffbbxx  ',
  '  xbbbfbbbbx  ',
  '  xbbbbbbbbx  ',
  '  xhhhhhhhhx  ',
  '  xxxxxxxxxx  ',
]
export function drawMia(c, x, y, t = 0, walking = false, dir = 1, scale = 2.35) {
  const phase = walking ? t * 12 + 1 : t * 2.8 + 0.7
  const step = walking ? Math.round(Math.sin(phase) * 2) : 0
  const rise = walking ? Math.abs(step) : Math.round((1 + Math.sin(phase)) * 0.35)
  const blink = (t + 1.7) % 4.2 < 0.13
  c.save()
  c.translate(Math.round(x), Math.round(y))
  c.scale(scale * dir, scale)
  c.fillStyle = '#34274444'
  c.fillRect(-7, -1, 14, 2)
  for (const d of [-1, 1]) {
    const leg = d === 1 ? 1 : -6
    const foot = Math.min(0, step * d)
    c.fillStyle = ink
    c.fillRect(leg, -8 - rise, 5, 7 + rise + foot)
    c.fillStyle = shine
    c.fillRect(leg + 1, -7 - rise, 3, 5 + rise + foot)
    c.fillStyle = lavender
    c.fillRect(leg + 2 + d, -6 - rise, 1, 4 + rise + foot)
    stamp(c, leg, -3 + foot, ['xxxax ', 'xlbbxx', 'xwwwwx', ' xxxx '])
  }
  c.translate(0, -rise)
  // Locks trail the sleeves as the stride changes.
  c.fillStyle = ink
  c.fillRect(-8, -17, 16, 8)
  c.fillRect(-8 - Math.abs(step), -12, 5, 4)
  c.fillStyle = mauve
  c.fillRect(-7 - Math.abs(step), -11, 2, 2)
  stamp(c, -7, -14, hoodie)
  for (const d of [-1, 1]) {
    c.save()
    c.scale(d, 1)
    stamp(c, 4, -13 + step * d, ['xxx ', 'xllx', 'xalx', 'xllx', 'xvvx', 'xxxx', 'xssx', ' xx '])
    c.restore()
  }
  stamp(c, -8, -25, hair)
  c.fillStyle = ink
  for (const side of [-1, 1]) {
    const eye = side === -1 ? -2 : 3
    c.fillRect(eye, -18, 1, blink ? 1 : 2)
    c.fillRect(eye + side, -18, 1, 1)
  }
  c.fillStyle = '#9a424d'
  c.fillRect(0, -15, 2, 1)
  c.restore()
}

// A separate silhouette for the throne. The knees are drawn up, the hands
// tuck beneath one cheek and the hair falls past the edge of the cushion.
const reclined = [
  '          xxxx',
  '         xhhbbxx',
  '        xhbbbbbbx',
  '       xhbbxxbbbbx',
  '       xbbxhhxxbbbx',
  '   xxxxbbxhbbbbxxbx',
  '  xwwxxbxhbbllbbxxxxxxx',
  '  xwblxxhbbvbbllbxhhbbbx',
  '  xwbaxhbblbbbbblxbbffbfx',
  '  xwblxbblbbxxbbbxbbffffx',
  ' xxxwxxblbbxbbbbbxhbbffbx',
  'xwwxwxxlbbxbxbxxxxxxbbbx',
  'xwlaxxbbbxbxvvaaaaalxxxx',
  'xwbbaxbbxxbxlalllllvxlavxx',
  'xwwbxxxxxbbxvllllllvxlavxsx',
  ' xxxxxxxxxxxxvvvvvvvxlavxsx',
  '             xxxxxxxxxxxxx',
]
const restingHead = [
  '        xxxxxxx     ',
  '      xxbhhbbbbxx   ',
  '    xxbbmbbmbbhbbx  ',
  '   xbhbmmbrbbbbbbbx ',
  '  xbygbxmrbxbbhhbbx ',
  ' xbgxgssdmbbxbhbbbx ',
  ' xbggsssspxmbbxbbbbx',
  ' xbxsssxsspsmbbxbbbx',
  ' xbdsccxxssssxbxbrbx',
  ' xbxsssssxxsssxbmrbx',
  ' xbbssusssssxssxmbbx',
  ' xbbxsuusssxxssbmrbx',
  ' xbbbxssussccxxbbmbx',
  '  xbbbxdssssdsxbbbbx',
  '   xbbxxggxygxbbhbx ',
  '    xbrbxgggxbbhbx  ',
  '   xbmbbbxxxbbbhbx  ',
  '  xbbxxxxbbmxbbbx   ',
  '  xx     xbbmxxx    ',
  '          xbx       ',
]
export function restingMia(c, t, lift) {
  c.save()
  c.translate(0, 159)
  c.scale(2, 2)
  stamp(c, -35, -17, reclined)
  stamp(c, -12, -17 - lift, restingHead)
  stamp(c, -13, -4, [' xxxssx', 'xxpssx ', 'xsddx  ', ' xxx   '])
  stamp(c, -14, -26 - Math.round(Math.sin(t * 2)), [
    ' xx xx ',
    'xfwxffx',
    'xfffffx',
    ' xfffx ',
    '  xfx  ',
    '   x   ',
  ])
  c.restore()
}

// The selfie uses the same fine grid as the player's portrait.
export function miaPortrait(c, pose, t) {
  const r = (x, y, w, h, color) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  c.save()
  c.translate(0, -66 + Math.round(Math.sin(2.4 * t + 0.55)))
  // Soft waves, loose hoodie and striped sleeves.
  r(-13, 9, 26, 43, ink)
  r(-17, 12, 34, 51, ink)
  r(-20, 16, 40, 47, ink)
  r(-22, 22, 44, 38, ink)
  r(-18, 16, 36, 39, black)
  r(-24, 48, 48, 27, ink)
  r(-27, 52, 54, 23, ink)
  r(-29, 58, 58, 17, ink)
  r(-15, 49, 30, 25, black)
  for (const d of [-1, 1]) {
    c.save()
    c.scale(d, 1)
    r(17, 50, 5, 21, lavender)
    r(19, 54, 6, 17, lavender)
    r(22, 59, 5, 12, lavender)
    r(23, 55, 2, 4, lilac)
    r(25, 59, 2, 8, lilac)
    r(17, 61, 2, 11, violet)
    r(19, 59, 3, 2, violet)
    r(5, 47, 10, 5, violet)
    r(3, 50, 9, 4, lavender)
    r(6, 54, 1, 8, white)
    r(6, 61, 1, 2, gold)
    c.restore()
  }
  r(-5, 43, 10, 7, warm)
  r(-3, 48, 6, 3, honey)
  r(-3, 51, 6, 1, gold)
  stamp(c, -4, 56, [' ff  ff ', 'fwffffff', 'ffffffff', ' ffffff ', '  ffff  ', '   ff   '])
  // Face with a side part, eyeliner, flushed cheeks and two gold hoops.
  r(-14, 18, 28, 22, honey)
  r(-12, 40, 24, 3, honey)
  r(-10, 43, 20, 2, warm)
  r(-9, 42, 18, 2, honey)
  r(-14, 26, 2, 12, peach)
  r(12, 25, 2, 15, warm)
  r(-14, 16, 28, 6, black)
  r(-14, 21, 10, 3, black)
  r(-14, 23, 6, 3, black)
  r(4, 21, 10, 3, black)
  r(9, 23, 5, 3, black)
  r(-4, 19, 4, 2, shine)
  r(1, 20, 4, 2, shine)
  r(6, 15, 5, 2, shine)
  r(11, 17, 3, 2, shine)
  for (const d of [-1, 1]) {
    c.save()
    c.scale(d, 1)
    r(14, 30, 3, 6, warm)
    r(14, 31, 2, 3, honey)
    r(4, 26, 6, 1, ink)
    r(9, 27, 2, 1, ink)
    r(8, 36, 4, 2, blush)
    if (pose === 'wave' || (pose === 'peace' && d === -1)) {
      r(4, 32, 7, 2, ink)
      r(5, 31, 5, 1, ink)
    } else {
      r(4, 30, 8, 2, ink)
      r(11, 29, 2, 2, ink)
      r(5, 31, 5, 4, ink)
      r(5, 31, 2, 1, white)
      r(7, 34, 2, 1, mauve)
    }
    r(16, 24, 3, 6, shine)
    r(13, 39, 5, 14, ink)
    r(11, 45, 5, 11, ink)
    r(12, 54, 2, 5, ink)
    stamp(c, 13, 35, [' xggx ', 'xgxxgx', 'xy  gx', 'xy  gx', 'xg  gx', ' xygx '])
    c.restore()
  }
  r(-1, 35, 2, 1, warm)
  r(-3, 39, 6, 2, '#a04456')
  r(-2, 40, 4, 1, pink)
  if (pose !== 'neutral') {
    r(-4, 38, 8, 2, ink)
    r(-3, 38, 6, 1, white)
  }
  // The same mauve streak as the walk-cycle sprite.
  for (let i = 0; i < 5; i++) {
    r(-6 - i * 3, 13 + i * 2, 5, 3, mauve)
    r(-6 - i * 3, 13 + i * 2, 3, 1, streak)
  }
  r(-19, 24, 3, 6, mauve)
  r(-18, 42, 3, 7, mauve)
  r(-16, 47, 3, 6, mauve)
  r(-16, 46, 1, 4, streak)
  c.restore()
}
