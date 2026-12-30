import { createWorkView, workViewHTML } from './workview.js'
import { api } from './api.js'
import { active, brand, esc, icon, mark, pad, prettyKind, states, status, time } from './format.js'
import { eventList } from './details.js'

const shell = new Set([
  'Bash',
  'exec',
  'exec_command',
  'PowerShell',
  'shell_command',
  'shell',
  'run_shell_command',
])
const $ = (id) => document.getElementById(id)
const hasScreen = (name) => name === 'live' || name === 'snapshots'
const hasFeed = (name) => hasScreen(name) || name === 'terminal'
const finished = (worker) => ['completed', 'stopped', 'failed'].includes(worker.state)
// List workers from Sweatshop's open rooms, independently of the OS window
// picker. One process can run many workers, each with its own report stream.
function agentMenu(s, workers, agent, connected) {
  const select = $('pcAgentSelect')
  if (s.demo) {
    select.parentElement.hidden = true
    return
  }
  const groups = [[], [], []]
  for (const worker of workers) {
    const reporting = connected && worker.live && !finished(worker)
    const group = !reporting ? 2 : active(worker.state) ? 0 : 1
    const label = [
      worker.name,
      worker.roomLabel || brand[worker.provider],
      worker.project,
      reporting ? worker.tool || states[worker.state] : finished(worker) && states[worker.state],
    ]
      .filter(Boolean)
      .join(' · ')
    groups[group].push('<option value="' + esc(worker.key) + '">' + esc(label) + '</option>')
  }
  const count = groups[0].length
  $('pcAgentCount').textContent = count ? 'Agents · ' + count + ' working' : 'Agents'
  const options = groups
    .map((group, index) => {
      if (!group.length) return ''
      const name = ['Working now', 'Waiting', connected ? 'History' : 'Last known agents'][index]
      return '<optgroup label="' + name + '">' + group.join('') + '</optgroup>'
    })
    .join('')
  // A report arriving while the native menu is open must not reorder the
  // choices beneath the pointer. The change handler revalidates the key.
  if (s.options === options || (CSS.supports('selector(:open)') && select.matches(':open'))) return
  s.options = options
  select.innerHTML = options
  select.value = agent.key
}
const button = (action, label, shape) =>
  '<button class="square" data-action="' +
  action +
  '" title="' +
  label +
  '" aria-label="' +
  label +
  '">' +
  icon(shape, 16) +
  '</button>'
function update(id, html) {
  const element = $(id)
  if (element && element.innerHTML !== html) element.innerHTML = html
}
const previewExamples = {
  Edit: 'src/office.ts',
  Bash: 'npm run check',
  Read: 'tests/office.test.ts',
  Grep: 'src/office.ts',
}
function demoRows(agent) {
  return agent.history
    .filter((e) => e.tool)
    .map((e) => ({
      ...e,
      text: previewExamples[e.tool],
      phase:
        e.kind === 'PermissionRequest' ? 'approval' : e.kind === 'PostToolUse' ? 'returned' : 'started',
    }))
    .reverse()
}
function line(row, items) {
  const terminal = shell.has(row.tool)
  const phase =
    { started: 'Started', returned: 'Returned', error: 'Failed', approval: 'Approval' }[row.phase] ||
    'Observed'
  const hidden = {
    exec: 'Tool script',
    spawn_agent: 'Request a subagent',
    send_input: 'Message a worker',
    wait_agent: 'Wait for an agent',
    wait: 'Wait for a tool',
    Agent: 'Delegate a task',
    Task: 'Delegate a task',
    Read: 'Read file',
    Edit: 'Edit file',
    Write: 'Write file',
    Grep: 'Search files',
    Glob: 'Find files',
    apply_patch: 'Apply a patch',
  }
  const text =
    row.text || (hidden[row.tool] || (terminal ? 'Shell command' : 'Tool call')) + ' · Preview hidden'
  const stats = row.result
    ? Object.entries(row.result)
        .map(
          ([label, value]) =>
            ({ exitCode: 'Exit ' + value, durationMs: value + ' ms' })[label] || value + ' ' + label
        )
        .join(' · ')
    : ''
  const end = row.endedAt ? ' at ' + time(row.endedAt) : ''
  return (
    '<div class="pc-line"><div class="pc-meta"><time>' +
    time(row.at) +
    '</time><b>' +
    esc(row.tool) +
    '</b><span class="pc-' +
    row.phase +
    '" title="' +
    esc(phase + end) +
    '">' +
    phase +
    '</span></div>' +
    '<div class="pc-command' +
    (!row.text ? ' pc-muted' : '') +
    '"><span aria-hidden="true">' +
    (terminal ? '$' : '›') +
    '</span><code>' +
    esc(text) +
    '</code></div>' +
    (stats ? '<div class="pc-result">' + esc(stats) + '</div>' : '') +
    (items || [])
      .map(
        (item) =>
          '<button class="pc-record" data-record="' +
          item.id +
          '">' +
          icon(item.type === 'image' ? 'Image' : 'CodeXml', 13) +
          (item.type === 'image' ? 'View image' : 'View edit') +
          '</button>'
      )
      .join('') +
    '</div>'
  )
}

// Only an open screen requests previews. A late response cannot update a
// different worker or restore a monitor that was closed in the meantime.
export function createMonitor() {
  let session = null
  function close() {
    session?.work?.close()
    session = null
    const el = $('monitor')
    el.hidden = true
    el.classList.remove('pc-big')
    el.replaceChildren()
  }
  function open(agent, demo, big = false) {
    close()
    const el = $('monitor')
    const s = (session = {
      key: agent.key,
      demo,
      follow: true,
      rows: null,
      tab: 'live',
      items: [],
      busy: false,
    })
    el.classList.toggle('pc-big', big)
    el.innerHTML =
      '<div class="pc-display">' +
      '<div class="pc-bar">' +
      mark(agent.provider) +
      '<h2 class="truncate"></h2><span id="pcPosition"></span><div class="spacer"></div>' +
      '<label class="pc-agents">' +
      icon('Users', 15) +
      '<span id="pcAgentCount">Agents</span>' +
      icon('ChevronDown', 13) +
      '<select id="pcAgentSelect" aria-label="Switch agent"></select></label>' +
      button('pcPrev', 'Previous worker', 'ChevronLeft') +
      button('pcNext', 'Next worker', 'ChevronRight') +
      button('pcSize', 'Toggle large screen', 'Maximize') +
      button('unfocus', 'Close monitor (V)', 'X') +
      '</div>' +
      '<div class="pc-tabs"><button data-pctab="live" class="active">' +
      icon('Monitor') +
      'Live view</button>' +
      '<button data-pctab="snapshots" id="pcSnapshots"' +
      (demo ? ' hidden' : '') +
      '>' +
      icon('Images') +
      'Snapshots<span id="pcImageCount" hidden></span></button>' +
      '<button data-pctab="terminal">' +
      icon('SquareTerminal') +
      'Terminal</button><button data-pctab="events">' +
      icon('History') +
      'Events</button>' +
      '<button data-pctab="updates" hidden>Updates</button><div class="spacer"></div><button data-action="openChat">' +
      icon('MessageSquare') +
      '<span>Local chat</span></button></div>' +
      '<div class="pc-status"><span id="pcState"></span><span id="pcTool" class="truncate"></span><div class="spacer"></div><span id="pcSignal"></span></div>' +
      '<div id="pcHistory" hidden><span id="pcHistoryNote" role="status"></span>' +
      '<button id="pcWatchActive" data-action="pcWatchActive" hidden>' +
      icon('Radio', 15) +
      'Watch active worker</button><span id="pcNoActive"></span></div>' +
      '<div id="pcWorkspace" class="pc-split">' +
      workViewHTML() +
      '<div id="pcFeed" role="log" aria-label="Observed tool calls" tabindex="0"></div></div>' +
      '<div id="pcEvents" class="pc-pane" hidden></div><div id="updates" class="pc-pane" hidden></div>' +
      '<div class="pc-bottom">' +
      icon('ShieldCheck', 15) +
      '<span id="pcPrivacy" class="truncate" title="Local previews are temporary. No commands are sent to your agent.">Read only · Local previews</span><div class="spacer"></div>' +
      '<button id="pcFollow" data-action="pcFollow"></button></div></div>' +
      '<div class="pc-chin"><i></i>Sweatshop</div>'
    el.hidden = false
    s.work = createWorkView({ key: agent.key, demo, tab })
    $('pcFeed').addEventListener('click', (e) => {
      const b = e.target.closest('[data-record]')
      if (!b || session !== s) return
      if (s.tab !== 'live') tab('live')
      s.work.show(Number(b.dataset.record))
    })
    $('pcFeed').addEventListener('scroll', () => {
      if (session !== s || !hasFeed(s.tab)) return
      const feed = $('pcFeed')
      if (s.follow && feed.scrollHeight - feed.clientHeight - feed.scrollTop > 12) follow(false)
    })
    follow(true)
  }
  function follow(enabled) {
    if (!session) return
    session.follow = enabled
    const btn = $('pcFollow')
    btn.innerHTML =
      icon(enabled ? 'Check' : 'ArrowDown', 14) + (enabled ? 'Following' : 'Jump to latest')
    btn.setAttribute('aria-pressed', String(enabled))
    if (enabled) $('pcFeed').scrollTop = $('pcFeed').scrollHeight
  }
  function tab(name) {
    if (!session || (!hasFeed(name) && !['events', 'updates'].includes(name))) return
    if (name === 'snapshots' && session.demo) return
    const changed = session.tab !== name
    session.tab = name
    for (const btn of $('monitor').querySelectorAll('[data-pctab]'))
      btn.classList.toggle('active', btn.dataset.pctab === name)
    if (changed) session.work.setVisible(hasScreen(name))
    $('pcWorkspace').hidden = !hasFeed(name)
    $('pcFollow').hidden = $('pcWorkspace').hidden || $('pcWorkspace').classList.contains('pc-focused')
    $('pcWorkspace').classList.toggle('pc-split', hasScreen(name))
    $('pcEvents').hidden = name !== 'events'
    $('updates').hidden = name !== 'updates'
    if (session.follow && !$('pcWorkspace').hidden) follow(true)
  }
  function feed(s) {
    const box = $('pcFeed')
    const html = s.error
      ? '<p class="pc-muted">Feed unavailable. Retrying…</p>'
      : !s.rows
        ? '<p class="pc-muted">Reading local tool reports…</p>'
        : s.rows.length
          ? s.rows
              .map((r) =>
                line(
                  r,
                  s.items.filter((i) => i.rowId === r.id)
                )
              )
              .join('')
          : '<div class="pc-empty">' +
            icon('SquareTerminal', 32) +
            '<b>No tool previews yet</b><p>Open Events for the latest reports. Commands and file targets appear here when the agent records a supported tool call.</p></div>'
    if (s.previous === html) return
    const top = box.scrollTop
    const distance = box.scrollHeight - top
    const capped = s.rows?.length === 64 && s.lastCount === 64
    s.previous = html
    s.lastCount = s.rows?.length
    box.innerHTML = html
    if (hasFeed(s.tab))
      box.scrollTop = s.follow ? box.scrollHeight : capped ? box.scrollHeight - distance : top
  }
  async function read(s) {
    if (s.busy) {
      s.repeat = true
      return
    }
    s.busy = true
    try {
      do {
        s.repeat = false
        try {
          const { rows, items = [] } = await api('monitor', { key: s.key })
          if (session !== s || document.hidden) return
          s.rows = rows
          s.items = items
          s.error = false
        } catch {
          if (session !== s) return
          s.error = true
        }
        feed(s)
        s.work.update(s)
      } while (s.repeat && session === s && !document.hidden)
    } finally {
      s.busy = false
    }
  }
  function draw(a, demo, connected, reading, progress = [], activeTarget, workers = [a]) {
    if (session?.key !== a.key || session.demo !== demo) open(a, demo)
    const s = session
    Object.assign(s, { agent: a, progress, connected })
    agentMenu(s, workers, a, connected)
    $('monitor').querySelector('h2').textContent = a.name
    $('pcPosition').textContent = brand[a.provider] + ' · Desk ' + pad((a.seat % 20) + 1)
    update('pcState', status(a.state))
    $('pcTool').textContent = (a.tool ? a.tool + ' · ' : '') + prettyKind(a.kind)
    $('pcTool').title = a.project + ' · ' + time(a.lastAt)
    const history = !demo && (!a.live || finished(a))
    $('pcSignal').textContent = demo ? 'Demo' : !connected ? 'Offline' : history ? 'History' : 'Live'
    $('pcSignal').className = demo ? 'simulation' : connected && !history ? 'online' : ''
    $('pcHistory').hidden = !history
    if (history) {
      const ended = finished(a)
      update('pcHistoryNote', ended ? 'This run has ended.' : 'No recent live reports.')
      const jump = $('pcWatchActive')
      jump.hidden = !activeTarget
      jump.title = activeTarget ? 'View monitor for ' + activeTarget.name : ''
      $('pcNoActive').hidden = !!activeTarget
      update('pcNoActive', connected ? 'No active workers in open tabs.' : 'Live reports unavailable.')
    }
    update('pcEvents', eventList(a, 24))
    $('monitor').querySelector('[data-pctab=updates]').hidden = !a.cap.updates
    if (!a.cap.updates && s.tab === 'updates') tab('live')
    if (!reading)
      update(
        'updates',
        a.cap.updates
          ? '<button class="secondary" data-action="updates">Show public Codex updates</button><small>Reads recent public commentary while this monitor is open.</small>'
          : ''
      )
    if (demo) s.rows = demoRows(a)
    feed(s)
    s.work.update(s)
    if (!demo && !document.hidden && connected) read(s)
  }
  // Chat can refer to the type of activity already visible on this screen.
  // Never pass argument strings, filenames or output into conversation memory.
  function activityFor(agent) {
    if (!session || session.key !== agent.key || session.error) return null
    const row = session.rows?.at(-1)
    if (
      !row ||
      Date.now() - row.at > 120000 ||
      row.tool !== (agent.tool || agent.history?.find((e) => e.tool)?.tool) ||
      ['failed', 'completed', 'stopped', 'disconnected', 'unknown', 'approval'].includes(agent.state)
    )
      return null
    const labels = {
      Read: 'reading a file',
      read_file: 'reading a file',
      Edit: 'editing a file',
      Write: 'writing a file',
      write_file: 'writing a file',
      apply_patch: 'applying a patch',
      Grep: 'searching files',
      Glob: 'finding files',
      spawn_agent: 'starting a subagent',
    }
    if (labels[row.tool]) return labels[row.tool]
    if (!shell.has(row.tool) || !row.text) return null
    const command = row.text
    if (/^(?:npm|pnpm|yarn|bun) (?:run )?build(?: |$)/.test(command)) return 'building the project'
    if (
      /^(?:npm|pnpm|yarn|bun) (?:run )?(?:test|check|lint)(?: |$)|^(?:pytest|jest|vitest|node --test|go test|cargo test)(?: |$)/.test(
        command
      )
    )
      return 'running project checks'
    if (/^git (?:status|diff|log)(?: |$)/.test(command)) return 'checking Git history or changes'
    if (/^(?:rg|grep|find) /.test(command)) return 'searching files'
    if (/^(?:cat|head|tail) /.test(command)) return 'reading a file'
    return null
  }
  return {
    close,
    draw,
    tab,
    activityFor,
    toggleFollow() {
      follow(!session?.follow)
    },
  }
}
