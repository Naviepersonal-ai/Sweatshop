import { api } from './api.js'
import { esc, icon, time } from './format.js'
import { createWindowShare } from './share.js'
import { activityScreen } from './activity-screen.js'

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
    '<button id="pcLatest">Latest</button>' +
    control('pcEarlier', 'Previous preview', 'ChevronLeft') +
    '<span id="pcCount"></span>' +
    control('pcLater', 'Next preview', 'ChevronRight') +
    control('pcExpand', 'Focus preview', 'Maximize') +
    '</div>' +
    '<div id="pcNotice" hidden role="status"></div>' +
    '<div id="pcPicture"><video id="pcVideo" muted playsinline hidden></video><div id="pcContent" tabindex="0"></div></div>' +
    '<div id="pcCaption"><span id="pcStamp"></span><div class="spacer"></div><button id="pcActivity">' +
    icon('Activity', 14) +
    'Activity</button>' +
    '<button id="pcPick" data-share-window title="Choose a window to watch locally until you leave this desk">' +
    icon('AppWindow', 15) +
    'Watch window</button>' +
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

export function createWorkView({ key, demo }) {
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
    focused = false
  const capturing = () => state === 'picking' || state === 'live'
  function note(message) {
    $('pcNotice').hidden = !message
    $('pcNotice').textContent = message || ''
  }
  const share = createWindowShare({
    video,
    changed(status) {
      if (closed) return
      state = status.state
      note(status.message)
      render()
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
    content.replaceChildren()
    markup = null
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
  const items = () => session?.items || []
  function render() {
    if (closed || !visible || !session || document.hidden) return
    const { agent, rows, error, progress, connected } = session
    const live = state === 'live',
      watching = capturing(),
      list = items()
    if (pinned && !list.some((i) => i.id === pinned)) pinned = null
    const item = pinned === 0 ? null : pinned ? list.find((i) => i.id === pinned) : list.at(-1)
    const index = list.indexOf(item)
    const canBrowse = !watching && !!item && list.length > 1
    const back = $('pcEarlier'),
      next = $('pcLater')
    back.hidden = next.hidden = $('pcCount').hidden = !canBrowse
    back.disabled = index <= 0
    next.disabled = index >= list.length - 1
    $('pcCount').textContent = index + 1 + ' / ' + list.length
    $('pcLatest').hidden = watching || pinned === null || !list.length
    $('pcActivity').hidden = watching || !item
    pick.hidden = demo || watching
    stop.hidden = !watching
    stop.textContent = live ? 'Stop watching' : 'Cancel'
    $('pcFrameLabel').innerHTML = watching
      ? icon('AppWindow') + (live ? 'Live window' : 'Choose a window')
      : item
        ? icon(item.type === 'image' ? 'Image' : 'CodeXml') +
          (item.type === 'image' ? 'Tool image' : 'Code edit')
        : icon('Activity') + (demo ? 'Demo activity' : 'Worker activity')
    $('pcStamp').textContent = watching
      ? live
        ? 'Chosen by you · Video only'
        : 'Waiting for selection…'
      : item
        ? (pinned ? 'Pinned' : 'Latest preview') + ' · ' + time(item.at)
        : 'Last report · ' + time(agent.lastAt)
    $('pcPrivacy').textContent = watching
      ? 'Local video · No audio or recording'
      : demo
        ? 'Demo · Simulated work'
        : 'Read only · Local previews'
    video.hidden = !live
    content.hidden = live
    if (watching) {
      if (wanted != null) reset()
      if (!live)
        updateContent(
          '<div class="pc-empty">' +
            icon('AppWindow', 36) +
            '<b>Choose one window</b><p>Pick the app showing this worker’s work. Leaving the monitor stops the video.</p></div>'
        )
      return
    }
    if (!item) {
      if (wanted !== null) reset()
      updateContent(activityScreen({ agent, rows, progress, demo, error, connected }))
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
    const list = items()
    const index = pinned == null ? list.length - 1 : list.findIndex((i) => i.id === pinned)
    const item = list[index + dir]
    if (item) show(item.id)
  }
  pick.onclick = () => {
    if (!demo && visible && !closed) share.start()
  }
  stop.onclick = () => share.stop()
  $('pcExpand').onclick = () => focus(!focused)
  $('pcLatest').onclick = () => show(null)
  $('pcActivity').onclick = () => show(0)
  $('pcEarlier').onclick = () => step(-1)
  $('pcLater').onclick = () => step(1)
  function visibility() {
    if (document.hidden) {
      share.stop()
      reset()
    } else render()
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
      if (!next) {
        share.stop()
        reset()
        note()
        if (focused) focus(false)
        $('pcPrivacy').textContent = 'Read only · Filtered previews'
      } else render()
    },
    close() {
      closed = true
      share.stop()
      reset()
      document.removeEventListener('visibilitychange', visibility)
    },
  }
}
