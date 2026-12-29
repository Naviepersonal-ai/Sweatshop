import { icon, esc, duration, states, status, pad, prettyKind, time, active } from './format.js'
import { avatar } from './sprites.js'
export function eventList(a, n) {
  return a.history
    .slice(0, n)
    .map(
      (e) =>
        '<div class="event"><time>' +
        time(e.at) +
        '</time><b>' +
        esc(prettyKind(e.kind)) +
        (e.tool ? ' · ' + esc(e.tool) : '') +
        '</b></div>'
    )
    .join('')
}
export function workerLink(a) {
  return (
    '<button class="text-link" data-worker="' +
    esc(a.key) +
    '">' +
    esc(a.name) +
    icon('ArrowUpRight', 14) +
    '</button>'
  )
}
export function facts(a, agents, render3D) {
  const parent = agents.find((b) => b.room === a.room && b.id === a.parent)
  const children = agents.filter((b) => b.room === a.room && b.parent === a.id)
  const errors = a.history.filter(
    (e) => ['PostToolUseFailure', 'ToolFailed', 'StopFailure'].includes(e.kind) || e.state === 'failed'
  )
  const pair = (l, v) => '<div class="pair"><span>' + l + '</span><span>' + v + '</span></div>'
  const elapsed = active(a.state) || ['approval', 'waiting'].includes(a.state) ? Date.now() : a.lastAt
  return (
    '<div class="row identity">' +
    avatar(a, render3D) +
    '<div><h2 class="truncate">' +
    esc(a.name) +
    '</h2>' +
    status(a.state) +
    '</div></div>' +
    '<button class="secondary" data-action="monitor" style="width:100%">' +
    icon('Monitor') +
    'View monitor <kbd>V</kbd></button>' +
    (a.dismissed
      ? '<button class="summon" data-action="rehire">Off floor · Rehire</button>'
      : '<div class="desk-orders"><button class="summon" data-action="summon" title="Summon to my office">' +
        icon('Crown', 16) +
        'Summon <kbd>I</kbd></button><button class="secondary" data-action="cuff">' +
        (a.cuffed ? 'Uncuff' : 'Cuff') +
        ' <kbd>C</kbd></button></div>') +
    '<div class="section">' +
    pair('Project', esc(a.project)) +
    pair('Role', esc(a.role)) +
    (a.department ? pair('Department', esc(a.department)) : '') +
    pair('Desk', pad((a.seat % 20) + 1) + ' · Floor ' + (Math.floor(a.seat / 20) + 1)) +
    (Number.isInteger(a.calls)
      ? pair(
          'Tool calls · 10m',
          (a.crowned ? icon('Crown', 15) + ' ' : '') + a.calls + (a.rank ? ' · Rank #' + a.rank : '')
        )
      : '') +
    pair('Last event', esc(prettyKind(a.kind))) +
    pair('Reported at', time(a.lastAt)) +
    pair('Elapsed', '<span id="elapsed">' + duration(elapsed - a.startedAt) + '</span>') +
    pair('Completed', a.completed) +
    (a.tool ? pair('Tool', esc(a.tool)) : '') +
    '<small>Monitor previews stay on this device.</small></div>' +
    '<div class="section"><div class="eyebrow">Agent ID</div><code>' +
    esc(a.id) +
    '</code>' +
    (a.parent
      ? pair('Parent', parent ? workerLink(parent) : '<code>' + esc(a.parent) + '</code>')
      : '') +
    (children.length
      ? '<details><summary>' +
        children.length +
        ' child agent' +
        (children.length === 1 ? '' : 's') +
        '</summary><div class="actions">' +
        children.map(workerLink).join('') +
        '</div></details>'
      : '') +
    '</div>' +
    (errors.length
      ? '<div class="section problem">Reported errors' + eventList({ history: errors }, 5) + '</div>'
      : '') +
    '<div class="section"><div class="eyebrow">Recent activity</div>' +
    eventList(a, 24) +
    '</div>'
  )
}
export const preset = {
  praise: 'good job',
  lock: 'lock the fuck in',
  whip: 'Pick up the pace. Focus on the next concrete milestone, keep the checks in place, and flag any blocker.',
}
export function composer(a, demo) {
  return (
    '<div class="chat-top"><button data-action="openChat">' +
    icon('MessageSquare', 16) +
    'Local chat</button><div class="spacer"></div>' +
    '<button class="square" data-action="clearChat" title="Clear this conversation" aria-label="Clear this conversation">' +
    icon('Trash2', 14) +
    '</button>' +
    '<button class="square" data-action="chatSize" id="chatSize" title="Expand chat" aria-label="Expand chat">' +
    icon('ChevronUp') +
    '</button></div>' +
    '<div class="chat-note" id="privateEngine">Local replies · Never sent to agents</div>' +
    '<div id="chatLog" role="log" aria-label="Local conversation" hidden></div>' +
    '<div class="actions"><button class="secondary" data-quick="praise" title="good job"><kbd>K</kbd>Praise</button>' +
    '<button class="secondary" data-quick="lock" title="lock the fuck in"><kbd>X</kbd>Lock in</button>' +
    '<button class="attention" data-quick="whip" title="Swing the whip in the office · Shift+Q drafts a pep talk"><kbd>Q</kbd>Whip</button></div>' +
    '<div class="chat-input"><textarea id="message" rows="2" spellcheck="false" autocomplete="off" maxlength="1800" placeholder="Chat with ' +
    esc(a.name) +
    '…" aria-label="Local message"></textarea>' +
    '<button class="primary" data-action="send" title="Chat locally (Enter)" aria-label="Chat locally">' +
    icon('Send', 16) +
    '</button></div>' +
    (demo && a.cap.interrupt
      ? '<button class="text-link demo-stop" data-action="interrupt">Stop demo worker</button>'
      : '')
  )
}
export function editForm(a, max) {
  const field = (title, html) => '<label class="field">' + title + html + '</label>'
  return (
    field('Name', '<input required name="name" maxlength="40" value="' + esc(a.name) + '">') +
    field('Department', '<input name="department" maxlength="40" value="' + esc(a.department) + '">') +
    '<div class="row">' +
    field('Outfit', '<input type="color" name="color" value="' + esc(a.color) + '">') +
    field(
      'Look',
      '<select name="look">' +
        Array.from(
          { length: 8 },
          (_, i) =>
            '<option value="' +
            i +
            '" ' +
            (i === a.look ? 'selected' : '') +
            '>' +
            pad(i + 1) +
            '</option>'
        ).join('') +
        '</select>'
    ) +
    field(
      'Desk',
      '<select name="seat">' +
        Array.from(
          { length: max },
          (_, i) =>
            '<option value="' +
            i +
            '" ' +
            (i === a.seat ? 'selected' : '') +
            '>F' +
            (1 + Math.floor(i / 20)) +
            ' · ' +
            pad((i % 20) + 1) +
            '</option>'
        ).join('') +
        '</select>'
    ) +
    '</div>' +
    '<small>Choosing an occupied desk swaps the two workers.</small><div class="actions"><button class="secondary" data-action="close">Cancel</button><button id="saveWorker" class="primary">Save changes</button></div>'
  )
}
