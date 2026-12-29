import { icon, esc, mark, brand, states, duration, pad, active } from './format.js'

function row(a, maximum, expanded, now) {
  const calls = Number.isSafeInteger(a.calls) && a.calls > 0 ? a.calls : 0
  const ranked = Number.isSafeInteger(a.rank) && a.rank > 0 && calls > 0
  const lead = ranked && a.crowned && a.rank === 1
  const position = ranked ? '#' + a.rank : 'Unranked'
  const desk = 'F' + (1 + Math.floor(a.seat / 20)) + ' · Desk ' + pad((a.seat % 20) + 1)
  const provider = brand[a.provider] || a.provider
  const location = provider + ' · ' + desk + ' · ' + a.project + ' · ' + a.session.slice(-6)
  const age = duration(Math.max(0, now - a.lastAt)) + ' ago'
  const tool = a.tool || a.history?.find((event) => event.tool)?.tool
  const info = states[a.state] || 'Unknown'
  const activity = tool
    ? info + ' · ' + (a.kind === 'PreToolUse' || a.kind === 'BeforeTool' ? '' : 'Last ') + tool
    : info
  const title = [
    position,
    a.name,
    location,
    activity,
    age,
    calls + (calls === 1 ? ' call' : ' calls'),
  ].join(' · ')
  const width = ranked ? Math.round((100 * calls) / maximum) : 0
  return `<button class="board-line${lead ? ' board-lead' : ''}" data-worker="${esc(a.key)}"
    title="${esc(title)}" aria-label="${esc(title)}">
    <span class="board-rank">${lead ? icon('Crown', 17) : ranked ? a.rank : '–'}</span>
    ${mark(a.provider)}
    <span class="board-name"><b class="truncate">${esc(a.name)}</b>${expanded ? '<small class="truncate">' + esc(location) + '</small>' : ''}</span>
    ${expanded ? '<span class="board-activity"><span class="truncate">' + esc(activity) + '</span><small>' + esc(age) + '</small></span>' : ''}
    <span class="board-scale"><i style="width:${width}%"></i></span>
    <span class="board-calls">${calls}</span>
  </button>`
}

export function leaderboard(live, expanded, connected) {
  const rows = connected
    ? live.agents
        .filter((a) => a.live)
        .sort(
          (a, b) =>
            (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
            Number(active(b.state)) - Number(active(a.state)) ||
            a.name.localeCompare(b.name) ||
            a.key.localeCompare(b.key)
        )
    : []
  const now = Date.now()
  const ranked = rows.filter((a) => a.rank && a.calls > 0)
  const maximum = ranked[0]?.calls || 1
  const render = (a) => row(a, maximum, expanded, now)
  const discovery = live.health?.discovery
  const error = !connected
    ? 'Live updates paused'
    : discovery?.errors?.length
      ? 'Incomplete scan · ' + discovery.errors.map((p) => brand[p] || p).join(', ')
      : ''
  const note = error ? '<small class="board-note">' + esc(error) + '</small>' : ''
  if (!expanded) {
    return `<button class="board-open" data-action="leaders" aria-label="Show full leaderboard">
      ${icon('Trophy', 16)}Leaderboard<span class="spacer"></span><small>Calls · 10m</small>${icon('ChevronRight', 15)}
    </button>${note}${ranked.slice(0, 3).map(render).join('')}${
      rows.length && !ranked.length ? '<small class="board-idle">No ranked activity yet</small>' : ''
    }`
  }
  const working = rows.filter((a) => active(a.state)).length
  const badges = Object.keys(brand)
    .map(
      (p) =>
        '<span>' +
        mark(p) +
        brand[p] +
        ' <b>' +
        rows.filter((a) => a.provider === p && active(a.state)).length +
        '</b></span>'
    )
    .join('')
  const overview = connected
    ? `<div class="board-stats">
    <strong>${working} working</strong><span>${rows.length - working} waiting</span><div class="spacer"></div>${badges}
  </div>`
    : ''
  const explanation =
    'Ranks count distinct tool calls observed over the last 10 minutes across all rooms. Agents must be working and have reported in the last 2 minutes. Ties share the crown.'
  return `${overview}${note}
    <p class="board-help">${explanation}</p>
    ${
      rows.length
        ? '<div class="board-labels"><span>Agent &amp; desk</span><span>Activity · last report</span><span>Calls</span></div>' +
          rows.map(render).join('')
        : connected
          ? '<p class="board-empty">No recent agent activity. Live will keep checking.</p>'
          : ''
    }
    <small class="board-foot">Counts show tool activity only. For each agent we use the higher count from local records or hooks to avoid double counting. Missing or delayed reports can lower the count.</small>`
}
