import { offPatrol, supervisor } from './patrol.js'
import { managerOrder, resolveTarget } from './orders.js'
import { managerNote } from './chatter.js'
import { avatar } from './sprites.js'
import { active, blocked, esc, icon, pad, resting } from './format.js'

const $ = (id) => document.getElementById(id)
const help =
  'Try “inspect desk 1”, “summon desk 2”, “who’s blocked?” or “pause patrol”. Name a worker to cuff, uncuff, whip, fire or rehire them. For me, try “cuff Ellis”, “go to your desk” or “resume patrol”.'
const names = (workers) =>
  workers
    .slice(0, 5)
    .map((a) => a.name)
    .join(', ') + (workers.length > 5 ? ' and ' + (workers.length - 5) + ' more' : '')
const button = (command, label) =>
  '<button class="secondary" data-order="' + command + '">' + label + '</button>'
const actions = {
  whip: ['Zap', 'Whip', 'Whip Ellis'],
  cuff: ['Hand', 'Cuff', 'Cuff Ellis'],
  uncuff: ['Hand', 'Uncuff', 'Uncuff Ellis'],
  fire: ['DoorOpen', 'Fire', 'Fire Ellis'],
  rehire: ['RotateCcw', 'Rehire', 'Rehire Ellis'],
  desk: ['Monitor', 'Send to desk', 'Go to your desk'],
  resume: ['Play', 'Resume', 'Resume patrol'],
}
function ellisButton(action, disabled = false) {
  const [symbol, label, title] = actions[action]
  return (
    '<button data-ellis-action="' +
    action +
    '" title="' +
    title +
    '"' +
    (disabled ? ' disabled' : '') +
    '>' +
    icon(symbol, 16) +
    label +
    '</button>'
  )
}
const defaults = () => ({ auto: true, paused: false, dismissed: false, cuffed: false, atDesk: false })
const fired = 'Ellis was fired. Rehire Ellis to resume patrol and chat.'
export function createManager({
  mode,
  crew,
  chats,
  act,
  summon,
  changed,
  portrait,
  voices,
  sound,
  whipEllis,
  error,
}) {
  const pane = $('managerView')
  pane.innerHTML =
    '<div class="titlebar"><button id="closeManager">' +
    icon('ArrowLeft', 16) +
    'Crew</button><div class="spacer"></div><button data-area="manager">' +
    icon('ChartNoAxesColumn', 16) +
    'Reports</button><button id="clearManager" class="square" title="Clear manager chat" aria-label="Clear manager chat">' +
    icon('Trash2', 16) +
    '</button></div>' +
    '<section id="ellisCard" aria-label="Manage Ellis"><div id="managerBadge"></div>' +
    '<div id="ellisActions" role="group" aria-label="Actions for Ellis"></div></section>' +
    '<div id="roundControls">' +
    button('pause patrol', 'Pause') +
    button('auto whip off', 'Auto whip') +
    button('report', 'Report') +
    '</div>' +
    '<div class="scroll" role="log" aria-label="Conversation with Ellis" id="managerLog"></div>' +
    '<div id="orders"><label for="orderTarget">Worker on this floor</label><select id="orderTarget"></select><div id="workerOrders"></div>' +
    '<div class="chat-input"><textarea id="managerInput" rows="2" spellcheck="false" maxlength="1800" aria-label="Message Ellis" placeholder="Give Ellis an order…"></textarea><button class="primary" id="managerSend" aria-label="Send to Ellis">' +
    icon('Send') +
    '</button></div>' +
    '<small>Game only · Type “help” for commands</small></div>'
  const picker = $('orderTarget'),
    input = $('managerInput')
  const isOpen = () => !pane.hidden
  const prefs = { demo: defaults(), live: defaults() }
  let ticket = 0,
    route = { id: 0, ...prefs[mode()] },
    pending = null,
    swing = null,
    notice = '',
    chosen = '',
    lastVisit = ''
  const current = () => crew().find((a) => a.key === chosen)
  function setRoute(job = null) {
    const p = prefs[mode()]
    pending = job
    swing = null
    route = { ...p, id: ++ticket, key: job?.key, paused: p.paused || offPatrol(p) }
  }
  function status() {
    if (route.dismissed) return 'Fired · Off the floor'
    if (route.cuffed) return route.atDesk ? 'Cuffed · Desk duty' : 'Cuffed · Patrol paused'
    if (route.atDesk) return 'Desk duty · Patrol paused'
    return route.paused ? 'Patrol paused' : lastVisit || 'Patrolling this floor'
  }
  function refresh() {
    const all = crew()
    if (pending && !all.some((a) => a.key === pending.key && !a.dismissed)) {
      setRoute()
      lastVisit = 'Order cancelled · worker left'
    }
    if (!isOpen()) return
    const a = current()
    const html =
      avatar(supervisor, portrait()) +
      '<div><h2>Ellis <small>Floor manager</small></h2><span class="truncate">' +
      esc(pending ? 'Walking to ' + all.find((w) => w.key === pending.key)?.name : status()) +
      '</span></div>'
    const patch = (node, content, scroll = false) => {
      if (node.dataset.content === content) return
      node.innerHTML = content
      node.dataset.content = content
      if (scroll) node.scrollTop = node.scrollHeight
    }
    patch($('managerBadge'), html)
    const { dismissed, cuffed, atDesk } = route
    $('ellisCard').classList.toggle('off-floor', dismissed)
    patch(
      $('ellisActions'),
      ellisButton('whip', dismissed) +
        ellisButton(cuffed ? 'uncuff' : 'cuff', dismissed) +
        ellisButton(dismissed ? 'rehire' : 'fire') +
        ellisButton(atDesk ? 'resume' : 'desk', dismissed || cuffed)
    )
    input.placeholder = dismissed ? 'Type “rehire Ellis” to bring him back' : 'Give Ellis an order…'
    const controls = $('roundControls').children
    controls[0].disabled = offPatrol(route)
    controls[1].disabled = controls[2].disabled = dismissed
    controls[0].dataset.order = route.paused ? 'resume patrol' : 'pause patrol'
    controls[0].textContent = route.paused ? 'Resume' : 'Pause patrol'
    controls[1].dataset.order = route.auto ? 'auto whip off' : 'auto whip on'
    controls[1].setAttribute('aria-pressed', String(route.auto))
    controls[1].textContent = 'Auto whip ' + (route.auto ? 'on' : 'off')
    controls[1].title =
      'Whip once per Lounge break and wake dozing characters. Waiting for a tool or approval never counts.'
    patch(
      picker,
      '<option value="">Choose a worker…</option>' +
        all
          .map(
            (w) =>
              '<option value="' +
              esc(w.key) +
              '">' +
              pad((w.seat % 20) + 1) +
              ' · ' +
              esc(w.name) +
              (w.dismissed ? ' · Off floor' : w.cuffed ? ' · Cuffed' : w.slacking ? ' · Dozing' : '') +
              '</option>'
          )
          .join('')
    )
    picker.value = a?.key || ''
    picker.disabled = offPatrol(route)
    patch(
      $('workerOrders'),
      !a
        ? button('who is blocked', 'Blockers') +
            button('who is slacking', 'Dozing') +
            button('help', 'Help')
        : a.dismissed
          ? button('rehire', 'Rehire')
          : button('inspect', 'Inspect') +
            button('summon', 'Summon') +
            button(a.cuffed ? 'uncuff' : 'cuff', a.cuffed ? 'Uncuff' : 'Cuff') +
            button('whip', 'Whip') +
            (a.slacking
              ? button('send them back to work', 'Wake up')
              : button('let them sleep', 'Nap')) +
            button('fire', 'Fire')
    )
    for (const b of $('workerOrders').children) b.disabled = dismissed || (!!a && offPatrol(route))
    const busy = !dismissed && chats.busy(mode(), supervisor)
    const history = chats.history(mode(), supervisor)
    const log = history
      .map((m, i) =>
        m.from === 'you'
          ? '<div class="asked">' + esc(m.text) + '</div>'
          : '<button class="ellis-line" data-ellis="' +
            i +
            (dismissed ? '" disabled>' : '" title="Play reply">') +
            avatar(supervisor, portrait()) +
            '<span><b>Ellis</b>' +
            esc(m.text) +
            '</span></button>'
      )
      .join('')
    patch(
      $('managerLog'),
      log +
        (busy ? '<div class="asked">' + esc(busy) + '</div><small>Ellis is typing…</small>' : '') +
        (notice || dismissed
          ? '<div class="managerNotice" role="status">' + esc(notice || fired) + '</div>'
          : '') ||
        '<div class="managerTip"><b>Ready for orders.</b><p>Give me a name or desk number. Try “inspect desk 1” or “who’s working?”</p><p>I check desks, wake dozing characters and whip once per break. Check the Lounge to see each replay.</p></div>',
      true
    )
  }
  function toggle(open, selection) {
    if (open === isOpen()) return
    pane.hidden = !open
    $('sidebar').classList.toggle('managing', open)
    $('openManager').classList.toggle('active', open)
    $('openManager').setAttribute('aria-expanded', String(open))
    if (open && selection) chosen = selection
    if (!open) voices.stop()
    refresh()
    changed()
  }
  function moved() {
    chosen = lastVisit = notice = input.value = ''
    setRoute()
    refresh()
  }
  function reset(source) {
    if (!Object.hasOwn(prefs, source)) return
    prefs[source] = defaults()
    if (mode() === source) moved()
  }
  // Dismissal and attempted swings are game events. Never fabricate a
  // manager reply after dismissal or a reaction before confirmed contact.
  function receipt(message, ok = false) {
    notice = message
    refresh()
    return ok
  }
  function self(action, text) {
    if (!Object.hasOwn(actions, action)) return false
    const p = prefs[mode()]
    if (p.dismissed && action !== 'rehire') return receipt(fired)
    let answer
    switch (action) {
      case 'fire':
        Object.assign(p, { dismissed: true, paused: false, cuffed: false, atDesk: false })
        chats.cancel(mode(), supervisor)
        voices.stop()
        break
      case 'rehire':
        if (!p.dismissed) return receipt('Ellis is already on the floor.')
        p.dismissed = false
        answer = 'Rehired. I’m back on patrol.'
        break
      case 'whip':
        sound.prepareSound()
        if (!whipEllis?.()) return receipt('Can’t swing at Ellis right now. Try again on the floor.')
        return receipt('Whip swing aimed at Ellis.', true)
      case 'cuff':
        if (p.cuffed) return receipt('Ellis is already cuffed.')
        p.cuffed = true
        answer = 'I’m cuffed. Patrol paused until you uncuff me.'
        break
      case 'uncuff':
        if (!p.cuffed) return receipt('Ellis is already uncuffed.')
        p.cuffed = false
        answer =
          'I’m uncuffed. ' +
          (p.atDesk
            ? 'Still on desk duty.'
            : p.paused
              ? 'Still holding position.'
              : 'I’m back on patrol.')
        break
      case 'desk':
        if (p.cuffed) return receipt('Uncuff Ellis before sending him to his desk.')
        if (p.atDesk) return receipt('Ellis is already on desk duty.')
        p.atDesk = true
        answer = 'I’m heading to my desk. Say “resume patrol” to send me back out.'
        break
      case 'resume':
        if (p.cuffed) return receipt('Uncuff Ellis to resume patrol.')
        p.paused = p.atDesk = false
        answer = 'I’m back on patrol.'
        break
    }
    lastVisit = notice = ''
    setRoute()
    changed()
    refresh()
    if (answer) {
      sound.prepareSound()
      chats.direct(mode(), supervisor, text || actions[action][2], { answer }).catch(error)
    }
    return true
  }
  function hit(text) {
    if (route.dismissed || typeof text !== 'string' || !text.trim()) return false
    notice = ''
    chats.report(mode(), supervisor, text, false, 'reaction')
    return true
  }
  function instruction({ verb, target }) {
    const all = crew(),
      workers = all.filter((a) => !a.dismissed)
    const pref = prefs[mode()]
    const report = () => {
      const working = workers.filter((a) => active(a.state))
      return workers.length
        ? working.length +
            ' of ' +
            workers.length +
            ' on this floor working' +
            (working.length ? ' · ' + names(working) : '') +
            '. ' +
            workers.filter((a) => blocked(a.state)).length +
            ' blocked.'
        : 'No characters on this floor.'
    }
    switch (verb) {
      case 'help':
        return help
      case 'unknown':
        return 'I can’t run that order. ' + help
      case 'chat':
        return ''
      case 'duty':
        if (pref.cuffed) return 'I’m cuffed. Patrol is paused.'
        if (pref.atDesk) return 'I’m on desk duty. Say “resume patrol” to send me back out.'
        return pending
          ? 'I’m walking to ' + all.find((a) => a.key === pending.key)?.name + '.'
          : pref.paused
            ? 'I’m holding position.'
            : 'I’m checking desks. ' + (lastVisit ? lastVisit + '.' : '')
      case 'report':
        return report()
      case 'slackers': {
        const sleepy = workers.filter((a) => a.slacking)
        return sleepy.length
          ? 'Dozing on this floor · ' + names(sleepy) + '.'
          : 'Nobody is dozing on this floor.'
      }
      case 'blockers': {
        const stuck = workers.filter((a) => blocked(a.state))
        return stuck.length
          ? names(stuck) + '. ' + managerNote(stuck[0])
          : 'No blockers reported on this floor.'
      }
      case 'leading': {
        const leader = all.find((a) => a.crowned)
        return leader
          ? leader.name + ' has the crown with ' + leader.calls + ' recorded tool calls in ten minutes.'
          : 'No crowned worker on this floor.'
      }
      case 'pause':
        if (offPatrol(pref)) return 'Patrol is already paused.'
        pref.paused = true
        setRoute()
        lastVisit = ''
        return 'Holding position. Say “resume patrol” when you need me.'
      case 'autoOff':
      case 'autoOn':
        pref.auto = verb === 'autoOn'
        setRoute(pending?.verb === 'inspect' ? pending : null)
        return pref.auto
          ? 'Auto whip is on. I’ll whip once per break and wake dozing characters on patrol.'
          : 'Auto whip is off. I’ll only whip on a direct order.'
    }
    if (pref.cuffed) return 'I’m cuffed. Uncuff me before giving me a floor order.'
    if (pref.atDesk) return 'I’m on desk duty. Say “resume patrol” before giving me a floor order.'
    const a = resolveTarget(all, target, chosen)
    if (!a)
      return 'I need one worker on this floor. Pick someone below or give me their exact name or desk number.'
    chosen = a.key
    if (a.dismissed && verb !== 'rehire')
      return a.name + ' is off the floor. Say “rehire ' + a.name + '” to bring them back.'
    if (verb === 'inspect' || verb === 'whip') {
      setRoute({ key: a.key, verb })
      return 'Heading to desk ' + ((a.seat % 20) + 1) + ' to ' + verb + ' ' + a.name + '.'
    }
    if (verb === 'summon') {
      if (pending?.key === a.key) setRoute()
      return summon(a)
        ? a.name + ' is walking to your office.'
        : 'The door is busy. Try again once the walkway is clear.'
    }
    if (verb === 'rehire' && !a.dismissed) return a.name + ' is already on the floor.'
    if (!act(a, verb)) return 'That order isn’t available for this worker.'
    const result = {
      cuff: ' is cuffed.',
      uncuff: ' is uncuffed.',
      fire: ' is off the floor. Use “rehire” to bring them back.',
      rehire: ' is back on the floor.',
      leave: ' is back at the desk.',
      work: ' is awake at the desk.',
      sleep: ' is dozing.',
    }
    return a.name + result[verb]
  }
  async function send(request) {
    const text = (request || input.value).trim()
    if (!text) return input.focus()
    const order = managerOrder(text)
    if (order.verb === 'chat' && chats.busy(mode(), supervisor)) return
    if (!request) input.value = ''
    if (order.verb === 'self') return self(order.action, text)
    if (route.dismissed) {
      if (order.verb === 'rehire' && !order.target) return self('rehire', text)
      return receipt(fired)
    }
    if (order.verb === 'resume') return self('resume', text)
    notice = ''
    sound.prepareSound()
    const answer = instruction(order)
    changed()
    if (order.verb === 'summon' && !isOpen()) voices.speak(supervisor, answer, true)
    await chats.direct(mode(), supervisor, text, {
      answer,
      fallback: 'I’m here, boss. Want a report or a desk check?',
      activity: status(),
    })
  }
  function visit(i, key) {
    if (offPatrol(route) || (pending && pending.key !== key) || (route.paused && !pending)) return false
    const a = crew().find((w) => w.key === key && w.seat % 20 === i && !w.dismissed)
    if (!a) return false
    lastVisit = 'Checked ' + a.name
    const requested = pending?.key === key
    if (requested && pending.verb === 'inspect') {
      pending = null
      route = { ...route, key: undefined }
      chats.report(
        mode(),
        supervisor,
        'Desk ' +
          (i + 1) +
          ' · ' +
          managerNote(a) +
          (a.slacking ? ' Dozing in game.' : '') +
          (a.cuffed ? ' Cuffs on.' : '')
      )
      return false
    }
    // Once a worker enters the Lounge, its one break contact belongs to
    // the break sheet. Recheck at impact if that happens during wind-up.
    swing = requested || (route.auto && a.slacking && !resting(a.state)) ? { i, key, requested } : null
    refresh()
    return !!swing
  }
  function impact(i, key) {
    if (offPatrol(route) || !swing || swing.i !== i || swing.key !== key) return
    const { requested } = swing
    swing = null
    const a = crew().find((w) => w.key === key && w.seat % 20 === i && !w.dismissed)
    if (!a || (!requested && (!a.slacking || resting(a.state) || !route.auto || route.paused))) return
    if (pending?.key === key) {
      pending = null
      route = { ...route, key: undefined }
    }
    lastVisit = (a.slacking ? 'Woke ' : 'Visited ') + a.name
    sound.snapWhip()
    act(a, 'work')
    chats.report(mode(), supervisor, a.name + ' is awake at desk ' + (i + 1) + '.', false)
    if (sound.soundEnabled()) voices.speak(supervisor, 'Get back to work!', true)
    return a
  }
  picker.onchange = () => {
    chosen = picker.value
    refresh()
    picker.blur()
  }
  $('closeManager').onclick = () => toggle(false)
  $('clearManager').onclick = () => {
    voices.stop()
    notice = ''
    chats.clear(mode(), supervisor)
    input.value = ''
  }
  $('managerSend').onclick = () => send().catch(error)
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (!e.repeat) send().catch(error)
    }
  }
  pane.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b || b.disabled) return
    if (b.dataset.ellisAction) self(b.dataset.ellisAction)
    if (b.dataset.order) send(b.dataset.order).catch(error)
    if (!route.dismissed && b.dataset.ellis != null) {
      const m = chats.history(mode(), supervisor)[Number(b.dataset.ellis)]
      if (m?.from === 'worker') chats.speak(mode(), supervisor, m.text)
    }
  })
  return {
    isOpen,
    toggle,
    moved,
    reset,
    self,
    hit,
    refresh,
    visit,
    impact,
    current,
    cuff: () => send(current()?.cuffed ? 'uncuff' : 'cuff').catch(error),
    order: () => route,
  }
}
