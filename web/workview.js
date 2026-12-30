import { api } from './api.js'
import { esc, icon, time } from './format.js'
import { createWindowShare } from './share.js'
import { activityScreen } from './activity-screen.js'
import { captureWindowStill, disposeWindowStill } from './window-still.js'
import { createReportStill } from './report-still.js'

const lifetime = 600_000

const $ = (id) => document.getElementById(id)
const control = (id, label, symbol) =>
  '<button id="' +
  id +
  '" aria-label="' +
  label +
  '" title="' +
  label +
  '">' +
  icon(symbol, 15) +
  '</button>'
export function workViewHTML() {
  return (
    '<section id="pcScreen" aria-label="Worker screen">' +
    '<div id="pcViewBar"><strong id="pcFrameLabel"></strong><div class="spacer"></div>' +
    '<button id="pcLatest">Follow latest</button>' +
    control('pcEarlier', 'Previous preview', 'ChevronLeft') +
    '<span id="pcCount"></span>' +
    control('pcLater', 'Next preview', 'ChevronRight') +
    control('pcExpand', 'Focus preview', 'Maximize') +
    '</div>' +
    '<div id="pcNotice" hidden role="status"></div>' +
    '<div id="pcPicture"><video id="pcVideo" muted playsinline hidden></video><div id="pcContent" tabindex="0"></div></div>' +
    '<div id="pcCaption"><span id="pcStamp"></span><span id="pcExpires" hidden></span><div class="spacer"></div><button id="pcActivity">' +
    icon('Activity', 14) +
    'Activity</button>' +
    '<button id="pcPick" data-share-window title="Optional video of your own app window. Use Agents above to switch subagents.">' +
    icon('AppWindow', 15) +
    '<span>Watch my window</span></button>' +
    '<button id="pcSnap" hidden title="Take one temporary snapshot and stop video">' +
    icon('Camera', 15) +
    'Take snapshot</button>' +
    '<button id="pcDiscard" hidden>' +
    icon('Trash2', 14) +
    'Delete now</button>' +
    '<button id="pcStop" hidden>Stop watching</button></div></section>'
  )
}

function codeFrame(edit, phase) {
  const title =
    phase === 'error' ? 'Failed edit' : phase === 'returned' ? 'Tool returned' : 'Requested edit'
  const code = edit.lines
    .map(
      (l) =>
        '<div class="diff-' +
        l.type +
        '"><i>' +
        { add: '+', remove: '−', context: ' ' }[l.type] +
        '</i><code>' +
        esc(l.text) +
        '</code></div>'
    )
    .join('')
  return (
    '<div class="pc-file"><div>' +
    icon('FileCode2', 15) +
    '<b class="truncate">' +
    esc(edit.path) +
    '</b><span>+' +
    edit.added +
    '</span><em>−' +
    edit.removed +
    '</em></div>' +
    '<div class="pc-diff">' +
    code +
    '</div><small>' +
    title +
    ' · ' +
    (edit.truncated ? 'Partial or redacted excerpt' : 'Recorded changes') +
    '</small></div>'
  )
}

// Keep the last tool photo in view alongside newer terminal reports.
// For edits, return to activity when a later command starts.
function currentFrame(items, rows) {
  if (items.at(-1)?.type === 'image') return items.at(-1)
  if (!items.length || !rows?.length) return null
  const observedAt = (r) => Math.max(r.at, r.endedAt ?? 0)
  const latest = rows.reduce((a, b) => (!a || observedAt(b) >= observedAt(a) ? b : a), null)
  return items.findLast((frame) => frame.rowId === latest.id)
}

// No simulated desktop. If the provider has no images, show stills of
// actual tool reports and edits, each with its original timestamp.
function reportItems(rows, items, now) {
  return (rows || [])
    .filter((row) => row.at + lifetime > now)
    .map(
      (row) =>
        items.find((item) => item.rowId === row.id) || {
          type: 'report',
          id: 'report-' + row.id,
          row,
          at: row.endedAt ?? row.at,
          expires: row.at + lifetime,
        }
    )
    .sort((a, b) => a.at - b.at)
    .slice(-16)
}

export function createWorkView({ key, demo, tab }) {
  const view = $('pcScreen'),
    content = $('pcContent'),
    video = $('pcVideo'),
    pick = $('pcPick'),
    stop = $('pcStop')
  let session,
    visible = true,
    closed = false,
    pinned = null,
    media = null,
    markup = null,
    wanted = null,
    serial = 0,
    state = 'idle',
    focused = false,
    oneShot = false,
    still = null,
    expiryTimer,
    showing = null,
    list = []
  const capturing = () => state === 'picking' || state === 'live'
  const snapshots = () => session?.tab === 'snapshots'
  function note(message) {
    $('pcNotice').hidden = !message
    $('pcNotice').textContent = message || ''
  }
  const share = createWindowShare({
    video,
    changed(status) {
      if (closed) return
      state = status.state
      if (!capturing()) oneShot = false
      note(
        state === 'picking'
          ? oneShot
            ? 'Choose a window for one temporary picture. Sharing will stop after capture.'
            : 'Select one of your windows for local video. To see a subagent instead, cancel and choose Agents.'
          : status.message
      )
      render()
      if (state === 'live' && oneShot) takePhoto()
    },
  })
  function focus(on) {
    focused = on
    $('pcWorkspace').classList.toggle('pc-focused', on)
    const b = $('pcExpand')
    b.innerHTML = icon(on ? 'Minimize' : 'Maximize', 15)
    b.title = on ? 'Show tool feed' : 'Focus preview'
    b.setAttribute('aria-label', b.title)
    $('pcFollow').hidden = on
  }
  function reset() {
    serial++
    wanted = null
    media = null
    content.querySelector('img')?.removeAttribute('src')
    disposeWindowStill(content.querySelector('canvas[data-source="report"]'))
    content.replaceChildren()
    markup = null
  }
  function discard() {
    disposeWindowStill(still?.canvas)
    still = null
  }
  function takePhoto() {
    let canvas
    try {
      canvas = captureWindowStill(video)
    } catch {
      share.stop()
      note('No picture arrived. Restore the window and try again.')
      return
    }
    share.stop()
    if (!snapshots()) tab('snapshots')
    discard()
    still = { at: Date.now(), type: 'window', id: 'window', canvas }
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', 'Snapshot of your chosen window')
    show(null)
  }
  function displayCanvas(canvas, source) {
    canvas.dataset.source = source
    canvas.title = 'Click to toggle actual size'
    canvas.onclick = () => canvas.classList.toggle('pc-native')
    content.replaceChildren(canvas)
  }
  function updateContent(html) {
    if (markup === html) return
    markup = html
    const top = content.scrollTop
    content.innerHTML = html
    content.scrollTop = top
  }
  async function fetchFrame(item) {
    reset()
    wanted = item.id
    const ticket = serial
    updateContent('<div class="pc-empty">Loading preview…</div>')
    try {
      const { frame } = await api('monitor', { key, frame: item.id })
      if (closed || ticket !== serial || !visible || document.hidden) return
      if (!frame) throw new Error()
      media = frame
      render()
    } catch {
      if (closed || ticket !== serial) return
      media = { error: true }
      updateContent(
        '<div class="pc-empty">Preview unavailable<button id="pcRetry">Try again</button></div>'
      )
      $('pcRetry').onclick = () => fetchFrame(item)
    }
  }
  function refreshList(now) {
    clearTimeout(expiryTimer)
    if (still && still.at + lifetime <= now) discard()
    const items = session.items.filter((item) => item.at + lifetime > now)
    const photos = items.filter((item) => item.type === 'image')
    const count = $('pcImageCount')
    count.hidden = !photos.length
    count.textContent = String(photos.length)
    if (!visible) list = photos
    else if (!snapshots()) list = items
    else if (still) list = [still]
    else if (photos.length) list = photos
    else list = reportItems(session.rows, items, now)
    // Do not rely on the feed to clear a pinned image. An agent can stop,
    // or the local service can disconnect while this monitor stays open.
    if (list.length) {
      const deadline = Math.min(
        ...list.map((item) => item.expires ?? item.at + lifetime),
        ...photos.map((item) => item.at + lifetime)
      )
      expiryTimer = setTimeout(render, Math.max(1, deadline - now))
    }
  }
  function render() {
    if (closed || !session || document.hidden) return
    const { agent, rows, error, progress, connected } = session
    refreshList(Date.now())
    if (!visible) return
    const live = state === 'live',
      watching = capturing()
    if (!list.length || (pinned && !list.some((i) => i.id === pinned))) pinned = null
    const item =
      pinned === 0
        ? null
        : pinned
          ? list.find((i) => i.id === pinned)
          : snapshots()
            ? list.at(-1)
            : currentFrame(list, rows)
    showing = item?.id
    const index = list.indexOf(item)
    const canBrowse = !watching && !!item && list.length > 1
    const back = $('pcEarlier'),
      next = $('pcLater')
    back.hidden = next.hidden = $('pcCount').hidden = !canBrowse
    back.disabled = index <= 0
    next.disabled = index >= list.length - 1
    $('pcCount').textContent = index + 1 + ' / ' + list.length
    $('pcLatest').hidden = watching || pinned === null || !list.length
    $('pcActivity').hidden = snapshots() || watching || !list.length
    $('pcActivity').innerHTML = item
      ? icon('Activity', 14) + 'Activity'
      : icon('Images', 14) + 'Last preview'
    $('pcActivity').onclick = () => show(item ? 0 : (list.at(-1)?.id ?? null))
    pick.hidden = demo || watching
    pick.querySelector('span').textContent = snapshots() ? 'Snap my window' : 'Watch my window'
    pick.title = snapshots()
      ? 'Choose one window, take a picture and stop sharing'
      : 'Optional local window video'
    $('pcSnap').hidden = !live || oneShot
    $('pcDiscard').hidden = !still || watching
    stop.hidden = !watching
    stop.textContent = live ? 'Stop watching' : 'Cancel'
    const labels = {
      window: ['Camera', 'Your window'],
      report: ['SquareTerminal', 'Report snapshot'],
      image: ['Image', 'Tool image'],
      edit: ['CodeXml', 'Code edit'],
    }
    $('pcFrameLabel').innerHTML = live
      ? icon('AppWindow') + 'Your shared window'
      : item
        ? icon(labels[item.type][0]) + labels[item.type][1]
        : snapshots()
          ? icon('Images') + 'Snapshots'
          : icon('Activity') + (demo ? 'Demo activity' : 'Agent activity')
    $('pcStamp').textContent = live
      ? 'Chosen by you · Video only'
      : item
        ? (pinned ? 'Pinned · ' : '') + time(item.at)
        : 'Last report · ' + time(agent.lastAt)
    $('pcExpires').hidden = live || !item
    $('pcExpires').textContent = item ? 'Clears at ' + time(item.expires ?? item.at + lifetime) : ''
    $('pcPrivacy').textContent = live
      ? 'Local video · No audio'
      : still
        ? 'Window snapshot · Clears on exit or after 10 min'
        : item?.type === 'report'
          ? 'Tool report · No agent image available'
          : item?.type === 'image'
            ? 'Agent image · Temporary copy · 10 min'
            : demo
              ? 'Demo · Simulated work'
              : 'Read only · Local previews'
    video.hidden = !live
    content.hidden = live
    // The picker can remain open while the worker receives new reports.
    // Keep processing previews until there is actual video to show.
    if (live) {
      if (wanted != null || content.childElementCount) reset()
      return
    }
    if (!item) {
      if (wanted !== null) reset()
      if (snapshots()) {
        updateContent(
          '<div class="pc-empty">' +
            icon('Images', 30) +
            '<b>No recent snapshots</b><p>Images and tool reports appear here automatically. Temporary copies expire after 10 minutes.</p></div>'
        )
      } else updateContent(activityScreen({ agent, rows, progress, demo, error, connected }))
      return
    }
    if (item.type === 'report' || item.type === 'window') {
      const token = item.type === 'window' ? item.canvas : JSON.stringify(item.row)
      if (wanted !== token) {
        reset()
        wanted = token
        displayCanvas(still?.canvas ?? createReportStill(agent, item.row), item.type)
      }
      return
    }
    if (wanted !== item.id) {
      if (!document.hidden) fetchFrame(item)
      return
    }
    if (!media || media.error) return
    if (media.edit) updateContent(codeFrame(media.edit, item.phase))
    else if (media.image && !content.querySelector('img')) {
      const image = document.createElement('img')
      image.alt = 'Tool image from ' + agent.name + ' at ' + time(item.at)
      image.draggable = false
      image.title = 'Click to toggle actual size'
      image.onclick = () => image.classList.toggle('pc-native')
      image.onerror = () => {
        if (content.contains(image)) updateContent('<div class="pc-empty">Unsupported image</div>')
      }
      image.src = media.image
      content.replaceChildren(image)
    }
  }
  function show(id) {
    if (closed) return
    if (capturing()) share.stop()
    note()
    pinned = id
    render()
  }
  function step(dir) {
    const index = list.findIndex((i) => i.id === showing)
    const item = list[index + dir]
    if (item) show(item.id)
  }
  pick.onclick = () => {
    if (demo || !visible || closed || capturing()) return
    oneShot = snapshots()
    share.start()
  }
  $('pcSnap').onclick = takePhoto
  $('pcDiscard').onclick = () => {
    discard()
    show(null)
  }
  stop.onclick = () => share.stop()
  $('pcExpand').onclick = () => focus(!focused)
  $('pcLatest').onclick = () => show(null)
  $('pcEarlier').onclick = () => step(-1)
  $('pcLater').onclick = () => step(1)
  function visibility() {
    // The share controller checks native visibility before ending a
    // selection. macOS also sends visibilitychange for a covering window.
    if (document.hidden) clearView()
    else render()
  }
  function clearView() {
    clearTimeout(expiryTimer)
    discard()
    list = []
    reset()
  }
  document.addEventListener('visibilitychange', visibility)
  return {
    update(s) {
      session = s
      render()
    },
    show,
    setVisible(next) {
      visible = next
      view.hidden = !next
      share.stop()
      clearView()
      pinned = null
      note()
      if (!next) {
        if (focused) focus(false)
        $('pcPrivacy').textContent = 'Read only · Filtered previews'
      }
      render()
    },
    close() {
      closed = true
      share.stop()
      clearView()
      document.removeEventListener('visibilitychange', visibility)
    },
  }
}
