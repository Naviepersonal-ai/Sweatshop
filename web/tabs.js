import { esc, icon, mark } from './format.js'
import { getPreference, preferenceId, setPreference } from './preferences.js'

const projectOf = (room) => room.projectKey || room.project

// Only the tab strip and its picker use this view. Activity, messages and
// office links still use the complete snapshot, including the closed rooms.
export function roomTabs(mode, rooms, project = '') {
  const key = mode === 'live' ? 'closedLive' : 'closedDemo'
  const ids = new Set(getPreference(key, []))
  const open = [],
    closed = []
  for (const room of rooms) {
    if (ids.size && ids.has(preferenceId(room.id))) closed.push(room)
    else open.push(room)
  }
  const projects = new Map(open.map((room) => [projectOf(room), room.project]))
  if (!projects.has(project)) project = ''
  const matches = (room) => !project || projectOf(room) === project
  const visible = open.filter(matches)
  // Count the full project so closing the sixth tab doesn't remove the other
  // close buttons. Keep one destination in the current filter.
  const canClose = visible.length > 1 && visible.length + closed.filter(matches).length > 5

  function hide(id) {
    const index = visible.findIndex((room) => room.id === id)
    if (!canClose || index < 0) return
    ids.add(preferenceId(id))
    setPreference(key, [...ids].slice(-512))
    return (visible[index + 1] || visible[index - 1]).id
  }
  function reveal(id) {
    const room = rooms.find((r) => r.id === id)
    if (!room) return project
    if (ids.delete(preferenceId(id))) setPreference(key, [...ids])
    return matches(room) ? project : ''
  }
  function revealAll() {
    setPreference(key, [])
  }
  return { visible, closed, projects, project, canClose, hide, reveal, revealAll }
}

export function summonList(rooms, label) {
  return (
    '<p>Closing a tab keeps its room and activity intact. Summon a tab to visit that room.</p>' +
    '<div class="actions"><button class="secondary" data-action="summonAll">' +
    icon('RotateCcw', 15) +
    'Summon all (' +
    rooms.length +
    ')</button></div><div class="closed-rooms">' +
    rooms
      .map(
        (room) =>
          '<button data-summon-room="' +
          esc(room.id) +
          '">' +
          mark(room.provider) +
          '<span>' +
          esc(label(room)) +
          '<small>' +
          esc(room.project + ' · ' + room.session.slice(-6)) +
          '</small></span><span>Summon</span>' +
          icon('ArrowUpRight', 15) +
          '</button>'
      )
      .join('') +
    '</div>'
  )
}
