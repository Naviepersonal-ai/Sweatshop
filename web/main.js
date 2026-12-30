import { createStaff, workerOrder, replies } from './orders.js'
import { createRounds } from './lounge.js'
import { createManager } from './manager.js'
import { supervisor, offPatrol } from './patrol.js'
import { createDeskBrowser } from './desk-browser.js'
import { createOwnerDesk } from './desk.js'
import { createVoices } from './voice.js'
import { executiveOffice } from './executive.js'
import { createPersonalities } from './personality.js'
import { createChatter } from './chatter.js'
import { api, watch } from './api.js'
import {
  icon,
  esc,
  mark,
  brand,
  states,
  active,
  resting,
  blocked,
  colors,
  duration,
  status,
  pad,
} from './format.js'
import { avatar, portraitKey } from './sprites.js'
import { create2D } from './office2d.js'
import { demoOffice, tickDemo, demoPatch, demoAnalytics } from './demo.js'
import { facts, composer, editForm, preset } from './details.js'
import { createInventory } from './inventory.js'
import { createMonitor } from './monitor.js'
import { createOfficeChat } from './office-chat.js'
import { wizard } from './setup.js'
import { areaView } from './areas.js'
import { leaderboard } from './leaderboard.js'
import { roomTabs, summonList } from './tabs.js'

const $ = (id) => document.getElementById(id)
const all = (selector) => document.querySelectorAll(selector)
const editing = () =>
  ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName) ||
  document.activeElement?.isContentEditable
const storage = {
  get(k) {
    try {
      return localStorage.getItem('hq:' + k)
    } catch {}
  },
  set(k, v) {
    try {
      localStorage.setItem('hq:' + k, v)
    } catch {}
  },
}
let live = { agents: [], rooms: [], health: { observer: {}, lastSeen: {} } },
  demo = demoOffice(),
  mode = 'live'
let view = '2d',
  scene,
  sceneVersion = 0,
  roomId = '',
  floor = 0,
  project = '',
  selected = '',
  nearest = null,
  zoomed = false,
  area = '',
  setup
let demoStep = 0,
  side = innerWidth > 900,
  connected = false,
  toastTimeout,
  suppressed = false,
  viewBeforeFirst = 'iso',
  ready = false
let reading = null
const pc = createMonitor()
let publicOpen = false,
  roomOnly = false
const personalities = createPersonalities()
const voices = createVoices()
const staff = createStaff()
const paint = (a) => staff.paint(mode, a)
let trip = null
function speakerIcon() {
  const button = $('voiceToggle')
  const yes = voices.enabled()
  button.setAttribute('aria-pressed', String(yes))
  button.title = yes ? 'Mute character voices' : 'Enable character voices'
  button.innerHTML = icon(yes ? 'Volume2' : 'VolumeX', 18)
}
function spoken(source, a, line, shared) {
  if (source !== mode) return
  if (royal.isOpen()) {
    if (!shared && royal.guest()?.key === a.key) voices.speak(a, line, true)
    return
  }
  if (
    shared ||
    trip?.key === a.key ||
    (a.key === supervisor.key ? manager.isOpen() : a.key === selected)
  )
    voices.speak(a, line, !shared)
}
const chats = createOfficeChat({
  spoken,
  style: (source, a) =>
    a.key === supervisor.key
      ? 'You are Ellis, the floor manager. Give short, specific replies. Ask for a name or a desk number if needed.'
      : personalities.style(source, a),
  bridge: window.characterChat,
  lookup: (source, key) =>
    key === supervisor.key
      ? supervisor
      : (source === 'demo' ? demo : live).agents.find((a) => a.key === key),
  changed(source, shared) {
    if (source !== mode) return
    royal.refresh()
    manager.refresh()
    if (shared) drawPublic()
    else drawChat()
    updateScene()
  },
})
let expandedChat = false
const current = () => (mode === 'live' ? live : demo)
const worker = () => current().agents.find((a) => a.key === selected)
const byRoom = (id = roomId) => current().agents.filter((a) => a.room === id)
const byFloor = () => byRoom().filter((a) => Math.floor(a.seat / 20) === floor)
const atSeat = (i) => byFloor().find((a) => a.seat % 20 === i)
const floors = () => Math.max(1, ...byRoom().map((a) => 1 + Math.floor(a.seat / 20)))
const tabs = (scope = project) => roomTabs(mode, current().rooms, scope)
// -1 is only an inventory target. Ellis never occupies a worker seat.
const ellisTarget = { ...supervisor, seat: -1 }
const gearTarget = (i) => (i === -1 ? (manager.order().dismissed ? null : ellisTarget) : atSeat(i))
const inventory = createInventory({
  scene: () => scene,
  view: () => view,
  prepare(item) {
    leaveThrone()
    boss.close()
    if (item !== 'whip') manager.toggle(false)
    if (editing()) document.activeElement.blur()
    if (zoomed) unzoom()
    suppress()
  },
  changed() {
    updateScene()
    hint()
  },
  target: () =>
    manager.isOpen() && side
      ? { ...ellisTarget, dismissed: manager.order().dismissed }
      : paint(target() || worker()),
  lookup: gearTarget,
})
const royal = executiveOffice({
  order: () => manager.order(),
  people: () => current().agents.map(paint),
  sendTo,
  voices,
  mode: () => mode,
  roomName: (id) => {
    const r = current().rooms.find((r) => r.id === id)
    return r ? roomLabel(r) : ''
  },
  chats,
  personalities,
  inventory,
  toast,
  engineNote,
  returnToFloor: leaveThrone,
  openDesk: (a) => select(a),
})
const talk = createChatter({
  order: () => manager.order(),
  read: () => api('speech'),
  mode: () => mode,
  crew: () => current().agents,
  floor: () => byFloor().filter((a) => !paint(a).dismissed),
  portrait: () => scene?.portrait,
  changed: updateScene,
  canTalk: () =>
    !manager.isOpen() &&
    !publicOpen &&
    !royal.isOpen() &&
    !zoomed &&
    !inventory.isCamera() &&
    !inventory.isWhip() &&
    !expandedChat &&
    !$('modal').open &&
    !$('album').open &&
    !browser.isOpen(),
  jump() {
    if (view === 'first') switchView('2d')
  },
  personalities,
})
const manager = createManager({
  mode: () => mode,
  crew: () => byFloor().map(paint),
  chats,
  act: changeStaff,
  summon: throne,
  whipEllis,
  changed: () => {
    rounds.sync()
    if (manager.order().dismissed && manager.isOpen() && inventory.isWhip()) inventory.away()
    boss.refresh()
    updateScene()
  },
  portrait: () => scene?.portrait,
  voices,
  sound: inventory,
  error: (e) => showError(e),
})
const rounds = createRounds({
  source: () => mode,
  staff: () => current().agents.map(paint),
  order: () => manager.order(),
  impact(hits) {
    const visible = new Set(byFloor().map((a) => a.key))
    for (const a of hits) {
      if (a.slacking) staff.act(mode, a, 'work')
    }
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      scene?.breakImpact?.(hits.map((a) => a.key))
    const here = hits.find((a) => visible.has(a.key))
    if (!document.hidden && !inventory.isCamera() && !royal.isOpen()) {
      if (here) talk.impact(here)
      inventory.snapWhip()
      if (inventory.soundEnabled() && manager.isOpen())
        voices.speak(supervisor, 'Get back to work!', true)
    }
    if (hits.some((a) => a.slacking)) render()
    else updateScene()
  },
})
const browser = createDeskBrowser()
const boss = createOwnerDesk({
  onClose: browser.close,
  scene: () => scene,
  source: () => (mode === 'demo' ? 'Demo' : 'Live'),
  floor: () => floor,
  crew: () => byFloor().map(paint),
  order: () => manager.order(),
  inspect: (a) => select(a, true),
  summon: throne,
})
function openDesk() {
  if (boss.isOpen()) return
  if ($('modal').open) close()
  if (editing()) document.activeElement.blur()
  leaveThrone()
  if (publicOpen) leavePublic()
  if (talk.isOpen()) talk.toggle(false)
  manager.toggle(false)
  inventory.away()
  if (selected || zoomed) deselect()
  setSidebar(true)
  suppress()
  if (!boss.open()) toast('The desk is busy. Finish the current walk and try again.')
  hint()
}
function whipEllis() {
  if (manager.order().dismissed || inventory.isCamera() || royal.isOpen() || trip) return false
  if (editing()) document.activeElement.blur()
  return inventory.swing(ellisTarget)
}
function openManager(toggle = true) {
  boss.close()
  if (manager.isOpen() && side) {
    if (!toggle) return
    manager.toggle(false)
    return
  }
  const selection = selected
  leaveThrone()
  if ($('modal').open) close()
  if (publicOpen) leavePublic()
  if (talk.isOpen()) talk.toggle(false)
  inventory.away()
  if (selected || zoomed) deselect()
  setSidebar(true)
  manager.toggle(true, selection)
  inventory.prepareSound()
  suppress()
}
function changeStaff(a, verb) {
  if (!staff.act(mode, a, verb)) return false
  render()
  return true
}
function sendTo(a, text, guest = false) {
  const verb = workerOrder(text)
  if (!verb && chats.busy(mode, a)) return 'busy'
  let answer = ''
  if (
    !verb &&
    /^(?:are (?:you|u) (?:still )?(?:cuffed|handcuffed)|do you have (?:the )?(?:hand)?cuffs on)[?.!]*$/i.test(
      text
    )
  )
    answer = paint(a).cuffed ? 'Yes, the cuffs are on.' : 'No, my hands are free.'
  else if (!verb && /^(?:help|commands|what can you do)[?.!]*$/i.test(text))
    answer =
      'Try “come to my office”, “back to work”, “cuffs on”, “cuffs off”, “take a nap” or “get out”.'
  else if (paint(a).dismissed && verb !== 'rehire') {
    answer = 'I’m off the floor. Use Rehire to bring me back.'
  } else if (verb) {
    if (verb === 'come' && guest) answer = 'I’m here, boss.'
    else if (verb === 'rehire' && !paint(a).dismissed) answer = 'I’m already on the floor.'
    else if (verb === 'come') answer = throne(a) ? replies.come : 'I couldn’t reach the office door.'
    else if (changeStaff(a, verb)) answer = replies[verb]
  }
  chats.direct(mode, a, text, { answer, monitor: zoomed, activity: pc.activityFor(a) }).catch(showError)
  return verb
}
function toggleCuff() {
  const a = target() || worker()
  if (!a) return toast('Select a worker or stand by their desk first.')
  if (paint(a).dismissed) return toast('Rehire this worker first.')
  if (worker()?.key !== a.key) select(a)
  const verb = paint(a).cuffed ? 'uncuff' : 'cuff'
  sendTo(a, verb === 'cuff' ? 'Cuffs on' : 'Cuffs off')
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'message' && worker() && chats.busy(mode, worker()))
    $('composer').querySelector('[data-action=send]').disabled = !workerOrder(e.target.value)
})
function cancelTrip() {
  trip = null
  $('tripStatus').hidden = true
}
function leaveThrone() {
  if (!royal.isOpen()) {
    scene?.cancelOffice?.()
    cancelTrip()
    return
  }
  royal.close()
  scene?.leaveOffice?.()
  scene?.resize?.()
  updateScene()
}
function clearForOffice() {
  boss.close()
  if (editing()) document.activeElement.blur()
  if ($('modal').open) close()
  if (publicOpen) leavePublic()
  if (talk.isOpen()) talk.toggle(false)
  manager.toggle(false)
  inventory.away()
  if (zoomed || selected) deselect()
  suppress()
}
function throne(a) {
  if (a && paint(a).dismissed) {
    toast('Rehire this worker first.')
    return false
  }
  if (royal.isOpen()) {
    if (a) royal.open(paint(a))
    return true
  }
  if (trip) return false
  if (a && !byFloor().some((w) => w.key === a.key)) switchRoom(a.room, Math.floor(a.seat / 20))
  clearForOffice()
  if (!scene?.enterOffice?.(a ? a.seat % 20 : null)) {
    toast('Finish the current walk and try again.')
    return false
  }
  trip = { key: a?.key, mode, roomId, floor }
  $('tripStatus').hidden = false
  $('tripStatus').textContent =
    'Walking to my office' + (a ? ' with ' + a.name : '') + ' · Esc to cancel'
  if (a) changeStaff(a, 'come')
  return true
}
function officeEntered() {
  const a = trip?.key && byFloor().find((w) => w.key === trip.key)
  if (
    trip &&
    (mode !== trip.mode ||
      roomId !== trip.roomId ||
      floor !== trip.floor ||
      (trip.key && (!a || paint(a).dismissed)))
  ) {
    cancelTrip()
    scene.leaveOffice()
    return
  }
  const door = scene.officeAnchor?.()
  cancelTrip()
  clearForOffice()
  royal.open(paint(a))
  if (door && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const panel = $('executive')
    const rect = panel.getBoundingClientRect()
    const at = door.x - rect.left + 'px ' + (door.y - rect.top) + 'px'
    panel.animate(
      [{ clipPath: 'circle(16px at ' + at + ')' }, { clipPath: 'circle(150% at ' + at + ')' }],
      { duration: 460, easing: 'ease-out' }
    )
  }
  updateScene()
}
function openVoices() {
  boss.close()
  manager.toggle(false)
  if ($('modal').open) close()
  leaveThrone()
  inventory.away()
  if (publicOpen) leavePublic()
  if (zoomed || selected) deselect()
  setSidebar(true)
  talk.toggle(true)
}
const workingNow = (a) => a.live && active(a.state)
function busiest() {
  const ranked = tabs('').visible.map((r) => {
    const people = live.agents.filter((a) => a.room === r.id)
    const activeCrew = people.filter(workingNow)
    return { room: r, count: activeCrew.length, floor: Math.floor((activeCrew[0]?.seat ?? 0) / 20) }
  })
  return ranked.sort((a, b) => b.count - a.count || b.room.lastAt - a.room.lastAt)[0]
}
const roomLabel = (r) => {
  const siblings = current().rooms.filter((other) => other.provider === r.provider)
  return brand[r.provider] + ' ' + pad(siblings.findIndex((x) => x.id === r.id) + 1)
}
const showError = (e) => toast(e?.message || 'Could not complete this action.')
function toast(message) {
  clearTimeout(toastTimeout)
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimeout = setTimeout(() => ($('toast').hidden = true), 3700)
}
function modal(title, html, symbol = 'Info', wide = false) {
  const body = $('dialogBody')
  body.innerHTML =
    '<div class="modal-head">' +
    icon(symbol, 20) +
    '<h2>' +
    esc(title) +
    '</h2><div class="spacer"></div><button class="square" data-action="close" aria-label="Close">' +
    icon('X') +
    '</button></div><div class="modal-content">' +
    html +
    '</div>'
  $('modal').classList.toggle('wide', wide)
  if (!$('modal').open) $('modal').showModal()
  $('modal').scrollTop = 0
}
function close() {
  $('modal').close()
  $('dialogBody').replaceChildren()
  area = ''
}
function confirm(title, text, action, fn, back = close) {
  modal(
    title,
    '<p>' +
      esc(text) +
      '</p><div class="actions"><button id="back" class="secondary">Cancel</button><button id="confirm" class="primary">' +
      esc(action) +
      '</button></div>',
    'ShieldCheck'
  )
  $('back').onclick = back
  $('confirm').onclick = async (e) => {
    const button = e.currentTarget
    const current = () => button.isConnected
    button.disabled = true
    $('back').disabled = true
    try {
      await fn(current)
    } catch (error) {
      if (current()) close()
      showError(error)
    } finally {
      if (current()) {
        button.disabled = false
        $('back').disabled = false
      }
    }
  }
}
let loungeContent
function refreshLounge() {
  const previous = $('breakSheet')
  if (!previous || !$('modal').open || area !== 'break') return
  const next = areaView('break', { ...current(), demo: mode === 'demo', connected }).body
  if (next === loungeContent) return
  const focus = document.activeElement?.dataset
  const target = focus?.worker || focus?.breakKey
  const scroller = $('modal')
  const top = scroller.scrollTop
  previous.innerHTML = loungeContent = next
  rounds.open()
  if (target) {
    const selector = focus.worker ? '[data-worker]' : '[data-break-key]'
    Array.from(previous.querySelectorAll(selector))
      .find((b) => (b.dataset.worker || b.dataset.breakKey) === target)
      ?.focus({ preventScroll: true })
  }
  scroller.scrollTop = top
}
async function showArea(id) {
  if (!['manager', 'meeting', 'server', 'break'].includes(id)) return
  area = id
  if (mode === 'live' && connected) await refresh()
  if (area !== id) return
  const data = current(),
    isDemo = mode === 'demo'
  const analytics = id === 'manager' ? (isDemo ? demoAnalytics(data) : await api('analytics')) : null
  if (area !== id) return
  const { title, html, symbol, body } = areaView(id, {
    ...data,
    roomId,
    demo: isDemo,
    connected,
    analytics,
  })
  modal(title, html, symbol, true)
  if (id === 'break') {
    loungeContent = body
    rounds.open()
  }
}
function showHelp() {
  const controls = [
    ['WASD', 'Walk or pan the 3D overview'],
    ['Shift', 'Sprint'],
    ['Mouse', 'Click a worker or desk. Drag in first person to look around.'],
    ['Wheel', 'Zoom'],
    ['E', 'Inspect a nearby worker'],
    ['V', 'Inspect images, code edits and activity or choose a live app window'],
    ['T', 'Talk to one character'],
    ['G', 'Open public chat and announce to the crew'],
    ['H', 'Sit at your desk or stand up · click either extra desk to use it'],
    ['U', 'At your desk, open Browser & games · Esc to return'],
    ['O', 'Walk to my office · or walk through the gold door'],
    ['I', 'Walk to my office with the selected or nearest worker'],
    ['C', 'Cuff or uncuff the selected worker or guest'],
    ['M', 'Manage Ellis · send him to his desk, cuff, fire or rehire him'],
    ['Q', 'With Manager open, swing at Ellis. You can also equip the whip and click him.'],
    ['Chat', 'Say “get out”, “back to work” or “you’re fired” to a character. Rehire from Crew.'],
    ['B', 'Agent talk · replay recorded speech and see manager reports'],
    ['F', 'Switch first person and the overview'],
    ['Tab', 'Toggle the crew panel'],
    [
      'Alt+R',
      'Focus room tabs. Use arrows to move, Enter to open, Delete to close and Tab for more controls.',
    ],
    ['K', 'good job'],
    ['X', 'lock the fuck in'],
    ['1 / Q', 'Equip the whip / swing at a worker. Click a desk to aim.'],
    ['Shift+Q', 'Draft a local pep talk'],
    ['2 / 3', 'Open the camera / photo album'],
    ['R / P', 'Flip the camera / change your selfie pose'],
    ['Space', 'Take a photo or swing the equipped whip'],
    ['Esc', 'Close or return to the office'],
  ]
  modal(
    'Controls',
    '<div>' +
      controls
        .map(([k, v]) => '<div class="pair"><kbd>' + k + '</kbd><span>' + v + '</span></div>')
        .join('') +
      '</div><p>Click the floor in 2D to walk. Choose a worker before using a prompt shortcut, or stand beside their desk. Chat stays on this device. Sparkles mark replies generated by the local model. Office characters never change a running task.</p>',
    'Keyboard'
  )
}
function theme(light) {
  document.documentElement.classList.toggle('light', light)
  $('theme').innerHTML = icon(light ? 'Moon' : 'Sun', 19)
  storage.set('theme', light ? 'light' : 'dark')
}
function setSidebar(next) {
  if (!next) boss.close()
  side = next
  if (royal.isOpen()) leaveThrone()
  $('sidebar').hidden = !side
  talk.draw()
  drawPublic()
  $('toggleCrew').innerHTML = icon(side ? 'PanelRightClose' : 'PanelRightOpen', 19)
  $('toggleCrew').setAttribute('aria-expanded', String(side))
  hint()
}
function pauseReports(data) {
  for (const a of data.agents) {
    if (a.live) a.state = 'disconnected'
    a.live = a.crowned = false
    a.rank = null
  }
}
function streamState(state) {
  const wasConnected = connected
  connected = state
  if (!state && wasConnected) {
    pauseReports(live)
    if (mode === 'live') render()
  }
  $('stream').className = state ? 'on' : 'off'
  $('stream').parentNode.title = state
    ? 'Local event stream connected'
    : 'Local event stream disconnected'
  if (!state && mode === 'live') toast('Local service disconnected. Reconnecting…')
}
let scanning,
  scanTimer,
  scanFailed = false,
  initialScan = true
async function discover(jump = false) {
  if (mode !== 'live') return
  clearTimeout(scanTimer)
  if (!scanning) {
    scanning = api('discover', {})
      .then(async () => {
        scanFailed = false
        await refresh()
      })
      .catch(() => {
        scanFailed = true
        pauseReports(live)
        if (mode === 'live') render()
      })
      .finally(() => {
        scanning = null
        if (mode === 'live' && !document.hidden)
          scanTimer = setTimeout(() => discover(), zoomed ? 800 : 3000)
      })
  }
  await scanning
  if (mode !== 'live' || scanFailed) return
  if ((jump || initialScan) && !royal.isOpen() && !selected && !$('modal').open) {
    const best = busiest()
    if (best) {
      project = ''
      switchRoom(best.room.id, best.floor)
    }
  }
  initialScan = false
  talk.scan()
}
let request,
  repeat = false
async function refresh() {
  if (request) {
    repeat = true
    return request
  }
  request = (async () => {
    do {
      repeat = false
      const next = await api('snapshot')
      if (scanFailed) pauseReports(next)
      if (!ready && next.health.theme) theme(next.health.theme === 'light')
      if (ready && !initialScan && mode === 'live' && !$('modal').open) {
        const changed = next.agents.find((a) => {
          const prev = live.agents.find((b) => b.key === a.key)
          return (
            !prev || (prev.state !== a.state && ['failed', 'approval', 'completed'].includes(a.state))
          )
        })
        if (changed) toast(changed.name + ' · ' + states[changed.state])
      }
      ready = true
      live = next
      const connection = $('observerState')?.querySelector('.state')
      if (connection && next.health.observe) {
        const { message, connected } = next.health.observer
        connection.lastChild.textContent = message
        connection.style.setProperty('--dot', connected ? '#57d7a9' : '#d5a35d')
      }
      if (mode === 'live') render()
    } while (repeat)
  })()
  try {
    await request
  } catch (e) {
    streamState(false)
    showError(e)
  } finally {
    request = null
  }
}
function updateScene() {
  const order = manager.order()
  const speech = royal.isOpen()
    ? []
    : [
        ...talk.speech(!publicOpen && !expandedChat),
        ...chats.speech(mode, manager.isOpen() ? supervisor.key : selected),
      ]
  scene?.update({
    agents: byFloor().map(paint),
    order,
    gear: inventory.state(),
    speech: order.dismissed ? speech.filter((m) => m.key !== supervisor.key) : speech,
    selectedKey: selected,
    room: mode + roomId + '-' + floor,
  })
}
function hint() {
  const a = atSeat(nearest)
  $('hint').hidden =
    !a ||
    paint(a).dismissed ||
    !!trip ||
    boss.isOpen() ||
    zoomed ||
    inventory.isWhip() ||
    inventory.isCamera() ||
    (side && a.key === selected)
  if (a)
    $('hint').textContent = 'E  Inspect ' + a.name + (target()?.key === a.key ? '   ·   V  Monitor' : '')
}
function unzoom() {
  reading = null
  zoomed = false
  pc.close()
  scene?.focus(null)
  hint()
}
function drawUpdates() {
  if (!reading || !$('updates')) return
  const { updates, error } = reading
  $('updates').innerHTML =
    '<div class="eyebrow">Public updates</div>' +
    (error
      ? '<small>' + esc(error) + '</small>'
      : !updates
        ? '<small>Loading…</small>'
        : updates.length
          ? updates
              .map(
                (u) =>
                  '<p style="color:#dfe8f5;font-size:13px;overflow-wrap:anywhere;margin-bottom:7px">' +
                  esc(u.text) +
                  '</p>'
              )
              .join('')
          : '<small>No public updates among the latest 24 items.</small>') +
    '<button class="text-link" data-action="hideUpdates">Hide updates</button>'
}
async function readUpdates() {
  const request = reading
  if (
    !request ||
    request.busy ||
    document.hidden ||
    !connected ||
    !zoomed ||
    request.key !== selected ||
    mode !== 'live'
  )
    return
  request.busy = true
  try {
    const { updates } = await api('updates', { key: request.key, confirmed: true })
    if (reading === request) Object.assign(request, { updates, error: null })
  } catch {
    request.error = 'The latest turn is unavailable.'
  } finally {
    request.busy = false
    if (reading === request) drawUpdates()
  }
}
// Stay inside the open project tabs, including workers on their other floors.
function monitorWorkers(a, rooms = tabs().visible) {
  if (!a) return []
  const open = new Set(rooms.map((room) => room.id))
  const scope = a.projectKey || a.project
  const priority = (candidate) => {
    const busy = mode === 'demo' ? active(candidate.state) : workingNow(candidate)
    const nearby =
      candidate.room === a.room
        ? 2
        : scope && (candidate.projectKey || candidate.project) === scope
          ? 1
          : 0
    return (busy ? 3 : 0) + nearby
  }
  return current()
    .agents.filter((candidate) => open.has(candidate.room))
    .sort((left, right) => priority(right) - priority(left) || right.lastAt - left.lastAt)
}
function activeMonitorTarget(a, workers = monitorWorkers(a)) {
  if (!a || mode !== 'live' || !connected || scanFailed) return
  if (a.live && !['completed', 'stopped', 'failed'].includes(a.state)) return
  return workers.find(workingNow)
}
function drawMonitor(a) {
  if (!a.cap.updates) reading = null
  const rooms = tabs().visible
  const labels = new Map(rooms.map((room) => [room.id, roomLabel(room)]))
  const workers = monitorWorkers(a, rooms)
  pc.draw(
    a,
    mode === 'demo',
    connected && !scanFailed,
    reading,
    talk.updates(a.key),
    activeMonitorTarget(a, workers),
    workers.map((agent) => ({ ...agent, roomLabel: labels.get(agent.room) }))
  )
  drawUpdates()
}
function deselect() {
  if (selected) voices.stop()
  expandedChat = false
  selected = ''
  unzoom()
  $('detail').replaceChildren()
  $('detail').hidden = true
  $('listView').hidden = publicOpen
  updateScene()
}
function select(a, monitorView = false) {
  boss.close()
  manager.toggle(false)
  if (selected && selected !== a?.key) voices.stop()
  if (!a) {
    toast('This desk is open.')
    return
  }
  if ($('modal').open) close()
  leaveThrone()
  if (talk.isOpen()) talk.toggle(false)
  inventory.away()
  if (publicOpen) leavePublic()
  const changingRoom = roomId !== a.room
  if (changingRoom) project = tabs().reveal(a.room)
  if (changingRoom || floor !== Math.floor(a.seat / 20)) {
    roomId = a.room
    floor = Math.floor(a.seat / 20)
    manager.moved()
    nearest = null
  }
  if (selected !== a.key) {
    expandedChat = false
    unzoom()
    $('detail').replaceChildren()
  }
  selected = a.key
  if (!monitorView) setSidebar(true)
  render()
  if (changingRoom) scrollToRoom()
  if (monitorView) {
    zoomed = true
    scene?.focus(a.seat % 20)
    drawMonitor(a)
    if (mode === 'live') discover()
    hint()
    if (innerWidth <= 900) setSidebar(false)
  }
}
function localCallbacks() {
  return {
    impact(i, key) {
      const a = gearTarget(i)
      if (a?.key === key && inventory.isWhip()) {
        inventory.impact(i, key)
        if (key === supervisor.key) manager.hit(personalities.react(mode, supervisor))
        else {
          if (paint(a).slacking) changeStaff(a, 'work')
          talk.impact(a)
        }
        if (inventory.soundEnabled()) voices.speak({ key: '__boss' }, 'Get back to work!', true)
      }
    },
    suspended: royal.isOpen,
    officeEntered,
    officeCancelled: cancelTrip,
    visit(i, key) {
      if (offPatrol(manager.order())) return false
      talk.visit(i, key)
      return manager.visit(i, key)
    },
    managerImpact(i, key) {
      if (offPatrol(manager.order())) return
      const a = manager.impact(i, key)
      if (a) talk.impact(a)
    },
    manager() {
      if (inventory.isCamera() || manager.order().dismissed) return
      if (inventory.isWhip()) whipEllis()
      else openManager(false)
    },
    stand: () => boss.close(),
    desk(key) {
      if (inventory.isCamera()) return
      if (key === 'boss') boss.isOpen() ? browser.open() : openDesk()
      else if (key === 'ellis') openManager(false)
    },
    select(i, screen) {
      if (inventory.isCamera()) return
      if (inventory.isWhip()) {
        const a = atSeat(i)
        if (a) inventory.swing(a)
        else toast('Choose an occupied desk.')
        return
      }
      select(atSeat(i), screen)
    },
    nearest(i) {
      nearest = i
      hint()
    },
    area(id) {
      if (inventory.isCamera()) return
      showArea(id).catch(showError)
    },
    blocked: () =>
      browser.isOpen() || royal.isOpen() || $('modal').open || $('album').open || editing() || zoomed,
    error(message) {
      toast(message)
      if (view !== '2d') switchView('2d')
    },
  }
}
async function switchView(next) {
  boss.close()
  leaveThrone()
  inventory.changeView()
  const version = ++sceneVersion
  if (view !== 'first') viewBeforeFirst = view
  unzoom()
  nearest = null
  hint()
  suppressed = true
  $('welcome').hidden = true
  const prev = view
  view = next
  for (const btn of all('[data-view]')) btn.classList.toggle('active', btn.dataset.view === next)
  if (prev !== '2d' && next !== '2d' && scene) {
    scene.setMode(next)
    inventory.viewReady()
    return
  }
  scene?.dispose()
  scene = null
  const cv = $('studio'),
    canvas = cv.cloneNode(false)
  cv.replaceWith(canvas)
  try {
    const create = next === '2d' ? create2D : (await import('./view3d.js')).create3D
    if (version !== sceneVersion) return
    scene = create(canvas, localCallbacks())
    scene.setMode?.(next)
    inventory.viewReady()
    // A renderer change also changes how existing chat and crew photos look.
    render()
  } catch (e) {
    if (next !== '2d') {
      toast('Unable to load WebGL. Returning to 2D.')
      await switchView('2d')
    } else throw e
  }
}
function switchRoom(room, index = 0) {
  boss.close()
  nearest = null
  hint()
  deselect()
  leaveThrone()
  project = tabs().reveal(room)
  roomId = room
  floor = index
  manager.moved()
  talk.moved()
  $('search').value = ''
  $('filter').value = ''
  render()
  scrollToRoom()
}
function scrollToRoom() {
  const active = $('rooms').querySelector('.active')
  if (!active) return
  const reveal = () => active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  reveal()
  // The picker and Summon button may acquire space after the measurement.
  requestAnimationFrame(() => {
    if (active.isConnected && active.classList.contains('active')) reveal()
  })
}
function switchMode(next) {
  leaveThrone()
  if (mode === next) {
    if (next === 'live') {
      if (innerWidth > 900) setSidebar(true)
      discover(true)
    }
    return
  }
  clearTimeout(scanTimer)
  close()
  clearTimeout(toastTimeout)
  $('toast').hidden = true
  $('toast').textContent = ''
  inventory.away()
  manager.toggle(false)
  voices.stop()
  chats.leave(mode)
  publicOpen = false
  roomOnly = false
  $('publicInput').value = ''
  $('publicLog').replaceChildren()
  delete $('publicLog').dataset.last
  talk.toggle(false)
  mode = next
  talk.reset()
  project = ''
  suppressed = false
  switchRoom(tabs().visible[0]?.id || '')
  if (innerWidth > 900) setSidebar(true)
  if (next === 'live') discover(true)
}
function focusRoom(id = roomId, closeButton = false) {
  const button = [...$('rooms').querySelectorAll('[data-room]')].find((el) => el.dataset.room === id)
  const target =
    (closeButton && button?.parentElement.querySelector('.room-close')) ||
    button ||
    $('rooms').querySelector('.active')
  target?.focus()
}
function closeRoom(id, keyboard) {
  const neighbor = tabs().hide(id)
  if (!neighbor) return
  if (roomId === id) switchRoom(neighbor)
  else renderTabs()
  if (keyboard) focusRoom(neighbor)
  else if (roomId !== neighbor) scrollToRoom()
}
function summonRooms() {
  const { closed } = tabs()
  if (closed.length) modal('Summon closed tabs', summonList(closed, roomLabel), 'History')
}
function summonAll() {
  close()
  tabs().revealAll()
  project = ''
  render()
  focusRoom()
}
let lastTabHTML
function renderTabs() {
  const view = tabs()
  const { projects, visible, closed, canClose } = view
  project = view.project
  const options =
    '<option value="">All projects</option>' +
    [...projects]
      .map(([id, name]) => '<option value="' + esc(id) + '">' + esc(name) + '</option>')
      .join('')
  if ($('projects').innerHTML !== options) $('projects').innerHTML = options
  $('projects').value = project
  if (!visible.some((r) => r.id === roomId)) {
    roomId = visible[0]?.id || ''
    floor = 0
  }
  const summon = $('summonRooms')
  summon.hidden = !closed.length
  summon.lastElementChild.textContent = closed.length
  summon.setAttribute('aria-label', 'Summon closed tabs (' + closed.length + ')')
  const label = visible
    .map((r) => {
      const crew = byRoom(r.id)
      const working = crew.filter(workingNow).length
      const details = mode === 'live' ? working + ' working / ' + crew.length + ' total · ' : ''
      const title = esc(r.project + ' · ' + details + r.session)
      const name = esc(roomLabel(r))
      const crown = crew.some((a) => a.crowned)
        ? '<span class="room-crown" title="Activity leader">' + icon('Crown', 15) + '</span>'
        : ''
      const count = (mode === 'live' ? working + ' / ' : '') + crew.length
      const state = roomId === r.id ? 'class="room active" aria-current="true"' : 'class="room"'
      const button =
        `<button data-room="${esc(r.id)}" ${state} title="${title}">` +
        mark(r.provider) +
        name +
        crown +
        '<span class="count">' +
        count +
        '</span></button>'
      if (!canClose) return button
      return (
        '<span class="room-tab">' +
        button +
        `<button class="room-close" data-close-room="${esc(r.id)}" aria-label="Close ${name} tab" ` +
        'title="Close tab · Activity continues in the background">' +
        icon('X', 15) +
        '</button></span>'
      )
    })
    .join('')
  const tabHTML =
    label ||
    (closed.length
      ? '<button class="room active" data-action="summonRooms">All tabs closed</button>'
      : '<button class="room active" data-action="office">' + icon('Building2') + 'Main office</button>')
  if (lastTabHTML !== tabHTML) {
    const focused = $('rooms').querySelector(':focus-visible')?.dataset
    $('rooms').innerHTML = lastTabHTML = tabHTML
    if (focused) focusRoom(focused.room || focused.closeRoom, !!focused.closeRoom)
  }
  const picker = visible
    .map(
      (r) =>
        '<option value="' +
        esc(r.id) +
        '">' +
        esc(roomLabel(r) + ' · ' + r.project + ' · ' + r.session.slice(-6)) +
        '</option>'
    )
    .join('')
  if ($('chooseRoom').innerHTML !== picker) $('chooseRoom').innerHTML = picker
  $('chooseRoom').value = roomId
  const max = floors()
  floor = clampFloor(floor, max)
  $('floor').innerHTML =
    max > 1
      ? '<button class="square" data-action="prev" aria-label="Previous floor" ' +
        (floor === 0 ? 'disabled' : '') +
        '>' +
        icon('ChevronLeft') +
        '</button>F' +
        pad(floor + 1) +
        ' / ' +
        pad(max) +
        '<button class="square" data-action="next" aria-label="Next floor" ' +
        (floor + 1 >= max ? 'disabled' : '') +
        '>' +
        icon('ChevronRight') +
        '</button>'
      : '<span>FLOOR 01</span>'
}
const clampFloor = (i, n) => Math.max(0, Math.min(i, n - 1))
function renderRoster() {
  const people = byRoom()
      .map(paint)
      .sort((a, b) => Number(!!b.live) - Number(!!a.live) || a.seat - b.seat),
    query = $('search').value.trim().toLowerCase(),
    filter = $('filter').value
  const crew = people.filter(
    (a) =>
      [a.name, a.role, a.department, a.id].some((x) => x?.toLowerCase().includes(query)) &&
      (filter === '' ||
        filter === a.state ||
        (filter === 'active' && active(a.state)) ||
        (filter === 'blocked' && blocked(a.state)) ||
        (filter === 'rest' && resting(a.state)))
  )
  $('filter').parentElement.classList.toggle('active', !!filter)
  $('crewCount').textContent = people.length
  let html = crew
    .map(
      (a) =>
        '<button class="crew" data-worker="' +
        esc(a.key) +
        '" title="' +
        esc(a.role + ' · ' + a.name + ' · ' + a.id.slice(-8)) +
        '">' +
        avatar(a, scene?.portrait) +
        '<div><b>' +
        (a.crowned ? icon('Crown', 15) : '') +
        esc(a.name) +
        '</b>' +
        (a.dismissed
          ? '<small class="local-state">Off floor · Rehire</small>'
          : status(a.state) +
            (a.cuffed || a.slacking
              ? '<small class="local-state">' +
                (a.cuffed ? 'Cuffed ' : '') +
                (a.slacking ? 'Dozing' : '') +
                '</small>'
              : '')) +
        (mode === 'live'
          ? '<span class="last-signal">' +
            esc(
              a.tool
                ? (['PreToolUse', 'BeforeTool'].includes(a.kind) ? '' : 'Last ') + a.tool
                : 'Last report'
            ) +
            ' · ' +
            duration(Math.max(0, Date.now() - a.lastAt)) +
            ' ago</span>'
          : '') +
        '</div><span class="mono">' +
        (floors() > 1 ? 'F' + (Math.floor(a.seat / 20) + 1) + ' · ' : '') +
        pad((a.seat % 20) + 1) +
        '</span></button>'
    )
    .join('')
  if (!crew.length)
    html =
      '<div class="empty"><div class="pic">' +
      icon(people.length ? 'Search' : 'Users', 28) +
      '</div><b>' +
      (people.length ? 'No matches' : 'No workers yet') +
      '</b>' +
      (people.length
        ? '<p>Try another name or state.</p><button class="text-link" data-action="clear">Clear filters</button>'
        : '<p>Live checks for local sessions every 3 seconds.</p><button class="text-link" data-action="setup">Connection options ' +
          icon('ArrowRight', 15) +
          '</button>') +
      '</div>'
  if ($('roster').innerHTML !== html) $('roster').innerHTML = html
  const seats = byFloor().filter((a) => !paint(a).dismissed)
  $('summary').innerHTML =
    '<div class="row"><span>Desks in use</span><b>' +
    seats.length +
    ' / 20</b></div><div class="meter">' +
    Array.from(
      { length: 20 },
      (_, i) =>
        '<i style="background:' +
        (colors[seats.find((a) => a.seat % 20 === i)?.state] || 'var(--line)') +
        '"></i>'
    ).join('') +
    '</div>'
}
function renderDetails(a) {
  if (!$('facts')) {
    $('detail').innerHTML =
      '<div class="titlebar"><button data-action="back">' +
      icon('ArrowLeft', 16) +
      'Crew</button><div class="spacer"></div><button class="square" data-action="edit" aria-label="Edit worker" title="Edit worker">' +
      icon('Pencil', 16) +
      '</button><button class="square" data-action="sidebar" aria-label="Close crew">' +
      icon('PanelRightClose') +
      '</button></div><div id="facts" class="scroll"></div><div id="composer"></div>'
  }
  $('listView').hidden = true
  $('detail').hidden = false
  const scroll = $('facts').scrollTop
  const expanded = $('facts').querySelector('details')?.open
  const content = facts(paint(a), byRoom(), scene?.portrait)
  if ($('facts').dataset.last !== content) {
    $('facts').innerHTML = content
    $('facts').dataset.last = content
    const children = $('facts').querySelector('details')
    if (children && expanded) children.open = true
    $('facts').scrollTop = scroll
  }
  const markup = composer(a, mode === 'demo')
  if ($('composer').dataset.last !== markup) {
    const draft = $('message')?.value || '',
      focused = document.activeElement === $('message')
    $('composer').innerHTML = markup
    $('composer').dataset.last = markup
    $('message').value = draft
    drawChat()
    if (focused) $('message').focus()
  } else if ($('chatLog').dataset.portrait !== portraitKey(a, scene?.portrait)) {
    const top = $('chatLog').scrollTop
    drawChat()
    $('chatLog').scrollTop = top
  }
  if (zoomed) drawMonitor(a)
}
function render() {
  const a = worker()
  if (selected && !a) deselect()
  if (a) {
    if (project && !tabs().visible.some((r) => r.id === a.room)) project = tabs().reveal(a.room)
    floor = Math.floor(a.seat / 20)
    roomId = a.room
  }
  renderTabs()
  renderRoster()
  boss.refresh()
  royal.refresh()
  manager.refresh()
  rounds.sync()
  refreshLounge()
  talk.draw()
  drawBoard()
  if (a) renderDetails(a)
  drawPublic()
  $('modeNotice').hidden = mode !== 'demo'
  $('welcome').hidden = !(ready && mode === 'live' && !live.rooms.length && !suppressed)
  if (scanFailed || live.health.discovery?.errors?.length) {
    $('scanTitle').textContent = 'Couldn’t read all sessions'
    $('scanCaption').textContent =
      'Check access to your local session files. Live will retry automatically.'
  } else if (live.health.discovery?.at) {
    $('scanTitle').textContent = 'No recent activity yet'
    $('scanCaption').textContent =
      'Live checks Claude Code, Codex and Gemini CLI on this Mac. Sessions without local records can use hooks.'
  }
  for (const el of all('#modes [data-mode]')) el.classList.toggle('active', el.dataset.mode === mode)
  updateScene()
  hint()
}
function drawBoard() {
  const show = mode === 'live'
  $('liveBoard').hidden = $('leaderboard').hidden = !show
  if (!show) return
  const count = live.agents.filter(workingNow).length
  const report = live.health.discovery?.at
  $('liveBoard').lastElementChild.textContent =
    connected && !scanFailed && report ? count + ' working' : 'Leaderboard'
  $('liveBoard').title =
    'Open leaderboard' + (report ? ' · Last scan ' + new Date(report).toLocaleTimeString() : '')
  for (const id of ['leaderboard', 'fullBoard']) {
    const target = $(id)
    if (!target) continue
    const html = leaderboard(live, id === 'fullBoard', connected && !scanFailed)
    if (target.dataset.last !== html) {
      target.innerHTML = html
      target.dataset.last = html
    }
  }
}
function target() {
  return (side || zoomed ? worker() : null) || atSeat(nearest)
}
function movePC(step) {
  const crew = byRoom().sort((a, b) => a.seat - b.seat)
  const pos = crew.findIndex((a) => a.key === selected)
  if (pos < 0 || crew.length < 2) return
  switchMonitor(crew[(pos + step + crew.length) % crew.length])
}
function switchMonitor(next) {
  if (!zoomed || !next) return
  const big = $('monitor').classList.contains('pc-big')
  const snapshots = $('pcSnapshots')?.classList.contains('active')
  const fromHistory = document.activeElement === $('pcWatchActive')
  select(next, true)
  if (snapshots) pc.tab('snapshots')
  $('monitor').classList.toggle('pc-big', big)
  if (fromHistory) $('monitor').querySelector('[data-pctab].active')?.focus({ preventScroll: true })
}
const stamp = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
function engineNote(el) {
  const engine = chats.engine()
  el.textContent = (engine ? 'Local AI · ' + engine : 'Scripted replies') + ' · Never sent to agents'
  el.title = engine
    ? 'Generated on this Mac. Activity and rank questions use reported data. A scripted character can fill in if the model is unavailable.'
    : 'On-device AI is unavailable here. Characters use local scripted replies.'
}
const replyMark = (m) =>
  m.generated
    ? '<span class="reply-mark" title="Generated on this Mac" aria-label="Generated on this Mac">' +
      icon('Sparkles', 12) +
      '</span>'
    : ''
function publicLine(m, speaker) {
  const time = '<time>' + esc(stamp.format(m.at)) + '</time>'
  if (m.from === 'you')
    return (
      '<article class="public-post"><div>' +
      icon('Megaphone', 14) +
      '<b>You · ' +
      esc(m.label) +
      ' (' +
      m.total +
      ')</b>' +
      time +
      '</div><p>' +
      esc(m.text) +
      '</p></article>'
    )
  const room = current().rooms.find((r) => r.id === m.room)
  const host = room ? roomLabel(room) : 'Former room'
  return (
    '<article class="public-reply">' +
    avatar(speaker, scene?.portrait) +
    '<div><div class="speaker-line"><button title="Show this reply at their desk" data-replay="' +
    m.id +
    '">' +
    esc(speaker.name) +
    '</button>' +
    replyMark(m) +
    time +
    '</div><small>' +
    esc(host) +
    ' · ' +
    (speaker.seat >= 20 ? 'F' + (1 + Math.floor(speaker.seat / 20)) + ' · ' : '') +
    'Desk ' +
    pad((speaker.seat % 20) + 1) +
    '</small><p>' +
    esc(m.text) +
    '</p></div></article>'
  )
}
function drawPublic(force = false) {
  const c = chats.channel(mode)
  const shown = publicOpen && side
  if (shown) c.unread = 0
  $('unread').hidden = !c.unread
  $('unread').textContent = String(c.unread)
  $('openPublic').classList.toggle('active', shown)
  $('openPublic').setAttribute('aria-expanded', String(shown))
  $('sidebar').classList.toggle('public', publicOpen)
  $('publicView').hidden = !publicOpen
  if (!publicOpen) return
  $('listView').hidden = true
  $('detail').hidden = true
  const room = current().rooms.find((r) => r.id === roomId)
  const all = current().agents.filter((a) => !paint(a).dismissed).length,
    here = byRoom().filter((a) => !paint(a).dismissed).length
  $('allRooms').lastElementChild.textContent = all
  $('roomOnly').lastElementChild.textContent = here
  for (const [id, active] of [
    ['allRooms', !roomOnly],
    ['roomOnly', roomOnly],
  ]) {
    $(id).classList.toggle('active', active)
    $(id).setAttribute('aria-pressed', String(active))
  }
  const count = roomOnly ? here : all
  const audience = roomOnly && room ? roomLabel(room) : 'All rooms'
  $('audience').textContent = audience + ' · ' + count + ' character' + (count === 1 ? '' : 's')
  $('postPublic').disabled = $('publicInput').disabled = !count
  $('clearPublic').disabled = !c.messages.length && !$('publicInput').value
  engineNote($('publicEngine'))
  const log = $('publicLog')
  const messages = c.messages.filter((m) => !roomOnly || !m.scope || m.scope === roomId)
  // Match current clothing by worker key. Keep the message snapshot for
  // speakers who have left, even if someone else now occupies their desk.
  const crew = new Map(current().agents.map((a) => [a.key, a]))
  const speakers = messages.map((m) => (m.from === 'worker' ? (crew.get(m.key) ?? m) : null))
  const updateKey = [
    mode,
    roomOnly ? roomId : '*',
    messages.at(-1)?.id || 0,
    !!count,
    ...speakers.map((a) => a && a.name + ':' + a.seat + ':' + portraitKey(a, scene?.portrait)),
  ].join('|')
  if (log.dataset.last !== updateKey) {
    const follow = force || log.scrollHeight - log.clientHeight - log.scrollTop < 48
    log.innerHTML = messages.length
      ? messages.map((m, i) => publicLine(m, speakers[i])).join('')
      : '<div class="public-empty"><div class="pic">' +
        icon('Megaphone', 26) +
        '</div><strong>' +
        (count ? 'Talk to the crew' : 'Nobody here yet') +
        '</strong><p>' +
        (count
          ? 'Make an announcement. Up to three characters will reply here and above their desks.</p><button class="secondary" data-draft="How’s everyone doing?">How’s everyone doing?</button><button class="secondary" data-draft="Pizza break! What topping do you want?">Pizza break!</button>'
          : 'Start a local session or switch to Demo to meet the crew.</p>') +
        '</div>'
    log.dataset.last = updateKey
    if (follow) log.scrollTop = log.scrollHeight
  }
  const who = !roomOnly || !c.job?.scope || c.job.scope === roomId ? c.job?.name : ''
  $('publicTyping').classList.toggle('typing', !!who)
  $('publicTyping').textContent = who ? who + ' is typing…' : ''
}
function leavePublic() {
  publicOpen = false
  $('listView').hidden = !!selected
  $('detail').hidden = !selected
  drawPublic()
  updateScene()
}
function openPublic() {
  boss.close()
  manager.toggle(false)
  leaveThrone()
  if (talk.isOpen()) talk.toggle(false)
  inventory.away()
  if ($('modal').open) close()
  if (selected || zoomed) deselect()
  publicOpen = true
  setSidebar(true)
  drawPublic(true)
  $('publicInput').focus()
}
function announce() {
  const input = $('publicInput')
  const crew = (roomOnly ? byRoom() : current().agents).filter((a) => !paint(a).dismissed)
  const text = input.value.trim()
  if (!text || !crew.length) return input.focus()
  const room = current().rooms.find((r) => r.id === roomId)
  const scope = roomOnly ? roomId : ''
  const label = roomOnly && room ? roomLabel(room) : 'All rooms'
  input.value = ''
  $('publicLog').scrollTop = $('publicLog').scrollHeight
  chats.announce(mode, text, crew, byFloor(), scope, label).catch(showError)
  input.focus()
}
function replay(id) {
  const message = chats.channel(mode).messages.find((m) => m.id === Number(id) && m.from === 'worker')
  const a = message && current().agents.find((a) => a.key === message.key)
  if (!a) return toast('This worker has left the office.')
  if (a.room !== roomId || Math.floor(a.seat / 20) !== floor) switchRoom(a.room, Math.floor(a.seat / 20))
  chats.speak(mode, a, message.text, true)
}

function drawChat() {
  const a = worker()
  if (!a || !$('chatLog')) return
  const log = $('chatLog')
  log.dataset.portrait = portraitKey(a, scene?.portrait)
  log.hidden = !expandedChat
  $('detail').classList.toggle('chatting', expandedChat)
  const toggle = $('chatSize')
  toggle.title = expandedChat ? 'Show worker details' : 'Expand chat'
  toggle.setAttribute('aria-label', toggle.title)
  toggle.innerHTML = icon(expandedChat ? 'ChevronDown' : 'ChevronUp', 16)
  const messages = chats.history(mode, a)
  engineNote($('privateEngine'))
  const pending = chats.busy(mode, a)
  $('composer').querySelector('[data-action=send]').disabled =
    !!pending && !workerOrder($('message').value)
  if (pending) messages.push({ from: 'you', text: pending })
  log.innerHTML = messages.length
    ? messages
        .map(
          (m, i) =>
            '<div class="from-' +
            m.from +
            '">' +
            (m.from === 'worker' ? avatar(a, scene?.portrait) : '') +
            '<b>' +
            (m.from === 'you'
              ? 'You'
              : '<button data-resay="' +
                i +
                '" title="Show this reply at the desk">' +
                esc(a.name) +
                '</button>') +
            (m.from === 'worker' && m.generated ? ' ' + replyMark(m) : '') +
            '</b><p>' +
            esc(m.text) +
            '</p></div>'
        )
        .join('')
    : '<div class="chat-empty"><b>Chat with ' +
      esc(a.name) +
      '</b><p><button class="secondary" data-chatask="What are you doing?">What are you doing?</button><button class="secondary" data-chatask="How’s your rank?">How’s your rank?</button><button class="secondary" data-chatask="Tell me a joke">Tell me a joke</button></p><small>Only this character sees your message. Chat clears when you quit.</small></div>'
  if (pending)
    log.insertAdjacentHTML('beforeend', '<div class="typing">' + esc(a.name) + ' is typing…</div>')
  log.scrollTop = log.scrollHeight
}
function openChat() {
  const a = target() || worker()
  if (!a) return toast('Select a worker or walk up to a desk.')
  if (a.key !== selected) select(a)
  setSidebar(true)
  expandedChat = true
  drawChat()
  $('message').focus()
}
function quick(which) {
  const a = target()
  if (!a) return toast('Select a worker or stand by their desk first.')
  select(a)
  const text = preset[which]
  $('message').value = text
}
function sayLocally(question) {
  const a = worker(),
    input = $('message')
  if (!a || !input) return
  const text = (question ?? input.value).trim()
  if (!text) return input.focus()
  if (chats.busy(mode, a) && !workerOrder(text)) return toast(a.name + ' is still replying.')
  if (!question) input.value = ''
  expandedChat = true
  sendTo(a, text)
}
function interrupt() {
  const a = worker()
  if (mode !== 'demo' || !a?.cap.interrupt) return
  confirm('Stop ' + a.name + '?', 'This changes only the demo.', 'Stop demo worker', () => {
    a.state = 'stopped'
    a.kind = 'Interrupt'
    a.lastAt = Date.now()
    a.cap.interrupt = false
    a.history.unshift({ state: a.state, kind: a.kind, at: a.lastAt })
    close()
    render()
  })
}
function edit() {
  const a = worker()
  if (!a) return
  modal('Edit ' + a.name, editForm(a, floors() * 20), 'Pencil')
  const value = (name) => $('dialogBody').querySelector('[name="' + name + '"]').value
  $('saveWorker').onclick = async (event) => {
    const button = event.currentTarget
    button.disabled = true
    const patch = {
      name: value('name').trim(),
      department: value('department').trim(),
      look: +value('look'),
      seat: +value('seat'),
      color: value('color'),
    }
    try {
      if (!patch.name || /[<>/\\]/.test(patch.name + patch.department))
        throw new Error('Enter a name and avoid brackets or slashes.')
      if (mode === 'demo') demoPatch(demo, a, patch)
      else await api('customize', { key: a.key, patch })
      if (button.isConnected) {
        close()
        unzoom()
      }
      if (mode === 'live') await refresh()
      render()
      toast('Worker updated.')
    } catch (e) {
      if (!button.isConnected) return
      button.disabled = false
      const p = document.createElement('p')
      p.className = 'problem'
      p.textContent = e.message
      $('dialogBody').querySelector('.modal-content').append(p)
    }
  }
}
const actions = {
  dismiss: suppress,
  summonRooms,
  summonAll,
  leaders: () => {
    modal('Live leaderboard', '<div id="fullBoard"></div>', 'Trophy', true)
    drawBoard()
  },
  demoSize: () => {
    if (mode !== 'demo') return
    modal(
      'Demo crew',
      '<p>Choose the size of the first demo session. This resets the simulated crew. No AI agents will start.</p><div class="actions">' +
        [1, 10, 16, 20, 25, 50]
          .map((n) => '<button class="secondary" data-count="' + n + '">' + n + '</button>')
          .join('') +
        '</div>',
      'Users'
    )
    for (const btn of all('[data-count]'))
      btn.onclick = () => {
        manager.reset('demo')
        staff.reset('demo')
        rounds.resetDemo()
        chats.clear('demo', supervisor, false)
        chats.leave('demo')
        chats.clear('demo')
        talk.reset()
        personalities.clear('demo')
        for (const a of demo.agents) chats.clear('demo', a, false)
        $('publicInput').value = ''
        demo = demoOffice(Number(btn.dataset.count))
        project = ''
        demoStep = 0
        close()
        switchRoom(tabs().visible[0]?.id || '')
      }
  },
  setup: () => {
    area = ''
    return setup()
  },
  sidebar: () => setSidebar(!side),
  throne: () => throne(),
  summon: () => throne(worker()),
  cuff: toggleCuff,
  rehire: () => sendTo(worker(), 'Rehire'),
  manage: openManager,
  yourDesk: openDesk,
  browse: () => {
    if (boss.isOpen()) browser.open()
  },
  stand: () => {
    boss.close()
    hint()
  },
  volume: () => {
    voices.toggle()
    speakerIcon()
    toast(voices.enabled() ? 'Character voices on' : 'Character voices muted')
  },
  voices: openVoices,
  leaveVoices: () => talk.toggle(false),
  publicChat: openPublic,
  leavePublic,
  announce,
  allRooms: () => {
    roomOnly = false
    drawPublic(true)
    $('publicInput').focus()
  },
  roomOnly: () => {
    roomOnly = true
    drawPublic(true)
    $('publicInput').focus()
  },
  clearPublic: () => {
    $('publicInput').value = ''
    chats.clear(mode)
    $('publicInput').focus()
  },
  back: deselect,
  office: () => {
    boss.close()
    manager.toggle(false)
    leaveThrone()
    if (talk.isOpen()) talk.toggle(false)
    if (publicOpen) leavePublic()
    suppress()
    deselect()
    scene.zoom(0)
  },
  close,
  help: showHelp,
  theme: () => {
    const light = !document.documentElement.classList.contains('light')
    theme(light)
    if (mode === 'live') return api('theme', { theme: light ? 'light' : 'dark' })
  },
  updates: () => {
    reading = { key: selected }
    drawUpdates()
    return readUpdates()
  },
  hideUpdates: () => {
    reading = null
    drawMonitor(worker())
  },
  in: () => inventory.zoomBy(1),
  out: () => inventory.zoomBy(-1),
  reset: () => inventory.zoomBy(0),
  edit,
  send: sayLocally,
  openChat,
  chatSize: () => {
    expandedChat = !expandedChat
    drawChat()
  },
  clearChat: () => {
    if (!worker()) return
    voices.stop()
    chats.clear(mode, worker())
    $('message').value = ''
    drawChat()
  },
  pcPrev: () => movePC(-1),
  pcNext: () => movePC(1),
  pcWatchActive: () => switchMonitor(activeMonitorTarget(worker())),
  pcSize: () => $('monitor').classList.toggle('pc-big'),
  pcFollow: () => pc.toggleFollow(),
  prev: () => switchRoom(roomId, floor - 1),
  next: () => switchRoom(roomId, floor + 1),
  unfocus: unzoom,
  monitor: () => select(worker(), true),
  interrupt,
  clear: () => {
    $('search').value = ''
    $('filter').value = ''
    renderRoster()
  },
}
function suppress() {
  suppressed = true
  $('welcome').hidden = true
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button')
  if (!btn || btn.disabled) return
  const d = btn.dataset
  try {
    if (d.mode) switchMode(d.mode)
    if (d.view) await switchView(d.view)
    if (d.guestIssue) {
      const a = current().agents.find((a) => a.key === d.guestIssue)
      if (a) throne(a)
    }
    if (d.room) {
      close()
      switchRoom(d.room)
    }
    if (d.closeRoom) closeRoom(d.closeRoom, e.detail === 0)
    if (d.summonRoom) {
      close()
      if (current().rooms.some((r) => r.id === d.summonRoom)) {
        switchRoom(d.summonRoom)
        focusRoom()
      } else toast('This room is no longer available.')
    }
    if (d.worker) select(current().agents.find((a) => a.key === d.worker))
    if (d.area) await showArea(d.area)
    if (d.chatask) sayLocally(d.chatask)
    if (d.draft) {
      $('publicInput').value = d.draft
      $('publicInput').focus()
      drawPublic()
    }
    if (d.replay) replay(d.replay)
    if (d.resay && worker()) {
      const m = chats.history(mode, worker())[Number(d.resay)]
      if (m?.from === 'worker') {
        if (zoomed) unzoom()
        chats.speak(mode, worker(), m.text, false)
      }
    }
    if (d.pctab) pc.tab(d.pctab)
    if (d.quick === 'whip') inventory.swing(worker())
    else if (d.quick) quick(d.quick)
    if (d.action) await actions[d.action]?.()
  } catch (e) {
    showError(e)
  }
})
$('modal').addEventListener('cancel', (e) => {
  e.preventDefault()
  close()
})
$('modal').addEventListener('click', (e) => {
  if (e.target === $('modal')) close()
})
$('projects').onchange = (e) => {
  project = e.target.value
  switchRoom(tabs().visible[0]?.id || '')
  e.target.blur()
}
$('chooseRoom').onchange = (e) => {
  switchRoom(e.target.value)
  e.target.blur()
}
$('monitor').addEventListener('keydown', (e) => {
  if (e.target.id === 'pcAgentSelect') e.stopPropagation()
})
$('monitor').addEventListener('change', (e) => {
  if (!zoomed || e.target.id !== 'pcAgentSelect' || e.target.value === selected) return
  // An agent may have left the project while the native menu was open.
  const next = monitorWorkers(worker()).find((candidate) => candidate.key === e.target.value)
  if (next) switchMonitor(next)
  else {
    e.target.value = selected
    toast('This worker is no longer in the open tabs.')
  }
})
$('roomsbar').addEventListener('keydown', (e) => {
  if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') {
    // Let the browser move focus and activate buttons without triggering game controls.
    e.stopPropagation()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName !== 'BUTTON') return
  const id = e.target.dataset.room || e.target.dataset.closeRoom
  if (e.key === 'Escape') e.target.blur()
  else if (id && ['Delete', 'Backspace'].includes(e.key)) {
    if (!e.repeat) closeRoom(id, true)
  } else if (id && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    const rooms = tabs().visible
    const i = rooms.findIndex((r) => r.id === id)
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: rooms.length - 1 }
    focusRoom(rooms[(next[e.key] + rooms.length) % rooms.length].id)
  } else {
    if (e.key.length === 1) e.target.blur()
    return
  }
  e.preventDefault()
  e.stopPropagation()
})
$('rooms').addEventListener(
  'wheel',
  (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && $('rooms').scrollWidth > $('rooms').clientWidth) {
      e.preventDefault()
      $('rooms').scrollLeft += e.deltaY
    }
  },
  { passive: false }
)
$('publicInput').oninput = () => drawPublic()
$('search').oninput = renderRoster
$('filter').onchange = (e) => {
  renderRoster()
  e.target.blur()
}
window.addEventListener('keydown', (e) => {
  if (browser.isOpen() || $('modal').open || $('album').open) return
  if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyR' && !editing()) {
    e.preventDefault()
    focusRoom()
    return
  }
  if (royal.isOpen()) {
    if (e.key === 'Escape') {
      if (editing()) document.activeElement.blur()
      else leaveThrone()
      return
    }
    if (editing() || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return
    const k = e.key.toLowerCase()
    if (k === 'o') leaveThrone()
    else if (k === 'c') royal.cuff()
    else if (k === 'm') openManager()
    else if (k === '2') royal.snap()
    else if (k === '3') inventory.key(k)
    else if (k === 'b') openVoices()
    else if (k === 'g') {
      e.preventDefault()
      openPublic()
    } else if (k === 't' && !$('guestChat').hidden) {
      e.preventDefault()
      $('guestText').focus()
    }
    return
  }
  if (e.key === 'Escape') {
    if (editing()) document.activeElement.blur()
    else if (scene?.cancelOffice?.()) return
    else if (inventory.key('Escape')) return
    else if (boss.isOpen()) actions.stand()
    else if (manager.isOpen()) manager.toggle(false)
    else if (publicOpen && side) leavePublic()
    else if (talk.isOpen()) talk.toggle(false)
    else if (zoomed) unzoom()
    else if (selected) deselect()
    else if (!$('welcome').hidden) suppress()
    else setSidebar(false)
    return
  }
  if (editing()) {
    if (
      (e.target === $('message') || e.target === $('publicInput')) &&
      !e.isComposing &&
      !e.shiftKey &&
      e.key === 'Enter'
    ) {
      e.preventDefault()
      if (!e.repeat) e.target === $('publicInput') ? announce() : sayLocally()
    }
    return
  }
  if (e.repeat && e.key === ' ' && (inventory.isWhip() || inventory.isCamera())) e.preventDefault()
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
  const key = e.key.toLowerCase()
  if (e.shiftKey && key === 'q' && !inventory.isCamera()) {
    quick('whip')
    return
  }
  if (key === 'q' && manager.isOpen() && side) {
    e.preventDefault()
    if (manager.order().dismissed) toast('Ellis is off the floor. Rehire him first.')
    else whipEllis()
    return
  }
  if (inventory.key(key)) {
    e.preventDefault()
    return
  }
  if (inventory.isCamera() && key !== 'f') return
  if (['w', 'a', 's', 'd', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
    boss.close()
    suppress()
  }
  if (key === 'u' && boss.isOpen()) {
    e.preventDefault()
    browser.open()
    return
  }
  if (key === 'h') boss.isOpen() ? actions.stand() : openDesk()
  if (key === 'tab') {
    e.preventDefault()
    setSidebar(!side)
  }
  if (key === 'f') switchView(view === 'first' ? viewBeforeFirst : 'first')
  if (key === 'i') throne((manager.isOpen() && side ? manager.current() : target()) || worker())
  if (key === 'c') {
    if (!manager.isOpen() || !side) toggleCuff()
    else if (manager.current()) manager.cuff()
    else manager.self(manager.order().cuffed ? 'uncuff' : 'cuff')
  }
  if (key === 'm') {
    e.preventDefault()
    openManager()
  }
  if (key === 'o') throne()
  if (key === 'b') openVoices()
  if (key === 'g') {
    e.preventDefault()
    openPublic()
  }
  if (key === 't') {
    e.preventDefault()
    openChat()
  }
  if (key === 'v') zoomed ? unzoom() : select(target(), true)
  if (key === 'e') {
    const a = atSeat(nearest) || worker()
    if (a) select(a)
    else toast('Walk closer to an occupied desk.')
  }
  if (['k', 'x'].includes(key)) quick({ k: 'praise', x: 'lock' }[key])
  if (key === '?') showHelp()
})
async function boot() {
  $('rooms').setAttribute('role', 'group')
  $('rooms').setAttribute('aria-label', 'Room tabs')
  $('rooms').setAttribute('aria-keyshortcuts', 'Alt+R')
  $('floor').insertAdjacentHTML(
    'beforebegin',
    '<button id="summonRooms" data-action="summonRooms" title="Summon closed tabs" ' +
      'aria-haspopup="dialog" hidden>' +
      icon('History', 16) +
      '<span>Summon</span><b></b></button>'
  )
  speakerIcon()
  for (const el of all('[data-icon]')) el.innerHTML = icon(el.dataset.icon)
  $('filter').insertAdjacentHTML(
    'beforeend',
    Object.entries(states)
      .map(([s, name]) => '<option value="' + s + '">' + name + '</option>')
      .join('')
  )
  theme(storage.get('theme') === 'light')
  setSidebar(side)
  chats.ready.then(() => {
    drawChat()
    drawPublic()
    royal.refresh()
  })
  setup = wizard({ modal, refresh, close, confirm, toast })
  await Promise.all([
    document.fonts.load('500 12px "HQ Mono"'),
    document.fonts.load('700 14px "DM Sans"'),
  ]).catch(() => {})
  await switchView('2d')
  suppressed = false
  new ResizeObserver(() => scene?.resize()).observe($('viewport'))
  const measureTabs = () => {
    const tabWidth = [...$('rooms').children].reduce((n, b) => n + b.offsetWidth + 7, 0) - 7
    const available = $('rooms').clientWidth + ($('roomPicker').hidden ? 0 : 38)
    $('roomPicker').hidden = tabWidth <= available
  }
  new ResizeObserver(measureTabs).observe($('rooms'))
  new MutationObserver(measureTabs).observe($('rooms'), { childList: true })
  render()
  watch(refresh, streamState)
  discover()
  document.addEventListener('visibilitychange', () => {
    clearTimeout(scanTimer)
    if (!document.hidden) discover()
  })
  setInterval(readUpdates, 8000)
  setInterval(() => {
    const a = worker()
    if (a && $('elapsed') && (active(a.state) || ['approval', 'waiting'].includes(a.state)))
      $('elapsed').textContent = duration(Date.now() - a.startedAt)
  }, 1000)
  setInterval(() => {
    if (mode === 'demo' && !document.hidden) {
      tickDemo(demo, demoStep++)
      if (demoStep % 6 === 3 && !royal.isOpen() && !trip) {
        const crew = byFloor()
          .map(paint)
          .filter(
            (a) =>
              !a.dismissed &&
              !a.cuffed &&
              !a.slacking &&
              a.key !== selected &&
              !blocked(a.state) &&
              !resting(a.state)
          )
        if (crew.length) staff.act(mode, crew[Math.floor(demoStep / 6) % crew.length], 'sleep')
      }
      render()
    }
  }, 4500)
}
boot().catch(showError)
