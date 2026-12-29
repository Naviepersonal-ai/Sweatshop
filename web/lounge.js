import { breakBook } from './breaks.js'
import { getPreference, setPreference } from './preferences.js'
import { person } from './sprites.js'
import { supervisor } from './patrol.js'
import { contactTime, heldProp, swingLength, whipPose } from './props2d.js'
import { icon } from './format.js'

// Each worker gets a simultaneous, independent contact on the break sheet.
// A cutaway follows the newest arrival. Every other row can play its own
// silent replay, including workers from closed rooms and upper floors.
function draw(canvas, worker, age) {
  const c = canvas.getContext('2d')
  const t = age || 0
  const pose = whipPose(age)
  const action = age == null ? null : { age, key: worker.key, target: { x: 128, y: 58 } }
  c.clearRect(0, 0, 184, 100)
  c.fillStyle = '#332841'
  c.fillRect(0, 0, 184, 100)
  c.fillStyle = '#4d3858'
  c.fillRect(0, 66, 184, 34)
  c.fillStyle = '#785477'
  c.fillRect(0, 64, 184, 3)
  for (let i = 0; i < 8; i++) {
    c.fillStyle = '#42314e'
    c.fillRect(i * 27 - 6, 68, 2, 12)
    c.fillRect(i * 27 + 6, 82, 2, 18)
  }
  c.fillRect(0, 80, 184, 2)
  c.fillStyle = '#503751'
  c.fillRect(73, 11, 39, 34)
  c.fillStyle = '#ffd58d'
  c.fillRect(75, 13, 35, 29)
  c.fillStyle = '#6e4359'
  c.fillRect(78, 16, 29, 23)
  c.fillStyle = '#ffdfaf'
  c.fillRect(85, 25, 13, 9)
  c.fillRect(98, 26, 4, 2)
  c.fillRect(98, 30, 4, 2)
  c.fillRect(101, 27, 2, 4)
  c.fillRect(87, 19, 2, 4)
  c.fillRect(93, 20, 2, 3)
  const ellis = { x: 44, y: 88, dir: 1 }
  person(c, 44, 88, supervisor, t, false, false, 1, 2.35, { item: 'whip' })
  person(c, 139, 88, worker, t, false, false, -1, 2.35, {
    dx: Math.round(9 * pose.recoil),
    dy: -Math.round(13 * pose.recoil),
  })
  heldProp(c, ellis, t, 'whip', action, supervisor.color, '#e6b08a')
}

export function createRounds({ source, staff, order, impact }) {
  const books = {
    demo: breakBook(),
    live: breakBook(getPreference('breaks', []), (ids) => setPreference('breaks', ids)),
  }
  const $ = (id) => document.getElementById(id)
  const hud = $('breakCutaway')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let mode, book, clip, frame, timer, replay, replayEnd
  function sync() {
    if (mode !== source()) {
      book?.cancel()
      mode = source()
      book = books[mode]
      clip = replay = null
      hud.hidden = true
      hud.querySelector('b').textContent = ''
      hud.querySelector('small').textContent = ''
      hud.querySelector('canvas').getContext('2d').clearRect(0, 0, 184, 100)
      clearTimeout(timer)
    }
    const targets = book
      .observe(staff(), order())
      .sort((a, b) => book.get(b.key).worker.lastAt - book.get(a.key).worker.lastAt)
    if (targets.length) {
      const start = performance.now()
      const group = { start, key: targets[0].key, count: targets.length, targets }
      clip = group
      clearTimeout(timer)
      draw(hud.querySelector('canvas'), book.get(clip.key).worker, 0)
      hud.hidden = false
      timer = setTimeout(() => {
        hud.hidden = true
        clip = null
        update()
      }, 2100)
      const current = book
      // No waiting for Ellis's next patrol stop or for the Lounge to open.
      setTimeout(() => {
        if (current !== book) return
        const hits = current.contact(targets)
        if (hits.length) {
          group.key = hits[0].key
          group.count = hits.length
          impact(hits)
        }
        update()
      }, contactTime * 1000)
    }
    if (clip && !book.get(clip.key)?.done && !book.pending(clip.key)) {
      const next = clip.targets.find((t) => book.pending(t.key))
      if (next) clip.key = next.key
      else {
        clip = null
        hud.hidden = true
      }
    }
    update()
  }
  function paint(now) {
    frame = null
    let animate = false
    function render(container, event, row) {
      const delta = event && Math.max(0, (now - event.start) / 1000)
      const age = event && delta < swingLength ? (reduced.matches ? contactTime : delta) : null
      if (age !== null && !reduced.matches) animate = true
      draw(container.querySelector('canvas'), row.worker, age)
    }
    const lead = clip && book.get(clip.key)
    if (lead && !hud.hidden) render(hud, clip, lead)
    const area = $('breakStage')
    if (area) {
      const active = replay || clip
      const row = active && book.get(active.key)
      if (row) render(area, active, row)
    }
    if (animate) frame = requestAnimationFrame(paint)
  }
  function update() {
    const lead = clip && book.get(clip.key)
    if (lead) {
      hud.querySelector('b').textContent =
        lead.worker.name + (clip.count > 1 ? ' +' + (clip.count - 1) : '')
      hud.querySelector('small').textContent = lead.done
        ? 'Ellis · ' + (clip.count === 1 ? '1 whip' : '1 whip each')
        : 'Ellis · Auto whip'
    }
    const area = $('breakStage')
    if (area) {
      const buttons = document.querySelectorAll('[data-break-key]')
      let count = 0,
        first
      for (const btn of buttons) {
        const key = btn.dataset.breakKey
        const row = book.get(key)
        if (!first && row) first = row
        const status = book.status(key)
        if (row?.done) count++
        if (btn.dataset.status === status) continue
        btn.dataset.status = status
        btn.disabled = !row?.done
        btn.innerHTML = icon(row?.done ? 'Play' : 'Zap', 13)
        btn.append(status)
        btn.title = row?.done ? 'Replay Ellis’s swing for ' + row.worker.name : 'Ellis · ' + status
        btn.setAttribute('aria-label', btn.title)
      }
      area.querySelector('strong').textContent = count + ' / ' + buttons.length
      const current = replay && book.get(replay.key)
      const shown = current || lead || first
      area.querySelector('small').textContent = current
        ? 'Replay · ' + current.worker.name
        : lead
          ? 'Auto whip · ' + lead.worker.name
          : 'One whip per break · Game only'
      if (shown) draw(area.querySelector('canvas'), shown.worker, null)
    }
    if (frame == null && (lead || replay)) frame = requestAnimationFrame(paint)
  }
  $('dialogBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-break-key]')
    if (!b || b.disabled || !book.get(b.dataset.breakKey)?.done) return
    replay = { key: b.dataset.breakKey, start: performance.now() }
    clearTimeout(replayEnd)
    replayEnd = setTimeout(() => {
      replay = null
      update()
    }, 1800)
    update()
  })
  return {
    sync,
    open() {
      replay = null
      update()
    },
    resetDemo() {
      books.demo = breakBook()
      mode = null
    },
  }
}
