import {
  active,
  blocked,
  brand,
  duration,
  esc,
  icon,
  mark,
  pad,
  prettyKind,
  resting,
  status,
  time,
} from './format.js'

const areas = {
  meeting: ['Meeting room', 'Users', meeting],
  manager: ['Manager’s office', 'ChartNoAxesColumn', manager],
  server: ['Server room', 'Server', server],
  break: ['Break room', 'Coffee', lounge],
}

const count = (value) => (Number.isFinite(value) ? value.toLocaleString('en-US') : '—')
const units = (n, label) => count(n) + ' ' + label + (n === 1 ? '' : 's')
const stamp = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return '—'
  const today = date.toDateString() === new Date().toDateString()
  const label = today
    ? time(ms)
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return (
    '<time datetime="' +
    date.toISOString() +
    '" title="' +
    esc(date.toLocaleString()) +
    '">' +
    esc(label) +
    '</time>'
  )
}
const amount = (ms) => (Number.isFinite(ms) && ms > 0 && ms < 1000 ? count(ms) + ' ms' : duration(ms))
const group = (title, body, caption = '') =>
  '<section class="hq-section"><div class="hq-heading"><h3>' +
  esc(title) +
  '</h3><small>' +
  esc(caption) +
  '</small></div>' +
  body +
  '</section>'
const report = (label) => '<p class="hq-note">' + esc(label) + '</p>'
const totals = (pairs) =>
  '<dl class="hq-totals">' +
  pairs
    .map(([label, value]) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>')
    .join('') +
  '</dl>'
const empty = (symbol, title, copy, action = '') =>
  '<div class="hq-empty">' +
  icon(symbol, 27) +
  '<h3>' +
  esc(title) +
  '</h3>' +
  report(copy) +
  action +
  '</div>'
const setup = '<button class="primary" data-action="setup">' + icon('Plug') + 'Connections</button>'

function indexOffice(rooms, agents) {
  const ordinal = new Map(),
    byRoom = new Map(),
    byKey = new Map()
  for (const r of rooms) {
    const n = (ordinal.get(r.provider) || 0) + 1
    ordinal.set(r.provider, n)
    byRoom.set(r.id, { ...r, label: (brand[r.provider] || 'Session') + ' ' + pad(n), members: [] })
  }
  for (const a of agents) {
    byRoom.get(a.room)?.members.push(a)
    byKey.set(a.key, a)
  }
  return { byRoom, byKey }
}

function worker(a, detail) {
  const seat = 'Floor ' + (Math.floor(a.seat / 20) + 1) + ' · Desk ' + pad((a.seat % 20) + 1)
  return (
    '<button class="hq-worker" data-worker="' +
    esc(a.key) +
    '" title="' +
    esc(a.name + ' · ' + seat) +
    '">' +
    '<span class="hq-line"><b>' +
    esc(a.name) +
    '</b>' +
    icon('ArrowUpRight', 13) +
    '</span>' +
    '<span class="hq-sub">' +
    esc(detail || seat) +
    '</span></button>'
  )
}

function meeting({ byRoom, roomId, demo }) {
  const room = byRoom.get(roomId)
  if (!room?.members.length)
    return empty(
      'Users',
      'No reports in this room',
      'Connect a session or open a room with workers.',
      demo ? '' : setup
    )
  const byId = new Map(room.members.map((a) => [a.id, a]))
  const flagged = room.members.filter((a) => blocked(a.state))
  const rows = (list) =>
    '<div class="hq-table">' +
    '<div class="hq-cols hq-label"><span>Worker</span><span>Parent</span><span>Last report</span></div>' +
    list
      .map((a) => {
        const parent = byId.get(a.parent)
        const related = !a.parent
          ? '<span class="hq-sub">' + (a.session === a.id ? 'Session lead' : 'Unreported') + '</span>'
          : parent
            ? '<button class="hq-parent" data-worker="' +
              esc(parent.key) +
              '">' +
              icon('Network', 14) +
              '<span>' +
              esc(parent.name) +
              '</span></button>'
            : '<span class="hq-sub" title="' + esc(a.parent) + '">ID ' + esc(a.parent) + '</span>'
        return (
          '<div class="hq-cols">' +
          worker(a, a.role) +
          '<div class="hq-relation">' +
          related +
          '</div>' +
          '<div class="hq-event">' +
          status(a.state) +
          '<small>' +
          esc(a.tool || prettyKind(a.kind)) +
          ' · ' +
          stamp(a.lastAt) +
          '</small></div></div>'
        )
      })
      .join('') +
    '</div>'
  const rest = room.members.filter((a) => !blocked(a.state))
  return (
    '<div class="hq-line hq-room-title">' +
    mark(room.provider) +
    '<h3>' +
    esc(room.project) +
    '</h3><small>' +
    esc(room.label) +
    '</small></div>' +
    totals([
      ['Workers', room.members.length],
      ['Active', room.members.filter((a) => active(a.state)).length],
      ['Flagged', flagged.length],
      ['Completed tasks', room.members.reduce((sum, a) => sum + a.completed, 0)],
    ]) +
    (flagged.length ? group('Needs attention', rows(flagged), 'Approval, waiting or failure') : '') +
    (rest.length
      ? group('Delegation', rows(rest), flagged.length ? 'Other workers' : 'All workers')
      : '') +
    report('Parent links show delegation. A waiting event may omit which worker is blocking the task.')
  )
}

function projectList(byRoom, current) {
  const projects = new Map()
  for (const room of byRoom.values()) {
    const key = room.projectKey || room.project
    if (!projects.has(key)) projects.set(key, [])
    projects.get(key).push(room)
  }
  if (!projects.size) return report('No session history yet.')
  return (
    '<div class="hq-projects">' +
    [...projects.values()]
      .map(
        (rooms) =>
          '<section><div class="hq-line hq-project">' +
          icon('Folder', 15) +
          '<strong>' +
          esc(rooms[0].project) +
          '</strong></div>' +
          rooms
            .map((r) => {
              const busy = r.members.filter((a) => active(a.state)).length
              const flags = r.members.filter((a) => blocked(a.state)).length
              return (
                '<button class="hq-session" data-room="' +
                esc(r.id) +
                '"' +
                (r.id === current ? ' aria-current="true"' : '') +
                '>' +
                '<span class="hq-line">' +
                mark(r.provider) +
                esc(r.label) +
                '</span><span>' +
                units(r.members.length, 'worker') +
                '</span>' +
                '<span>' +
                count(busy) +
                ' active</span><span class="' +
                (flags ? 'hq-amber' : '') +
                '">' +
                count(flags) +
                ' flagged</span>' +
                icon('ChevronRight', 15) +
                '</button>'
              )
            })
            .join('') +
          '</section>'
      )
      .join('') +
    '</div>'
  )
}

function usage(tools) {
  if (!tools.length) return report('No tool activity has been reported.')
  const peak = Math.max(1, ...tools.map((t) => t.count))
  return (
    '<ul class="hq-bars">' +
    tools
      .map(
        (t) =>
          '<li><span>' +
          esc(t.tool) +
          '</span><span class="hq-track" aria-hidden="true"><i style="width:' +
          Math.round((100 * t.count) / peak) +
          '%"></i></span><b>' +
          count(t.count) +
          '</b></li>'
      )
      .join('') +
    '</ul>'
  )
}

function manager({ byRoom, byKey, roomId, analytics: stats, health, demo }) {
  if (!stats) return report('Session history is unavailable.')
  const history = totals([
    ['Completed', count(stats.completed)],
    ['Failed', count(stats.failed)],
    ['Stopped', count(stats.stopped)],
    ['Average duration', amount(stats.averageDurationMs)],
  ])
  let html =
    group(
      'Outcomes',
      history,
      demo
        ? 'Demo sessions'
        : Number.isFinite(health.days)
          ? 'Last ' + units(health.days, 'day')
          : 'Retained history'
    ) +
    report(
      stats.timedTasks
        ? 'Average based on ' + units(stats.timedTasks, 'task') + ' with a recorded start and end.'
        : 'Duration needs a recorded start and end.'
    ) +
    group(
      'Projects',
      projectList(byRoom, roomId),
      units(stats.rooms, 'session') + ' · ' + units(stats.agents, 'worker')
    )
  if (!stats.rooms && !demo) html += '<div class="actions">' + setup + '</div>'
  html += group('Tool activity', usage(stats.tools), units(stats.events, 'recorded event'))
  if (stats.recent.length) {
    const list = stats.recent
      .map((item) => {
        const person = byKey.get(item.key),
          room = byRoom.get(item.room)
        return (
          '<div class="hq-cols hq-outcome">' +
          (person ? worker(person, room?.label) : '<span class="hq-sub">Worker unavailable</span>') +
          status(item.state) +
          '<div class="hq-event"><span>' +
          esc(amount(item.durationMs)) +
          '</span><small>' +
          stamp(item.endedAt) +
          '</small></div></div>'
        )
      })
      .join('')
    html += group('Recent outcomes', '<div class="hq-table">' + list + '</div>', 'Duration and end time')
  }
  if (stats.daily.length)
    html +=
      '<details class="hq-days"><summary>Daily history · UTC</summary><table><thead><tr><th>Day</th><th>Events</th><th>Completed</th><th>Failed</th></tr></thead><tbody>' +
      stats.daily
        .map(
          (d) =>
            '<tr><td>' +
            esc(d.day) +
            '</td><td>' +
            count(d.events) +
            '</td><td>' +
            count(d.completed) +
            '</td><td>' +
            count(d.failed) +
            '</td></tr>'
        )
        .join('') +
      '</tbody></table></details>'
  return html
}

function server({ health: h, demo, connected }) {
  if (demo)
    return empty(
      'Server',
      'Simulated office',
      'Switch to Live to check the local event stream, session connections and memory use.',
      '<button class="secondary" data-mode="live">Switch to Live ' + icon('ArrowRight', 16) + '</button>'
    )
  const observer = h.observer || {}
  const line = (label, value, detail = '', symbol = '') =>
    '<div class="hq-health"><span class="hq-line">' +
    symbol +
    esc(label) +
    '</span><span>' +
    value +
    (detail ? '<small>' + esc(detail) + '</small>' : '') +
    '</span></div>'
  const statusText = (enabled, yes, no) =>
    '<span class="' + (enabled ? 'hq-good' : 'hq-sub') + '">' + esc(enabled ? yes : no) + '</span>'
  let html =
    '<div class="hq-heading"><div class="hq-line ' +
    (connected ? 'hq-good' : 'hq-amber') +
    '">' +
    icon('Radio') +
    '<strong>' +
    (connected ? 'Event stream connected' : 'Event stream disconnected') +
    '</strong></div>' +
    setup +
    '</div>'
  if (!connected)
    html += report('The local service is reconnecting. Values shown are from the last snapshot.')
  html += totals([
    ['Process uptime', duration(Number.isFinite(h.uptime) ? h.uptime * 1000 : null)],
    ['Process memory', Number.isFinite(h.memory) ? count(Math.round(h.memory / 1048576)) + ' MiB' : '—'],
    ['Subscribers', count(h.subscribers)],
    ['History', Number.isFinite(h.days) ? units(h.days, 'day') : '—'],
  ])
  html += group(
    'Local connections',
    '<div class="hq-table">' +
      line(
        'Codex observer',
        statusText(observer.connected, 'Connected', h.observe ? 'Awaiting server' : 'Off'),
        observer.message,
        icon('Network')
      ) +
      (observer.connected
        ? line(
            'Codex threads',
            count(observer.loaded) + ' loaded · ' + count(observer.recorded) + ' recorded'
          )
        : '') +
      line('Gemini collector', statusText(h.collector, 'Listening', 'Off'), '', icon('Database')) +
      (h.lastTelemetry ? line('Latest subagent report', stamp(h.lastTelemetry)) : '') +
      '</div>'
  )
  html += group(
    'Lifecycle hooks',
    '<div class="hq-table">' +
      Object.keys(brand)
        .map((p) =>
          line(
            brand[p],
            h.lastSeen?.[p] ? stamp(h.lastSeen[p]) : '<span class="hq-sub">No reports</span>',
            '',
            mark(p)
          )
        )
        .join('') +
      '</div>',
    'Latest report since Sweatshop started'
  )
  return html
}

function lounge({ agents, byRoom }) {
  const list = agents.filter((a) => resting(a.state)).sort((a, b) => b.lastAt - a.lastAt)
  if (!list.length)
    return empty(
      'Coffee',
      'The lounge is quiet',
      'Workers appear here when their session reports completion or a stop.'
    )
  return (
    '<div id="breakStage"><canvas width="184" height="100" aria-hidden="true"></canvas><div><b>Ellis · Break patrol</b><small>One whip per break · Game only</small></div><strong></strong></div>' +
    group(
      'Off the clock',
      '<div class="hq-table">' +
        list
          .map((a) => {
            const r = byRoom.get(a.room)
            return (
              '<div class="hq-cols hq-lounge">' +
              worker(a, r?.label) +
              '<span class="hq-sub">' +
              esc(r?.project || a.project) +
              '</span><button class="breakReplay" data-break-key="' +
              esc(a.key) +
              '" disabled></button><div class="hq-event">' +
              status(a.state) +
              '<small>' +
              stamp(a.lastAt) +
              '</small></div></div>'
            )
          })
          .join('') +
        '</div>',
      'All sessions · Latest reports first'
    )
  )
}

// The data source is chosen by the main window. Room dialogs never fetch a
// separate snapshot, so demo and real worker records cannot mix.
export function areaView(
  id,
  { agents = [], rooms = [], health = {}, roomId, demo, connected, analytics }
) {
  if (!Object.hasOwn(areas, id)) throw new RangeError('Unknown office area')
  const [title, symbol, render] = areas[id]
  const body = render({
    agents,
    health,
    roomId,
    demo,
    connected,
    analytics,
    ...indexOffice(rooms, agents),
  })
  const label = demo
    ? 'Demo · simulated crew'
    : id === 'break' && connected
      ? 'Live · All sessions'
      : 'Snapshot · ' + time(Date.now())
  const html =
    '<div class="hq-area"><div class="hq-heading"><small class="' +
    (demo ? 'hq-amber' : '') +
    '">' +
    esc(label) +
    '</small>' +
    '<button class="hq-refresh" data-area="' +
    id +
    '">' +
    icon('RefreshCw', 14) +
    'Refresh</button></div>' +
    (id === 'break' ? '<div id="breakSheet">' + body + '</div>' : body) +
    '</div>'
  return { title, html, symbol, body }
}
