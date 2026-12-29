import { icon } from './format.js'

const mail = [
  '.###########.',
  '#wwwwwwwwwww#',
  '#gowwwwwwwog#',
  '#ggowwwwwogg#',
  '#gggowwwoggg#',
  '#ggggooogggg#',
  '#ggggggggggg#',
  '#ooooooooooo#',
  '.###########.',
]
const bug = [
  '..##.....##..',
  '...##...##...',
  '#..#######..#',
  '.##prrrrpp##.',
  '..#p#rrr#p#..',
  '###pw#r#wp###',
  '..#pwwrwwp#..',
  '.##ppppppp##.',
  '#..#######..#',
  '...##...##...',
]
const bot = [
  '#####################',
  '#wwmmmmmmmmmmmmmmmww#',
  '#mtttttttttttttttttm#',
  '.###################.',
  '...#mmmmmmmmmmmmm#...',
  '..#mm###########mm#..',
  '..#mt###ww#ww###tm#..',
  '..#mt###mm#mm###tm#..',
  '..#mt###########tm#..',
  '...#tttmmmmmmmttt#...',
  '....#############....',
  '....#ss#.....#ss#....',
  '....####.....####....',
]
const colors = {
  '#': '#101629',
  w: '#fff4c8',
  g: '#ffca51',
  o: '#e17b33',
  p: '#f44b7a',
  r: '#ff96a9',
  m: '#88ffd2',
  t: '#319d92',
  s: '#596880',
}

function sprite(ctx, rows, x, y, scale) {
  x = Math.round(x - (rows[0].length * scale) / 2)
  y = Math.round(y)
  rows.forEach((line, row) => {
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '.') continue
      ctx.fillStyle = colors[line[i]]
      ctx.fillRect(x + i * scale, y + row * scale, scale, scale)
    }
  })
}

// Cache the skyline at the current pixel resolution. The two roof lines use
// different window spacing and a repeatable pattern so pausing never changes it.
function skyline(w, h, floor) {
  const layer = document.createElement('canvas')
  layer.width = w
  layer.height = h
  const ctx = layer.getContext('2d')
  const sky = ctx.createLinearGradient(0, 0, 0, floor)
  sky.addColorStop(0, '#111934')
  sky.addColorStop(0.55, '#364b83')
  sky.addColorStop(1, '#dc8f99')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)
  let seed = 231
  function random(n) {
    seed = (seed * 16807) % 2147483647
    return Math.floor((seed / 2147483647) * n)
  }
  for (let i = 0; i < w / 4; i++) {
    const x = random(w),
      y = random(floor * 0.7)
    ctx.fillStyle = i % 4 ? '#aecaf469' : '#ffe8b9'
    ctx.fillRect(x, y, 1, 1)
    if (i % 12 === 0) {
      ctx.fillRect(x - 1, y, 3, 1)
      ctx.fillRect(x, y - 1, 1, 3)
    }
  }
  const radius = Math.round(Math.min(w / 22, h / 10))
  for (let y = -radius; y <= radius; y++) {
    const r = Math.round(Math.sqrt(radius ** 2 - y ** 2))
    ctx.fillStyle = y > 0 ? '#f7bf8d' : '#ffedbc'
    ctx.fillRect(Math.round(w * 0.86) - r, Math.round(h * 0.21) + y, r * 2, 1)
  }
  for (const far of [true, false]) {
    for (let x = -4; x < w;) {
      const size = 13 + random(far ? 21 : 37)
      const y = floor - random(floor * 0.23) - Math.floor(floor * (far ? 0.2 : 0.035))
      ctx.fillStyle = far ? '#434478' : '#202849'
      ctx.fillRect(x, y, size, h - y)
      ctx.fillRect(x + 4, y - 3, size - 8, 4)
      if (random(3) === 0) {
        ctx.fillRect(x + 6, y - 12, 1, 10)
        ctx.fillStyle = '#fa818a'
        ctx.fillRect(x + 6, y - 13, 1, 2)
      }
      for (let i = x + 3; i < x + size - 3; i += 5)
        for (let j = y + 3; j < floor; j += 6) {
          ctx.fillStyle = random(6) ? '#7882bd56' : far ? '#df98a9' : '#ffbf79'
          ctx.fillRect(i, j, 2, 3)
        }
      x += size + random(4)
    }
  }
  ctx.fillStyle = '#131b34'
  ctx.fillRect(0, floor, w, h - floor)
  ctx.fillStyle = '#7e95bb'
  ctx.fillRect(0, floor, w, 2)
  ctx.fillStyle = '#374868'
  for (let x = 1; x < w; x += 12) ctx.fillRect(x, floor + 3, 10, 3)
  return layer
}

const duration = 45
const clamp = (v, low, high) => Math.min(high, Math.max(low, v))

export function startArcade(container, onExit) {
  const root = document.createElement('div')
  root.className = 'desk-arcade'
  root.innerHTML = `
    <div class="dash-bar">
      <button type="button">${icon('ArrowLeft', 15)}Home</button>
      <span>Score <b>0000</b></span>
      <span class="dash-streak">×1</span>
      <span class="dash-time">${icon('Timer', 15)}<span>45s</span></span>
      <button type="button" title="Pause (Space)" aria-label="Pause" disabled>${icon('CirclePause')}</button>
      <button type="button" title="Restart (R)" aria-label="Restart">${icon('RotateCcw')}</button>
    </div>
    <div class="dash-stage" tabindex="-1" role="group" aria-label="Inbox Dash">
      <canvas aria-label="Move the mailbot to catch gold mail and avoid bugs"></canvas>
      <div class="dash-screen">
        <strong>Inbox <em>Dash</em></strong>
        <div role="status">Catch <b>gold mail</b> for combos. Dodge <i>pink bugs</i>.</div>
        <button type="button" class="dash-play">Play 45s</button>
      </div>
    </div>
    <div class="dash-keys">Move ← → / A D / pointer · Space pause · R restart</div>`
  container.replaceChildren(root)
  const [home, pause, restart, play] = root.querySelectorAll('button')
  const find = (s) => root.querySelector(s)
  const stage = find('.dash-stage'),
    canvas = find('canvas'),
    ctx = canvas.getContext('2d')
  const screen = find('.dash-screen'),
    stats = find('[role=status]')
  const points = find('.dash-bar b'),
    streak = find('.dash-streak'),
    timer = find('.dash-time span')
  let w, h, floor, scale, background, frame, last
  let state = 'ready',
    elapsed,
    next,
    lane,
    score,
    combo,
    caught,
    best = 0
  let player = 0.5,
    target = null,
    drops = [],
    messages = []
  const held = new Set()
  const multiplier = () => Math.min(4, 1 + Math.floor(combo / 3))
  function render() {
    ctx.drawImage(background, 0, 0)
    const tray = floor - 13 * scale
    if (state === 'ready') {
      sprite(ctx, mail, w * 0.13, h * 0.49, scale)
      sprite(ctx, bug, w * 0.86, h * 0.56, scale)
    }
    for (const item of drops) {
      const x = item.x * w
      const y = (1 - (item.due - elapsed) / item.travel) * tray - 10 * scale
      ctx.fillStyle = item.bug ? '#ff729963' : '#ffd06163'
      ctx.fillRect(Math.floor(x), Math.floor(y) - 7 * scale, scale, 6 * scale)
      sprite(ctx, item.bug ? bug : mail, x, y, scale)
    }
    sprite(ctx, bot, player * w, tray, scale)
    ctx.font = 'bold ' + Math.max(11, 7 * scale) + 'px monospace'
    ctx.textAlign = 'center'
    for (const m of messages) {
      const y = tray - (6 + (elapsed - m.start) * 24) * scale
      ctx.fillStyle = '#0c132b'
      ctx.fillText(m.text, m.x * w, y + 1)
      ctx.fillStyle = m.bad ? '#ff99af' : '#fff2a0'
      ctx.fillText(m.text, m.x * w, y)
    }
  }
  function resize() {
    const pixel = Math.max(1, Math.round(Math.min(stage.clientHeight / 210, stage.clientWidth / 465)))
    w = canvas.width = Math.max(1, Math.round(stage.clientWidth / pixel))
    h = canvas.height = Math.max(1, Math.round(stage.clientHeight / pixel))
    floor = h - Math.max(8, Math.floor(h * 0.055))
    scale = w >= 350 && h >= 150 ? 2 : 1
    background = skyline(w, h, floor)
    render()
  }
  function hud() {
    points.textContent = String(score).padStart(4, '0')
    streak.textContent = '×' + multiplier()
    timer.textContent = Math.ceil(duration - elapsed) + 's'
  }
  function stop(ended = false) {
    if (state !== 'playing') return
    const hadFocus = root.contains(document.activeElement)
    cancelAnimationFrame(frame)
    state = ended ? 'finished' : 'paused'
    held.clear()
    pause.disabled = true
    screen.hidden = false
    find('strong').textContent = ended ? score + ' points' : 'Paused'
    play.textContent = ended ? 'Play again' : 'Resume'
    best = Math.max(best, ended ? score : 0)
    stats.textContent = ended
      ? caught + ' caught · Best ' + best
      : 'Three catches boost your multiplier. Bugs cost 20.'
    if (hadFocus) play.focus({ preventScroll: true })
  }
  // Positions are fractions of the board width. Schedule by arrival time so
  // each successive delivery stays reachable as the round speeds up.
  function spawn() {
    const travel = 1.8 - (elapsed / duration) * 0.74
    const due = elapsed + travel
    if (due < duration) {
      drops.push({ x: lane, due, travel })
      if (elapsed > 2) {
        const offset = 0.17 + Math.random() * 0.21
        const x = lane + (lane < 0.5 ? offset : -offset)
        drops.push({ x, due, travel, bug: true })
      }
    }
    const step = 0.14 + Math.random() * 0.2
    const x = lane + (Math.random() < 0.5 ? step : -step)
    lane = x < 0.1 || x > 0.9 ? 2 * lane - x : x
    next = elapsed + 0.99 - (elapsed / duration) * 0.46
  }
  function resolve(item) {
    const hit = Math.abs(player - item.x) <= ((item.bug ? 12 : 15) * scale) / w
    if (!hit && item.bug) return
    const gain = hit && !item.bug ? 10 * multiplier() : item.bug ? -20 : 0
    score = Math.max(0, score + gain)
    combo = gain > 0 ? combo + 1 : 0
    if (gain > 0) caught++
    messages.push({
      x: item.x,
      start: elapsed,
      text: gain > 0 ? '+' + gain : gain || 'Miss',
      bad: gain <= 0,
    })
    hud()
  }
  function tick(now) {
    const dt = Math.max(0, (now - last) / 1000)
    last = now
    elapsed = Math.min(duration, elapsed + dt)
    if (elapsed >= next) spawn()
    const direction =
      Number(held.has('ArrowRight') || held.has('KeyD')) -
      Number(held.has('ArrowLeft') || held.has('KeyA'))
    const speed = Math.min(dt, 0.06) * 1.04
    const edge = (11 * scale) / w
    player = clamp(
      player + (target === null ? direction * speed : clamp(target - player, -speed, speed)),
      edge,
      1 - edge
    )
    while (drops.length && drops[0].due <= elapsed) resolve(drops.shift())
    messages = messages.filter((m) => elapsed - m.start < 0.6)
    if (Math.ceil(duration - elapsed) !== Math.ceil(duration - elapsed + dt)) hud()
    render()
    if (elapsed >= duration) stop(true)
    else frame = requestAnimationFrame(tick)
  }
  function run(reset) {
    cancelAnimationFrame(frame)
    if (reset) {
      elapsed = next = score = combo = caught = 0
      player = lane = 0.5
      drops = []
      messages = []
    }
    held.clear()
    target = null
    state = 'playing'
    screen.hidden = true
    pause.disabled = false
    if (!background) resize()
    stage.focus({ preventScroll: true })
    hud()
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  home.onclick = () => onExit()
  play.onclick = () => run(state !== 'paused')
  pause.onclick = () => stop()
  restart.onclick = () => run(true)
  root.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.code === 'Space' && e.target.closest('button')) return
    if (!['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD', 'KeyR', 'Space'].includes(e.code)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (e.code === 'Space') state === 'playing' ? stop() : run(state !== 'paused')
    else if (e.code === 'KeyR') run(true)
    else if (state === 'playing') {
      target = null
      held.add(e.code)
    }
  }
  root.onkeyup = (e) => {
    held.delete(e.code)
  }
  canvas.onpointerdown = canvas.onpointermove = (e) => {
    if (state !== 'playing') return
    if (e.type === 'pointerdown') stage.focus({ preventScroll: true })
    target = e.offsetX / canvas.clientWidth
  }
  const blur = () => stop()
  root.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !root.contains(e.relatedTarget)) stop()
  })
  const hidden = () => {
    if (document.hidden) stop()
  }
  const visibility = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) stop()
  })
  const size = new ResizeObserver(resize)
  visibility.observe(stage)
  size.observe(stage)
  window.addEventListener('blur', blur)
  document.addEventListener('visibilitychange', hidden)
  play.focus({ preventScroll: true })
  return () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('blur', blur)
    document.removeEventListener('visibilitychange', hidden)
    size.disconnect()
    visibility.disconnect()
    root.remove()
  }
}
