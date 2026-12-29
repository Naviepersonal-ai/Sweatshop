import { drawPalace } from './palace.js'
import { createSpeech } from './speech.js'
import { avatar } from './sprites.js'
import { esc, icon, pad, status, blocked, active } from './format.js'
import { managerNote } from './chatter.js'
import { supervisor, duty, offPatrol } from './patrol.js'

const $ = (id) => document.getElementById(id)
export function executiveOffice({
  companion,
  people,
  order,
  sendTo,
  voices,
  mode,
  roomName,
  chats,
  personalities,
  inventory,
  toast,
  returnToFloor,
  openDesk,
  engineNote,
}) {
  const root = $('executive')
  root.innerHTML =
    '<div id="throneWing"><div class="royal-bar"><button id="returnFloor" class="square" title="Return to floor (Esc)" aria-label="Return to floor">' +
    icon('ArrowLeft', 19) +
    '</button>' +
    icon('Crown', 20) +
    '<h2>My office</h2><div class="spacer"></div><span id="royalMode"></span><button data-action="mia" title="Call Mia or send her home (J)" id="miaThrone">' +
    icon('Heart', 16) +
    'Mia <kbd>J</kbd></button></div>' +
    '<div id="courtStage"><canvas id="palace" aria-label="Your private office with a gold throne overlooking the city"></canvas></div>' +
    '<div class="court-footer"><button class="secondary" id="royalPhoto">' +
    icon('Camera') +
    'Take photo <kbd>2</kbd></button><button class="secondary" id="royalAlbum">' +
    icon('Images') +
    'Album <kbd>3</kbd></button><div class="spacer"></div><button id="endAudience">' +
    icon('DoorOpen') +
    'Dismiss</button></div></div>' +
    '<aside id="guestPanel"><div id="inviteList"><div class="titlebar"><h2>Summon a worker</h2><div class="spacer"></div>' +
    icon('Bell') +
    '</div>' +
    '<label class="search">' +
    icon('Search') +
    '<input id="findGuest" type="search" placeholder="Find across all rooms" aria-label="Find a worker to summon"></label>' +
    '<div class="scroll" id="visitors"></div><div id="royalRounds"></div></div>' +
    '<div id="guestChat" hidden><div class="titlebar"><button id="otherGuest">' +
    icon('ArrowLeft') +
    'Change guest</button><div class="spacer"></div><button class="square" title="Clear private chat" aria-label="Clear private chat" id="guestClear">' +
    icon('Trash2') +
    '</button></div>' +
    '<div id="guestCard"></div><div id="guestMessages" role="log" class="scroll"></div><div id="guestQuestion">' +
    '<button id="askReport" class="secondary">' +
    icon('Activity', 15) +
    'Status report</button><button class="secondary" id="guestDesk">' +
    icon('Monitor', 15) +
    'View desk</button><button class="secondary" id="guestCuff" title="Toggle cuffs (C)">Cuff</button>' +
    '<div class="chat-input"><textarea id="guestText" spellcheck="false" maxlength="1800" rows="2" aria-label="Private office message" placeholder="Talk privately…"></textarea><button id="guestSend" class="primary" aria-label="Send locally">' +
    icon('Send') +
    '</button></div>' +
    '<small id="royalEngine"></small></div></div></aside>'
  const cv = $('palace'),
    ctx = cv.getContext('2d', { alpha: false })
  const guest = () => people().find((a) => a.key === key)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const isOpen = () => !root.hidden
  let key = '',
    start = 0,
    frame,
    last = 0,
    greeting,
    overlay,
    width,
    height,
    dpr,
    sourceMode
  let conversation = 0,
    enteredAt = 0,
    leaving = 0,
    leaveTimer,
    helloTimer
  function draw(now) {
    const arrival = reduced.matches
      ? 1
      : leaving
        ? Math.max(0, 1 - (now - leaving) / 740)
        : Math.min(1, (now - start) / 1050)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const pos = drawPalace(ctx, {
      companion: companion(),
      width,
      height,
      time: now,
      entry: reduced.matches ? 1 : Math.min(1, (now - enteredAt) / 1500),
      arrival,
      leaving: !!leaving,
      guest: guest(),
      capture: false,
    })
    overlay.draw(now, width, height, () => pos)
  }
  function animate(now) {
    if (!isOpen()) return
    frame = requestAnimationFrame(animate)
    if (
      !width ||
      !height ||
      document.hidden ||
      now - last < (leaving || now - enteredAt < 1500 || now - start < 1200 ? 25 : 60)
    )
      return
    last = now
    draw(now)
  }
  function resize() {
    if (!isOpen()) return
    width = cv.clientWidth
    height = cv.clientHeight
    if (!width || !height) return
    dpr = Math.min(2, devicePixelRatio || 1)
    cv.width = Math.round(width * dpr)
    cv.height = Math.round(height * dpr)
    draw(performance.now())
  }
  new ResizeObserver(resize).observe($('courtStage'))
  function setSpeech(a) {
    const messages = chats.speech(mode(), key).filter((m) => !m.shared && m.start > start)
    overlay.update(a ? [a] : [], greeting ? [greeting, ...messages] : messages)
  }
  function inviteList() {
    const q = $('findGuest').value.trim().toLowerCase()
    const candidates = people()
      .filter((a) => !a.dismissed)
      .filter((a) =>
        [a.name, roomName(a.room), a.project, a.role, a.id].some((x) => x?.toLowerCase().includes(q))
      )
    const html =
      candidates
        .map(
          (a) =>
            '<button class="guest-row" data-guest="' +
            esc(a.key) +
            '" title="Summon ' +
            esc(a.name) +
            '">' +
            avatar(a) +
            '<div><b class="truncate">' +
            esc(a.name) +
            '</b><small class="truncate">' +
            esc(roomName(a.room)) +
            ' · ' +
            esc(a.project) +
            ' · ' +
            (a.seat >= 20 ? 'F' + (1 + Math.floor(a.seat / 20)) + ' / ' : '') +
            pad((a.seat % 20) + 1) +
            '</small>' +
            status(a.state) +
            '</div><span>' +
            icon('Bell', 15) +
            'Summon</span></button>'
        )
        .join('') ||
      '<div class="empty">' +
        icon('Users', 27) +
        '<b>' +
        (q ? 'No matching workers' : 'No workers to summon') +
        '</b><p>' +
        (q
          ? 'Try another project or name.'
          : people().length
            ? 'Rehire a worker from Crew.'
            : 'Choose Demo to visit with the sample crew.') +
        '</p></div>'
    if ($('visitors').dataset.last !== html) {
      $('visitors').innerHTML = html
      $('visitors').dataset.last = html
    }
    const state = order()
    if (state.dismissed) {
      $('royalRounds').innerHTML =
        '<div><b>Manager position open</b><p>Ellis is off the floor.</p><button class="text-link" data-action="manage">Open Manager</button></div>'
      return
    }
    const issue =
      !offPatrol(state) && !state.paused && people().find((a) => !a.dismissed && blocked(a.state))
    const report =
      offPatrol(state) || state.paused
        ? duty(state)
        : issue
          ? managerNote(issue)
          : people().filter((a) => active(a.state)).length + ' working across all rooms.'
    $('royalRounds').innerHTML =
      avatar(supervisor) +
      '<div><b>Ellis · Floor manager</b><p>' +
      esc(report) +
      '</p>' +
      (issue
        ? '<button class="text-link" data-guest-issue="' +
          esc(issue.key) +
          '">Summon ' +
          esc(issue.name) +
          icon('ArrowRight', 14) +
          '</button>'
        : '') +
      '</div>'
  }
  function refresh() {
    if (!isOpen()) return
    if (sourceMode !== mode()) return close()
    $('miaThrone').setAttribute('aria-pressed', String(companion()))
    const a = guest()
    if (key && !a) {
      choose(null)
      toast('This worker has left the office.')
      return
    }
    $('inviteList').hidden = !!a
    $('guestChat').hidden = $('endAudience').hidden = !a
    $('royalMode').textContent = mode() === 'demo' ? 'Demo · Private' : 'Live · Private'
    setSpeech(a)
    if (!a) return inviteList()
    const title =
      avatar(a) +
      '<div><h2 class="truncate">' +
      esc(a.name) +
      '</h2><small class="truncate">' +
      esc(roomName(a.room)) +
      ' · ' +
      esc(a.role) +
      '</small>' +
      status(a.state) +
      '</div>'
    if ($('guestCard').innerHTML !== title) $('guestCard').innerHTML = title
    $('guestCuff').textContent = a.cuffed ? 'Uncuff' : 'Cuff'
    const busy = chats.busy(mode(), a)
    const data = chats.history(mode(), a)
    const log = $('guestMessages')
    const html =
      data
        .map((m, i) =>
          m.from === 'you'
            ? '<div class="asked">' + esc(m.text) + '</div>'
            : '<button data-guest-replay="' +
              i +
              '">' +
              avatar(a) +
              '<span><b>' +
              esc(a.name) +
              (m.generated ? ' ' + icon('Sparkles', 13) : '') +
              '</b>' +
              esc(m.text) +
              '</span></button>'
        )
        .join('') +
      (busy
        ? '<div class="asked">' +
          esc(busy) +
          '</div><div class="typing">' +
          esc(a.name) +
          ' is typing…</div>'
        : !data.length
          ? '<div class="empty">' +
            icon('MessagesSquare', 24) +
            '<b>Private audience</b><p>Ask for a report or chat with ' +
            esc(a.name) +
            '. Try “back to work” to send them back to their desk.</p></div>'
          : '')
    if (log.dataset.last !== html) {
      log.innerHTML = html
      log.dataset.last = html
      log.scrollTop = log.scrollHeight
    }
    $('askReport').disabled = !!busy
    engineNote($('royalEngine'))
  }
  function clearTimers() {
    clearTimeout(helloTimer)
    clearTimeout(leaveTimer)
    leaving = 0
  }
  function choose(a, finished = false) {
    clearTimers()
    if (!finished) voices.stop()
    if (a?.dismissed) a = null
    key = a?.key || ''
    conversation++
    start = performance.now()
    greeting = a
      ? {
          start: start + (reduced.matches ? 0 : 980),
          until: start + 11000,
          key,
          text: personalities.greet(mode(), a),
          label: 'In game',
        }
      : null
    if (greeting)
      helloTimer = setTimeout(
        () => {
          if (greeting && isOpen()) voices.speak(a, greeting.text)
        },
        reduced.matches ? 0 : 980
      )
    $('guestText').value = ''
    $('guestMessages').replaceChildren()
    delete $('guestMessages').dataset.last
    $('findGuest').value = ''
    refresh()
    resize()
  }
  function open(a) {
    sourceMode = mode()
    if (!isOpen()) {
      enteredAt = performance.now()
      root.hidden = false
      $('office').inert = $('sidebar').inert = true
      document.body.classList.add('royal')
      $('myOffice').classList.add('active')
      document.querySelector('nav [data-action=office]').classList.remove('active')
      overlay = createSpeech(cv)
      frame = requestAnimationFrame(animate)
    }
    choose(a)
  }
  function close() {
    if (!isOpen()) return
    clearTimers()
    voices.stop()
    $('office').inert = $('sidebar').inert = false
    key = ''
    conversation++
    cancelAnimationFrame(frame)
    overlay.dispose()
    overlay = undefined
    root.hidden = true
    document.body.classList.remove('royal')
    $('myOffice').classList.remove('active')
    document.querySelector('nav [data-action=office]').classList.add('active')
    for (const id of ['guestCard', 'visitors', 'guestMessages', 'royalRounds']) {
      $(id).replaceChildren()
      delete $(id).dataset.last
    }
    $('guestText').value = $('findGuest').value = ''
  }
  async function send(question) {
    const a = guest()
    const text = question || $('guestText').value.trim()
    if (!a || !text || leaving) return
    if (!question) $('guestText').value = ''
    greeting = null
    const id = conversation
    try {
      const verb = sendTo(a, text, true)
      if (verb === 'busy') {
        if (!question) $('guestText').value = text
        return
      }
      if ((verb === 'stay' && !a.dismissed) || verb === 'rehire') clearTimeout(leaveTimer)
      if (['fire', 'work', 'leave'].includes(verb)) {
        clearTimeout(leaveTimer)
        leaveTimer = setTimeout(
          () => {
            if (id !== conversation) return
            leaving = performance.now()
            leaveTimer = setTimeout(
              () => {
                if (id === conversation) choose(null, true)
              },
              reduced.matches ? 0 : 760
            )
          },
          verb === 'fire' ? 1600 : 1150
        )
      }
    } catch {
      if (id === conversation) toast('Couldn’t generate a reply.')
    }
  }
  async function snap() {
    const button = $('royalPhoto')
    if (button.disabled || !isOpen()) return
    button.disabled = true
    const id = conversation
    try {
      draw(performance.now())
      await inventory.saveOffice(cv)
      if (id === conversation) toast('Throne room photo saved to album.')
    } catch {
      if (id === conversation) toast('Couldn’t save the photo. Check local storage.')
    } finally {
      button.disabled = false
    }
  }
  $('guestText').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (!e.repeat) send()
    }
  }
  $('findGuest').oninput = inviteList
  function cuff() {
    const a = guest()
    if (a) send(a.cuffed ? 'Cuffs off' : 'Cuffs on')
  }
  $('guestCuff').onclick = cuff
  $('guestSend').onclick = () => send()
  $('askReport').onclick = () => send('What are you doing?')
  $('guestDesk').onclick = () => openDesk(guest())
  $('guestClear').onclick = () => {
    const a = guest()
    if (!a) return
    greeting = null
    $('guestText').value = ''
    voices.stop()
    chats.clear(mode(), a)
  }
  $('returnFloor').onclick = returnToFloor
  $('royalPhoto').onclick = snap
  $('royalAlbum').onclick = () => inventory.key('3')
  $('otherGuest').onclick = $('endAudience').onclick = () => choose(null)
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button')
    if (!btn) return
    if (btn.dataset.guest) choose(people().find((a) => a.key === btn.dataset.guest))
    if (btn.dataset.guestReplay != null) {
      const a = guest(),
        m = a && chats.history(mode(), a)[+btn.dataset.guestReplay]
      if (m?.from === 'worker') chats.speak(mode(), a, m.text)
    }
  })
  return { refresh, open, close, isOpen, snap, guest, cuff }
}
