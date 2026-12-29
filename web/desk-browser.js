import { icon } from './format.js'
import { deskAddress } from './desk-address.js'
import { startArcade } from './arcade.js'

// Draw the start page locally. No remote wallpaper, icons or search suggestions.
function rooftop(canvas) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width,
    h = canvas.height
  let seed = 57
  const random = (n) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n)
  const rect = (c, ...xy) => {
    ctx.fillStyle = c
    ctx.fillRect(...xy)
  }
  const sky = ctx.createLinearGradient(0, 0, 0, h)
  for (const [y, c] of [
    [0, '#151e3d'],
    [0.33, '#564c89'],
    [0.62, '#c96e93'],
    [0.79, '#ffaf75'],
    [1, '#794b77'],
  ])
    sky.addColorStop(y, c)
  rect(sky, 0, 0, w, h)
  for (let i = 0; i < 110; i++) {
    const x = random(w),
      y = random(100)
    rect(i % 2 ? '#f7cfcf' : '#f7e6bf80', x, y, 1, 1)
    if (i % 14 === 0) {
      rect('#ffe4d77f', x - 1, y, 3, 1)
      rect('#ffe4d77f', x, y - 1, 1, 3)
    }
  }
  for (let y = -20; y <= 20; y++) {
    const dx = Math.round(Math.sqrt(400 - y * y))
    if (y > 5 && y % 4 === 0) continue
    rect(y > 0 ? '#ffcf80' : '#ffe7ab', 318 - dx, 130 + y, dx * 2 + 1, 1)
  }
  for (let i = 0; i < 40; i++) {
    const x = random(w),
      y = 80 + random(65)
    rect('#fec2a541', x, y, random(37) + 5, 1 + random(2))
    rect('#ffc0a128', x + 5, y - 2, random(17) + 3, 2)
  }
  for (let layer = 0; layer < 3; layer++) {
    const color = ['#8b507b', '#493963', '#181f3e'][layer]
    for (let x = -4; x < w;) {
      const width = 6 + random(13),
        top = 145 + layer * 14 - random(18 + Math.floor(Math.abs(x - w / 2) * 0.2))
      rect(color, x, top, width, h - top)
      if (random(3) === 0) {
        rect(color, x + 2, top - 4, width - 4, 4)
        rect(color, x + 3, top - 12, 1, 9)
        rect('#ff9279', x + 3, top - 13, 1, 1)
      }
      for (let k = 2; k < width - 2; k += 3)
        for (let j = top + 3; j < h; j += 4) {
          if (random(4) === 0) rect(random(2) ? '#ffd990ac' : '#98c9f899', x + k, j, 1, 2)
        }
      x += width + random(2)
    }
  }
}
const shortcuts = [
  ['arcade', 'Gamepad2', 'Inbox Dash', 'Play offline'],
  ['https://scratch.mit.edu/explore/projects/games/', 'Play', 'Scratch', 'Web games'],
  ['https://www.google.com/', 'Search', 'Google', 'Search'],
  ['https://www.wikipedia.org/', 'BookOpen', 'Wikipedia', 'Explore'],
]
const tool = (id, title, shape) =>
  '<button type="button" id="db' +
  id +
  '" title="' +
  title +
  '" aria-label="' +
  title +
  '">' +
  icon(shape, 17) +
  '</button>'
export function createDeskBrowser() {
  const api = window.deskBrowser
  const box = document.createElement('dialog')
  box.id = 'deskBrowser'
  box.setAttribute('aria-label', 'Browser and games')
  document.body.append(box)
  box.innerHTML =
    '<div class="db-title"><span>' +
    icon('Globe', 17) +
    'Executive browser</span><b id="dbTab" class="truncate"></b><div class="spacer"></div>' +
    tool('Size', 'Expand', 'Maximize') +
    tool('Exit', 'Close browser', 'X') +
    '</div>' +
    '<div class="db-nav">' +
    tool('Back', 'Back', 'ArrowLeft') +
    tool('Next', 'Forward', 'ArrowRight') +
    tool('Refresh', 'Reload', 'RefreshCw') +
    tool('Home', 'Home', 'House') +
    '<form id="dbForm" role="search">' +
    icon('Search', 16) +
    '<input id="dbAddress" aria-label="Search Google or enter a web address" maxlength="2048" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="Search Google or enter a web address" autofocus>' +
    '<button id="dbGo" aria-label="Go" type="submit">' +
    icon('ArrowRight', 18) +
    '</button></form></div>' +
    '<div id="dbNote" hidden role="status"></div>' +
    '<div id="dbSurface"><div id="dbStart"><canvas width="400" height="200" aria-hidden="true"></canvas>' +
    '<div class="db-launch"><div class="db-office">' +
    icon('Crown', 18) +
    ' EXECUTIVE DESK</div><time id="dbClock"></time><div id="dbDate"></div>' +
    '<div class="db-apps">' +
    shortcuts
      .map(
        ([, shape, name, sub], i) =>
          '<button data-db="' +
          i +
          '"><i>' +
          icon(shape, 24) +
          '</i><b>' +
          name +
          '</b><small>' +
          sub +
          '</small></button>'
      )
      .join('') +
    '</div></div></div><div id="dbGame" hidden></div></div>' +
    '<div class="db-foot">' +
    icon('ShieldCheck', 15) +
    '<span id="dbStatus"></span><div class="spacer"></div><kbd>Esc</kbd><span id="dbReturn"></span></div>'
  const get = (name) => box.querySelector('#db' + name)
  const addr = get('Address'),
    surface = get('Surface'),
    tab = get('Tab'),
    game = get('Game')
  rooftop(get('Start').querySelector('canvas'))
  let mode = 'home',
    cleanup,
    clock,
    unsub,
    visiting = '',
    loading = false,
    revision = 0
  const area = () => {
    const { x, y, width, height } = surface.getBoundingClientRect()
    return { x, y, width, height }
  }
  const note = (message) => {
    get('Note').hidden = !message
    get('Note').textContent = message || ''
  }
  function tick() {
    const now = new Date()
    get('Clock').textContent = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    get('Date').textContent = now.toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
  }
  function focus() {
    addr.focus()
    addr.select()
  }
  function busy(value) {
    loading = !!value
    get('Refresh').innerHTML = icon(loading ? 'X' : 'RefreshCw')
    get('Refresh').title = loading ? 'Stop loading' : 'Reload'
    get('Refresh').setAttribute('aria-label', get('Refresh').title)
    box.classList.toggle('db-loading', loading)
  }
  function setMode(next) {
    revision++
    if (mode === 'web' && next !== 'web') api.command('close').catch(() => {})
    if (cleanup) {
      cleanup()
      cleanup = null
    }
    note()
    mode = next
    get('Start').hidden = next !== 'home'
    game.hidden = next !== 'game'
    busy(false)
    get('Back').dataset.history = 'false'
    get('Back').disabled = next === 'home'
    get('Next').disabled = true
    get('Refresh').disabled = next !== 'web'
    tab.textContent = next === 'home' ? 'Home' : next === 'game' ? 'Inbox Dash' : 'Loading…'
    addr.value = visiting = ''
    get('Status').textContent =
      next === 'game'
        ? 'Offline game'
        : api
          ? 'Public HTTPS sites · Separate from the office'
          : 'Websites open in a new tab'
    get('Return').textContent = next === 'home' ? 'Back to desk' : 'Home'
  }
  const home = () => {
    setMode('home')
    tick()
    focus()
  }
  async function command(action, payload) {
    const ticket = revision
    let result
    try {
      result = await api.command(action, payload)
    } catch {}
    if (!box.open || ticket !== revision) return
    if (!result?.ok) {
      const url = addr.value
      if (action === 'open') {
        home()
        addr.value = url
      }
      busy(false)
      note(result?.error || 'Couldn’t open this page. Check the address and try again.')
    }
  }
  function go(value) {
    const url = deskAddress(value)
    if (!url) {
      note('Enter a search or a public HTTPS address.')
      focus()
      return
    }
    if (!api) {
      window.open(url, '_blank', 'noopener,noreferrer')
      note('Opening in a new tab. If it didn’t open, allow pop-ups for this office.')
      return
    }
    const action = mode === 'web' ? 'navigate' : 'open'
    if (mode !== 'web') setMode('web')
    else {
      note()
      revision++
    }
    addr.blur()
    addr.value = visiting = url
    busy(true)
    command(action, { url, bounds: area() })
  }
  function state(s) {
    if (!box.open || mode !== 'web') return
    if (s.shortcut === 'address') return focus()
    if (s.shortcut === 'home') return home()
    if (s.shortcut === 'close') return close()
    if (s.url) {
      visiting = s.url
      if (document.activeElement !== addr) addr.value = s.url
    }
    tab.textContent = s.title || visiting
    get('Back').disabled = false
    get('Back').dataset.history = String(!!s.canBack)
    get('Next').disabled = !s.canForward
    busy(s.loading)
    note(s.error)
  }
  function back() {
    if (mode === 'web' && get('Back').dataset.history === 'true') command('back')
    else if (mode !== 'home') home()
  }
  function resize() {
    if (box.open && mode === 'web') command('bounds', { bounds: area() })
  }
  const observe = new ResizeObserver(resize)
  function open() {
    if (box.open) return
    box.showModal()
    home()
    clock = setInterval(tick, 15000)
    observe.observe(surface)
    window.addEventListener('resize', resize)
    if (api) unsub = api.onState(state)
  }
  function close() {
    if (!box.open) return
    observe.disconnect()
    window.removeEventListener('resize', resize)
    clearInterval(clock)
    unsub?.()
    setMode('home')
    box.close()
    document.activeElement?.blur()
  }
  for (const btn of box.querySelectorAll('[data-db]'))
    btn.onclick = () => {
      const [action] = shortcuts[Number(btn.dataset.db)]
      if (action !== 'arcade') return go(action)
      setMode('game')
      cleanup = startArcade(game, home)
    }
  get('Form').onsubmit = (e) => {
    e.preventDefault()
    go(addr.value)
  }
  addr.onfocus = () => addr.select()
  addr.onblur = (e) => {
    if (mode === 'web' && e.relatedTarget !== get('Go')) addr.value = visiting
  }
  get('Go').onmousedown = (e) => e.preventDefault()
  get('Home').onclick = home
  get('Exit').onclick = close
  get('Back').onclick = back
  get('Next').onclick = () => command('forward')
  get('Refresh').onclick = () => command(loading ? 'stop' : 'reload')
  get('Size').onclick = () => {
    const big = box.classList.toggle('db-big')
    const btn = get('Size')
    btn.title = big ? 'Restore size' : 'Expand'
    btn.setAttribute('aria-label', btn.title)
    btn.innerHTML = icon(big ? 'Minimize' : 'Maximize')
    resize()
  }
  box.addEventListener('cancel', (e) => {
    e.preventDefault()
    if (mode === 'home') close()
    else home()
  })
  box.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault()
      focus()
    }
    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault()
      back()
    }
    if (e.altKey && e.key === 'ArrowRight' && !get('Next').disabled) {
      e.preventDefault()
      command('forward')
    }
  })
  return { open, close, isOpen: () => box.open }
}
