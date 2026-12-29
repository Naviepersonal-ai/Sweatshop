import { drawMia } from './companion2d.js'
import { avatar } from './sprites.js'
import { active, blocked, esc, icon, pad, status } from './format.js'
import { supervisor, duty } from './patrol.js'

const $ = (id) => document.getElementById(id)
const owner = { key: '__boss', name: 'You', look: 0, color: '#387687', manager: true, state: 'manager' }

// This panel only projects existing floor data. Neither additional desk has a
// provider seat, an activity count or a place in the leaderboard.
export function createOwnerDesk({
  companion,
  scene,
  source,
  floor,
  crew,
  order,
  inspect,
  summon,
  onClose,
}) {
  const pane = $('bossView')
  pane.innerHTML =
    '<div class="titlebar"><button data-action="stand">' +
    icon('ArrowLeft', 16) +
    'Crew</button><div class="spacer"></div><button data-action="stand" class="secondary">Stand up <kbd>H</kbd></button></div>' +
    '<div id="bossHeader">' +
    avatar(owner) +
    '<div><h2>Your desk</h2><small id="bossFloor"></small></div>' +
    icon('Crown', 21) +
    '</div>' +
    '<button id="browseDesk" data-action="browse" aria-keyshortcuts="U">' +
    icon('Globe', 17) +
    'Browser &amp; games<kbd>U</kbd></button>' +
    '<div class="bossActions"><button data-action="throne">' +
    icon('DoorOpen', 15) +
    'My office</button><button data-action="publicChat">' +
    icon('Megaphone', 15) +
    'Announce</button></div>' +
    '<button id="bossManager" data-action="manage"></button>' +
    '<button id="miaDesk" data-action="mia" title="Call Mia or send her home (J)"><canvas width="72" height="72" aria-hidden="true"></canvas><span><b>Mia</b><small>Girlfriend</small></span><span id="miaState"></span><kbd>J</kbd></button>' +
    '<div id="deskNumbers"></div>' +
    '<div class="deskHeading"><b>Floor monitors</b><button data-area="manager">' +
    icon('ChartNoAxesColumn', 15) +
    'Reports</button></div>' +
    '<div id="deskCrew" class="scroll"></div>'
  const avatarCanvas = $('miaDesk').querySelector('canvas')
  drawMia(avatarCanvas.getContext('2d'), 36, 95, 0, false, 1, 3.6)
  const isOpen = () => !pane.hidden
  function refresh() {
    if (!isOpen()) return
    const people = crew().sort(
      (a, b) => Number(blocked(b.state)) - Number(blocked(a.state)) || a.seat - b.seat
    )
    const render = (id, markup) => {
      const el = $(id)
      if (el.dataset.last === markup) return
      el.dataset.last = markup
      el.innerHTML = markup
    }
    $('bossFloor').textContent = source() + ' · Floor ' + pad(floor() + 1)
    $('miaDesk').setAttribute('aria-pressed', String(companion()))
    $('miaState').textContent = companion() ? 'Following' : 'Call Mia'
    const work = order()
    render(
      'bossManager',
      avatar(supervisor, scene()?.portrait) +
        '<span><b>Ellis</b><small>' +
        esc(duty(work)) +
        '</small></span><span>' +
        (work.dismissed ? 'Manage' : 'Talk') +
        icon('ChevronRight', 15) +
        '</span>'
    )
    const count = (n, name) => '<div><b>' + n + '</b><small>' + name + '</small></div>'
    render(
      'deskNumbers',
      count(people.filter((a) => active(a.state)).length, 'Working') +
        count(people.filter((a) => blocked(a.state)).length, 'Blocked') +
        count(people.filter((a) => !a.dismissed).length + ' / 20', 'On floor')
    )
    const row = (a) => {
      const key = esc(a.key),
        name = esc(a.name)
      return (
        '<div class="deskRow"><button data-monitor-key="' +
        key +
        '" title="View ' +
        name +
        '’s monitor">' +
        '<span class="mono">' +
        pad(1 + (a.seat % 20)) +
        '</span>' +
        avatar(a, scene()?.portrait) +
        '<span><b class="truncate">' +
        name +
        '</b>' +
        status(a.state) +
        '</span></button>' +
        (a.dismissed
          ? '<button data-worker="' + key + '" title="Open worker details">Off floor</button>'
          : '<button class="square" data-invite-key="' +
            key +
            '" title="Summon ' +
            name +
            '" aria-label="Summon ' +
            name +
            '">' +
            icon('Bell', 16) +
            '</button>') +
        '</div>'
      )
    }
    render(
      'deskCrew',
      people.map(row).join('') ||
        '<div class="empty">' +
          icon('Monitor', 26) +
          '<b>No workers on this floor</b><p>Monitors appear here as workers arrive.</p></div>'
    )
  }
  pane.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-monitor-key],[data-invite-key]')
    if (!btn) return
    const a = crew().find((x) => x.key === (btn.dataset.monitorKey || btn.dataset.inviteKey))
    if (!a) return
    if (btn.dataset.monitorKey) inspect(a)
    else if (!a.dismissed) summon(a)
  })
  function open() {
    if (isOpen()) return true
    if (!scene()?.sitAtDesk?.()) return false
    pane.hidden = false
    $('sidebar').classList.add('atDesk')
    refresh()
    return true
  }
  function close() {
    if (!isOpen()) return
    onClose?.()
    pane.hidden = true
    $('sidebar').classList.remove('atDesk')
    scene()?.leaveDesk?.()
    $('deskCrew').replaceChildren()
    delete $('deskCrew').dataset.last
  }
  return { isOpen, open, close, refresh }
}
