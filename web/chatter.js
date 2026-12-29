import { avatar } from './sprites.js'
import { brand, esc, icon, states, time, pad, blocked } from './format.js'
import { supervisor, offPatrol, duty } from './patrol.js'

const $ = (id) => document.getElementById(id)
const dialogue = [
  ['Did you get my icon sketch?', 'Yep! The little crown is perfect.'],
  ['Can you check the spacing?', 'Try shifting it two pixels left.'],
  ['Lunch on the roof?', 'Yes. I’ll bring dumplings.'],
  ['Did that last test pass?', 'It did! I’m checking the small screen next.'],
  ['Want a second pair of eyes?', 'Please. The shadows look off.'],
  ['Can I borrow your charger?', 'Sure, it’s next to the plant.'],
]
const label = (m, a) => {
  if (m.kind === 'manager') return 'Manager · in game'
  if (m.kind === 'reaction') return 'Reaction · in game'
  const source = m.kind === 'demo' ? 'Demo' : brand[a.provider]
  return m.kind === 'update' ? source + ' update' : source + ' → ' + (m.to || 'teammate')
}
const seatText = (a) => 'Desk ' + pad((a.seat % 20) + 1)
export function managerNote(a) {
  switch (a.state) {
    case 'approval':
      return a.name + ' needs approval. Check the coding client.'
    case 'waiting':
      return a.name + ' is waiting on another agent.'
    case 'failed':
      return a.name + ' reported a failure. Check the monitor.'
    case 'completed':
      return a.name + ' finished this task.'
    case 'disconnected':
    case 'unknown':
      return 'No recent status for ' + a.name + '.'
    default:
      return a.name + ' · ' + states[a.state] + (a.tool ? ' · ' + a.tool : '')
  }
}

// The only network input here is the private local, read-only speech feed.
// Recorded text never goes through the model or the game's public chat.
export function createChatter({
  read,
  mode,
  crew,
  floor,
  portrait,
  changed,
  canTalk,
  order,
  jump,
  personalities,
}) {
  let open = false,
    enabled = true,
    version = 0,
    local = [],
    remote = [],
    reports = [],
    serial = 0,
    unread = 0
  let lastManager = -Infinity,
    nextDemo = 0,
    round = 0,
    filter = 'all',
    unavailable = false,
    queue = []
  const pane = $('voicesView')
  pane.innerHTML =
    '<div class="titlebar"><button class="square" data-action="leaveVoices" aria-label="Back to crew">' +
    icon('ArrowLeft') +
    '</button><h2>Agent talk</h2><div class="spacer"></div><button class="square" id="toggleSpeech" title="Toggle ambient bubbles" aria-label="Toggle ambient bubbles" aria-pressed="true">' +
    icon('MessagesSquare') +
    '</button></div>' +
    '<div id="rounds"></div><div class="talk-tabs switch"><button data-kind="all">All</button><button data-kind="message">Messages</button><button data-kind="update">Updates</button></div>' +
    '<div id="voiceLog" role="log"></div><small id="talkInfo"></small>'
  const source = (m) => (m.kind === 'manager' ? supervisor : crew().find((a) => a.key === m.key))
  const records = () =>
    [...remote, ...local].filter((m) => Date.now() - m.at < 600000).sort((a, b) => b.at - a.at)
  const onFloor = (m) =>
    !(m.kind === 'manager' && order().dismissed) &&
    floor().some((a) => a.key === m.key || (m.kind === 'manager' && a.key === m.worker))
  function draw() {
    const visible = open && !$('sidebar').hidden
    if (visible) unread = 0
    $('voiceCount').hidden = !unread
    $('voiceCount').textContent = unread > 99 ? '99+' : String(unread)
    $('openVoices').classList.toggle('active', visible)
    $('openVoices').setAttribute('aria-expanded', String(visible))
    pane.hidden = !open
    $('sidebar').classList.toggle('talking', open)
    if (!open) {
      $('voiceLog').replaceChildren()
      delete $('voiceLog').dataset.last
      $('rounds').replaceChildren()
      return
    }
    const issue = floor().find((a) => blocked(a.state))
    const newest = local.findLast((m) => m.kind === 'manager' && onFloor(m))
    const report =
      offPatrol(order()) || order().paused
        ? duty(order())
        : issue
          ? managerNote(issue)
          : newest?.text || 'Checking desks on this floor.'
    const header = order().dismissed
      ? '<div><b>Manager position open</b><p>Ellis is off the floor.</p><button class="text-link" data-action="manage">Open Manager</button></div>'
      : avatar(supervisor, portrait()) +
        '<div><b>Ellis · Floor manager</b><p>' +
        esc(report) +
        '</p></div>'
    if ($('rounds').innerHTML !== header) $('rounds').innerHTML = header
    for (const b of pane.querySelectorAll('[data-kind]'))
      b.classList.toggle('active', b.dataset.kind === filter)
    const list = records().filter(
      (m) =>
        onFloor(m) &&
        (filter === 'all' || filter === m.kind || (filter === 'message' && m.kind === 'demo'))
    )
    const html =
      list
        .map((m) => {
          const a = source(m)
          if (!a) return ''
          return (
            '<button data-voice="' +
            esc(m.id) +
            '" title="Replay bubble">' +
            avatar(a, portrait()) +
            '<div><strong>' +
            esc(a.name) +
            '</strong><time>' +
            esc(time(m.at)) +
            '</time><small>' +
            esc(label(m, a)) +
            ' · ' +
            esc(seatText(m.kind === 'manager' ? crew().find((x) => x.key === m.worker) : a)) +
            '</small><p>' +
            esc(m.text) +
            '</p></div></button>'
          )
        })
        .join('') ||
      '<div class="empty">' +
        icon('Radio', 29) +
        '<b>No recent ' +
        (filter === 'all' ? 'speech' : filter === 'message' ? 'messages' : 'updates') +
        '</b><p>' +
        (mode() === 'live'
          ? 'This floor shows recent messages and public updates when a client records them.'
          : 'Two demo workers can chat while you watch.') +
        '</p></div>'
    if ($('voiceLog').dataset.last !== html) {
      const log = $('voiceLog')
      const top = log.scrollTop,
        height = log.scrollHeight
      log.innerHTML = html
      log.dataset.last = html
      log.scrollTop = top > 20 ? top + log.scrollHeight - height : 0
    }
    $('talkInfo').textContent = unavailable
      ? 'Live speech is unavailable. Retrying on the next scan.'
      : (enabled ? '' : 'Ambient bubbles off. ') +
        (mode() === 'live'
          ? 'This floor · 10 min · Filtered excerpts. '
          : 'This floor · Simulated dialogue. ') +
        'Click a line to replay.'
  }
  function bubble(m, delay = 0, force = false) {
    const a = source(m)
    if (!a || !onFloor(m)) return
    const start = performance.now() + delay
    const duration =
      m.kind === 'manager' ? 5100 : m.kind === 'reaction' ? 7400 : Math.max(9900, m.text.length * 70)
    reports = reports.filter((b) => b.until > performance.now() && b.key !== m.key)
    reports.push({ ...m, force, name: a.name, label: label(m, a), start, until: start + duration })
    changed()
  }
  function add(a, kind, text, extra = {}) {
    const m = { id: 'game-' + ++serial, key: a.key, kind, text, at: Date.now(), ...extra }
    local.push(m)
    if (local.length > 80) local.shift()
    draw()
    return m
  }
  function pollQueue() {
    if (document.hidden || !enabled || !canTalk() || !queue.length) return
    const m = queue.shift()
    if (onFloor(m) && Date.now() - m.at < 600000) bubble(m)
  }
  let loading = false
  async function scan() {
    if (mode() !== 'live' || loading || document.hidden) return
    const id = version
    loading = true
    try {
      const { messages } = await read()
      if (id !== version || mode() !== 'live') return
      const ids = new Set(remote.map((m) => m.id))
      remote = messages
      const fresh = remote.filter((m) => !ids.has(m.id) && onFloor(m))
      unread += fresh.length
      queue = [...queue, ...fresh.slice(-4)].filter((m) => Date.now() - m.at < 120000).slice(-6)
      if (fresh.length && queue.length === Math.min(4, fresh.length)) pollQueue()
      unavailable = false
    } catch {
      if (id === version) unavailable = true
    } finally {
      loading = false
      draw()
    }
  }
  function reset() {
    version++
    remote = []
    local = []
    reports = []
    queue = []
    unread = 0
    round = 0
    filter = 'all'
    unavailable = false
    lastManager = -Infinity
    nextDemo = performance.now() + 3600
    $('voiceLog').replaceChildren()
    delete $('voiceLog').dataset.last
    draw()
  }
  function visit(i, key) {
    if (offPatrol(order())) return
    const a = floor().find((x) => x.seat % 20 === i && x.key === key)
    if (!a || performance.now() - lastManager < 13000 || document.hidden) return
    lastManager = performance.now()
    const m = add(supervisor, 'manager', managerNote(a), { worker: a.key })
    if (enabled && canTalk() && !queue.length && blocked(a.state)) bubble(m)
  }
  function impact(a) {
    const m = add(a, 'reaction', personalities.react(mode(), a))
    bubble(m, 0, true)
  }
  function toggle(next) {
    open = next
    draw()
    changed()
  }
  pane.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.kind) {
      filter = b.dataset.kind
      draw()
      $('voiceLog').scrollTop = 0
    }
    if (b.id === 'toggleSpeech') {
      enabled = !enabled
      b.setAttribute('aria-pressed', String(enabled))
      queue = []
      draw()
      changed()
    }
    if (b.dataset.voice) {
      const m = records().find((x) => x.id === b.dataset.voice)
      if (!m || !onFloor(m)) return
      jump()
      bubble(m, 0, true)
    }
  })
  setInterval(() => {
    if (document.hidden) return
    if (mode() === 'live') return pollQueue()
    const people = floor()
    if (people.length < 2 || !enabled || performance.now() < nextDemo || !canTalk()) return
    const i = round++ % people.length
    const a = people[i],
      b = people[(i + 1) % people.length]
    const [ask, reply] = dialogue[(round - 1) % dialogue.length]
    bubble(add(a, 'demo', ask, { to: b.name }))
    const id = version
    setTimeout(() => {
      if (
        id === version &&
        enabled &&
        !document.hidden &&
        canTalk() &&
        floor().some((x) => x.key === b.key)
      )
        bubble(add(b, 'demo', reply, { to: a.name }))
    }, 2200)
    nextDemo = performance.now() + 25000
  }, 2500)
  return {
    scan,
    draw,
    reset,
    visit,
    impact,
    toggle,
    updates: (key) =>
      mode() === 'live' && !unavailable
        ? remote
            .filter((m) => m.kind === 'update' && m.key === key && Date.now() - m.at < 600_000)
            .slice(-4)
        : [],
    isOpen: () => open,
    moved() {
      reports = []
      queue = remote.filter((m) => onFloor(m) && Date.now() - m.at < 120000).slice(-2)
      unread = remote.filter(onFloor).length
      lastManager = -Infinity
      nextDemo = performance.now() + 3600
    },
    speech(ambient) {
      return reports.filter(
        (m) => m.until > performance.now() && onFloor(m) && (m.force || (ambient && enabled))
      )
    },
  }
}
