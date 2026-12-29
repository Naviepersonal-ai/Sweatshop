import { active, duration, esc, icon, prettyKind, states, time } from './format.js'

const phases = {
  started: 'Started',
  returned: 'Returned',
  error: 'Failed',
  approval: 'Approval requested',
}
const fileTools = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'view_image',
  'read_file',
  'read_many_files',
  'write_file',
  'edit_file',
  'replace',
  'apply_patch',
])
const observedAt = (row) => Math.max(row.at, row.endedAt ?? 0)
const measured = (ms) => Number.isFinite(ms) && ms >= 0
const elapsed = (ms) =>
  ms < 1000 ? Math.round(ms) + ' ms' : ms < 10000 ? +(ms / 1000).toFixed(1) + 's' : duration(ms)

function signal(agent, demo, error, connected) {
  if (demo) return ['amber', 'Play', 'Simulated']
  if (!connected || agent.state === 'disconnected') return ['dim', 'Unplug', 'Offline']
  if (error) return ['amber', 'CirclePause', 'Feed paused']
  if (!agent.live) return ['dim', 'History', 'History']
  if (['waiting', 'approval'].includes(agent.state)) return ['amber', 'CirclePause', 'Waiting']
  return ['mint', 'Radio', 'Live']
}

function toolHeader(agent, row, running) {
  const tool = row?.tool || agent.tool
  const phase = row ? phases[row.phase] : null
  const title = row?.text || tool || states[agent.state] || 'Worker'
  const subtitle = [
    row?.text && tool,
    phase || (agent.kind && prettyKind(agent.kind)),
    time(row ? observedAt(row) : agent.lastAt),
  ]
    .filter(Boolean)
    .join(' · ')
  let ms = row?.result?.durationMs
  let label = 'Duration'
  if (!measured(ms) && row?.endedAt > row?.at) ms = row.endedAt - row.at
  if (
    !measured(ms) &&
    running &&
    row?.phase === 'started' &&
    row.tool === agent.tool &&
    row.at >= agent.lastAt
  ) {
    ms = Date.now() - row.at
    label = 'Since start'
  }
  const timer = measured(ms)
    ? `<div class="act-clock"><b>${elapsed(ms)}</b><small>${label}</small></div>`
    : ''
  return `<div class="act-head">
    <div class="act-task"><strong class="truncate" title="${esc(title)}">${esc(title)}</strong>
    <small class="truncate">${esc(subtitle)}</small></div>${timer}
  </div>`
}

function results(row, latest) {
  if (!row) return ''
  const { tests, passed, failed, skipped, exitCode, durationMs } = row.result
  const parts = []
  for (const [count, name, tone] of [
    [tests, tests === 1 ? 'test' : 'tests', 'dim'],
    [passed, 'passed', 'mint'],
    [failed, 'failed', failed ? 'red' : 'dim'],
    [skipped, 'skipped', skipped ? 'amber' : 'dim'],
  ]) {
    if (Number.isSafeInteger(count) && count >= 0)
      parts.push(`<span class="act-${tone}">${count} ${name}</span>`)
  }
  if (Number.isSafeInteger(exitCode))
    parts.push(`<span class="act-${exitCode ? 'red' : 'mint'}">Exit ${exitCode}</span>`)
  if (row !== latest && measured(durationMs)) parts.push(`<span>${elapsed(durationMs)}</span>`)
  if (!parts.length) return ''
  const source =
    row === latest ? '' : `<b class="truncate">${esc(row.tool)} · ${time(observedAt(row))}</b>`
  return `<div class="act-results">${icon('Gauge', 14)}${source}${parts.join('')}</div>`
}

function recentFiles(rows, latest) {
  const files = new Set()
  for (const row of rows.toReversed()) {
    if (row.text && row.text !== latest?.text && fileTools.has(row.tool)) files.add(row.text)
    if (files.size === 2) break
  }
  if (!files.size) return ''
  return `<div class="act-files"><b>Recent files</b>${[...files]
    .map(
      (file) =>
        `<div>${icon('FileCode2', 14)}<span class="truncate" title="${esc(file)}">${esc(file)}</span></div>`
    )
    .join('')}</div>`
}

// Time runs left to right. Only paired reports get a span. An unpaired start
// is a single mark, even when the worker is still reporting activity.
function timeline(agent, rows, progress) {
  const history = (agent.history || []).filter((e) => agent.lastAt - e.at < 600_000)
  const lanes = [
    ['Worker', 'violet', history.filter((e) => !e.tool)],
    ['Tools', 'mint', rows.length ? rows : history.filter((e) => e.tool)],
    ['Updates', 'amber', progress],
  ]
  const events = lanes.flatMap(([, , items]) => items)
  if (!events.length) return '<small>No activity recorded yet.</small>'
  const end = Math.max(...events.map(observedAt))
  const start = Math.min(end - 1000, ...events.map((e) => e.at))
  const percent = (ms) => ((100 * ms) / (end - start)).toFixed(3) + '%'
  const tracks = lanes
    .map(([name, tone, items]) => {
      if (!items.length) return ''
      const marks = items
        .map((e) => {
          const label = [e.tool, phases[e.phase] || (e.kind && prettyKind(e.kind)), time(e.at)]
          if (e.endedAt > e.at) label.push(time(e.endedAt))
          const color =
            e.phase === 'error' || e.state === 'failed' ? 'red' : e.phase === 'approval' ? 'amber' : tone
          return `<i class="act-${color}" title="${esc(label.filter(Boolean).join(' · '))}"
        style="left:${percent(e.at - start)};width:${percent(observedAt(e) - e.at)}"></i>`
        })
        .join('')
      return `<div class="act-lane"><span>${name}</span><b>${items.length}</b><div>${marks}</div></div>`
    })
    .join('')
  return `<div class="act-chart"><div class="act-axis"><b>Timeline</b>
    <time>${time(start)}</time><time>${time(end)}</time></div>${tracks}</div>`
}

export function activityScreen({ agent, rows, progress = [], demo, error, connected }) {
  const [tone, symbol, label] = signal(agent, demo, error, connected)
  const reports = (rows || []).toSorted((a, b) => observedAt(a) - observedAt(b))
  const latest = reports.at(-1)
  const running = (demo || (connected && !error && agent.live)) && active(agent.state)
  const updates = progress.filter(
    (p) => (!p.kind || p.kind === 'update') && (!p.key || p.key === agent.key)
  )
  const note = demo ? 'This desk shows simulated activity.' : 'Choose Watch window for live video.'
  const messages = updates
    .slice(-2)
    .reverse()
    .map((p) => `<div class="act-note"><time>${time(p.at)}</time><p>${esc(p.text)}</p></div>`)
    .join('')
  return `<section class="pc-activity" aria-label="Activity overview">
    <div class="act-body">
      <div class="act-project">${icon('Folder', 14)}<span class="truncate">${esc(agent.project)}</span>
        <b class="act-${tone}">${icon(symbol, 13)}${label}</b></div>
      ${toolHeader(agent, latest, running)}
      ${results(
        reports.findLast((row) => row.result),
        latest
      )}
      ${timeline(agent, reports, updates)}
      ${messages ? `<div class="act-progress"><b>Public progress</b>${messages}</div>` : recentFiles(reports, latest)}
      <small class="act-tip">${icon(demo ? 'Info' : 'AppWindow', 14)}${note}</small>
    </div>
  </section>`
}
