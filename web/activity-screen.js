import { active, duration, esc, icon, prettyKind, states, time } from './format.js'

const phases = {
  started: 'Started',
  returned: 'Returned',
  error: 'Failed',
  approval: 'Approval requested',
}
const finished = (agent) => ['completed', 'failed', 'stopped'].includes(agent.state)
const shellTools = new Set([
  'Bash',
  'PowerShell',
  'shell',
  'exec',
  'exec_command',
  'shell_command',
  'run_shell_command',
])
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
  if (finished(agent) || !agent.live) return ['dim', 'History', 'History']
  if (['waiting', 'approval'].includes(agent.state)) return ['amber', 'CirclePause', 'Waiting']
  return ['mint', 'Radio', 'Live']
}

function timing(agent, row, running) {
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
  return measured(ms) ? label + ' ' + elapsed(ms) : ''
}

// A trailing, unpaired tool result may have no preview. Keep the last
// displayable command and its own timing separate from that newer report.
function workSurface(agent, reports, preview, running, historical) {
  const latest = reports.at(-1)
  const row = preview || latest
  const tool = row?.tool || agent.tool
  const label = row && row !== latest ? 'Earlier preview' : historical ? 'Last report' : 'Latest report'
  const shell = shellTools.has(tool)
  const file = fileTools.has(tool)
  const symbol = shell ? 'SquareTerminal' : file ? 'FileCode2' : 'Activity'
  const meta = (entry, current) =>
    [
      entry ? phases[entry.phase] : agent.kind && prettyKind(agent.kind),
      time(entry ? observedAt(entry) : agent.lastAt),
      timing(agent, entry, running && current),
    ]
      .filter(Boolean)
      .join(' · ')
  const body = preview
    ? `<code>${shell ? '<span aria-hidden="true">$</span>' : ''}${esc(preview.text)}</code>`
    : `<div class="act-unavailable">${latest ? 'Preview hidden' : esc(states[agent.state] || 'No tool reports yet')}</div>`
  const result = reports.findLast((report) =>
    ['exitCode', 'passed', 'skipped', 'failed', 'tests'].some((key) =>
      Number.isSafeInteger(report.result?.[key])
    )
  )
  const hidden =
    row !== latest
      ? `<div class="act-hidden">Newer report · ${esc(latest.tool)} · ${esc(meta(latest, true))} · Preview hidden</div>`
      : ''
  return `<div class="act-console">
    <div class="act-heading">${icon(symbol, 15)}<b class="truncate">${esc(tool || 'Worker')}</b><span>${label}</span></div>
    ${body}
    <div class="act-phase">${esc(meta(row, row === latest))}</div>
    ${results(result, row)}
    ${hidden}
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
  const reports = (rows || [])
    .filter((row) => !row.key || row.key === agent.key)
    .toSorted((a, b) => observedAt(a) - observedAt(b))
  const preview = reports.findLast(
    (row) => typeof row.text === 'string' && row.text.trim() && row.text.trim() !== '…'
  )
  const running = (demo || (connected && !error && agent.live)) && active(agent.state)
  const updates = progress
    .filter((p) => (!p.kind || p.kind === 'update') && (!p.key || p.key === agent.key))
    .sort((a, b) => a.at - b.at)
  const note = demo
    ? 'This desk shows simulated activity.'
    : 'This agent reports its work here. Use Agents to switch workers. No screen sharing needed.'
  const messages = updates
    .slice(-2)
    .reverse()
    .map((p) => `<div class="act-note"><time>${time(p.at)}</time><p>${esc(p.text)}</p></div>`)
    .join('')
  return `<section class="pc-activity" aria-label="Activity overview">
    <div class="act-body">
      <div class="act-project">${icon('Folder', 14)}<span class="truncate">${esc(agent.project)}</span>
        <b class="act-${tone}">${icon(symbol, 13)}${label}</b></div>
      ${workSurface(agent, reports, preview, running, !demo && (!agent.live || finished(agent)))}
      ${messages ? `<div class="act-progress"><b>Public progress</b>${messages}</div>` : recentFiles(reports, preview)}
      ${timeline(agent, reports, updates)}
      <small class="act-tip">${icon(demo ? 'Info' : 'Users', 14)}${note}</small>
    </div>
  </section>`
}
