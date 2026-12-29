// A local character for each desk. This module has no transport, provider
// handles or persistence. Return plain text for the renderer to display.
const maxThreads = 128
const maxMessages = 40
const work = {
  starting: 'The session is starting.',
  working: 'The latest report says I’m working.',
  editing: 'The last report shows a file edit.',
  testing: 'The last report shows a test run.',
  running: 'The last report shows a command running.',
  waiting: 'The desk is waiting for another agent.',
  approval: 'There’s a request for approval. Review it in the original coding app.',
  stopped: 'The session stopped.',
  completed: 'The last task was marked complete.',
  failed: 'The latest task reported a failure.',
  disconnected: 'The connection dropped. I can’t verify current activity.',
  unknown: 'There’s no fresh activity to report.',
}

function personality(agent) {
  let seed = 0
  for (const c of [agent.name, agent.role, agent.key].join('|')) {
    seed = (Math.imul(seed, 31) + c.codePointAt(0)) >>> 0
  }
  const specialties = [
    [/test|qa|review|debug/i, 'I keep a tiny trophy for bugs caught before lunch.'],
    [/design|front|graphic/i, 'One pixel off? I’ll spot it from the other side of the office.'],
    [/backend|database|build/i, 'I like a quiet log and a very boring deployment.'],
    [/research|plan|lead/i, 'I’ve got a checklist for my checklists.'],
    [/write|editor/i, 'My backspace key has the most miles on it.'],
  ]
  const quirk =
    specialties.find(([pattern]) => pattern.test(agent.role))?.[1] ??
    [
      'My favorite key is Escape.',
      'I collect keyboard shortcuts.',
      'I like my windows tiled just so.',
      'My desk plant is the team mascot.',
    ][seed % 4]
  const food = ['noodles', 'tacos', 'dumplings', 'pizza', 'sandwiches', 'sushi', 'pasta', 'curry'][
    seed % 8
  ]
  return { seed, quirk, food }
}

const perspectives = [
  'Can we try it on one desk first?',
  'What would a first-time user see?',
  'I’d start with the smallest version we can show.',
  'What’s the one thing that has to work?',
  'I’m curious how it holds up on a busy day.',
  'How would we know if it helped?',
  'I’d put a sketch on the whiteboard first.',
  'Can we compare two versions side by side?',
]

function status(agent) {
  const report = Object.hasOwn(work, agent.state) ? work[agent.state] : work.unknown
  const tool = agent.tool || agent.history?.find((e) => e.tool)?.tool
  return report + (tool ? ' Last tool seen was ' + tool + '.' : '')
}

function score(agent) {
  const n = agent.calls
  if (!Number.isInteger(n) || n < 0) return 'No live call count for this desk.'
  const rank = agent.rank > 0 ? 'Rank #' + agent.rank + (agent.crowned ? ' 👑' : '') : 'Unranked'
  return (
    rank +
    ' with ' +
    n +
    ' observed tool ' +
    (n === 1 ? 'call' : 'calls') +
    ' in the last 10 minutes. That measures activity only.'
  )
}

const normalize = (text) => text.toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ').trim()
const meeting = /\b(?:stand[ -]?up|meeting|meet|sync|huddle|briefing|all hands)\b/
const lunch =
  /\b(?:lunch|dinner|breakfast|pizza|food|snacks?|eat|hungry|takeout|tacos?|noodles|dumplings|sushi)\b/
const time =
  /\b(?:noon|midnight|in \d{1,3} (?:minutes?|mins?|hours?|hrs?)|(?:[01]?\d|2[0-3])(?::[0-5]\d(?: ?[ap]m)?| ?[ap]m))\b/
function timeSlot(text) {
  return (
    text.match(time)?.[0] ||
    text.match(/\b(?:at|to|make it) ([01]?\d|2[0-3])\b/)?.[1] ||
    text.match(/\b(?:tomorrow|tonight)\b/)?.[0]
  )
}

const jokes = [
  'Why did the keyboard take a day off? Too many shifts.',
  'My code and I had a disagreement. We resolved it in a branch office.',
  'The printer joined the band. It already knew how to jam.',
  'I told the computer to rest. It opened a thousand tabs instead.',
  'My mouse asked for a raise. It said it was tired of working for clicks.',
]

// Only repeat a short, plain-language subject from the announcement itself.
// No private message, file content or command is used for a public reaction.
function subject(text) {
  const phrase = text
    .replace(
      /^(?:(?:hey|hi|yo|team|everyone|everybody|all|guys|announcement|heads up|psa|office)[,!: ]+)+/i,
      ''
    )
    .replace(/^(?:what (?:about|do you think (?:of|about))|how about|thoughts on) /i, '')
    .replace(/[?!.]+$/, '')
  if (
    !/^[\p{L}\p{M}][\p{L}\p{M} ’'-]{2,42}$/u.test(phrase) ||
    /\b(?:token|secret|key|password|passcode|private)\b/i.test(phrase)
  )
    return ''
  return '“' + phrase + '”'
}

// The public feed supplies only the previous announcement. Each private thread
// uses its own preceding message, even if the same worker is in both chats.
function respond(agent, text, thread, context = {}, nickname = '') {
  const shared = !thread
  const { seed, quirk, food } = personality(agent)
  const turn = shared ? (Number.isSafeInteger(context.turn) ? context.turn : 0) : thread.turn++
  const index = shared && Number.isSafeInteger(context.index) ? context.index : seed
  const choose = (...items) => items[Math.abs(index + turn) % items.length]
  const perspective = choose(...perspectives)
  const q = normalize(text)
  const prior = shared ? context.previous : thread.messages.at(-2)?.text
  const previous = typeof prior === 'string' ? normalize(prior.slice(0, 1800)) : ''
  const followUp =
    /^(?:and you|what about you|how about you|what do you think|why|again|one more|another one|tell me more|what about now|how about now|any change|still|when|what time|where)[?!. ]*$|^(?:actually|instead|move it|make it)\b/.test(
      q
    )
  const topic = followUp && previous ? previous : q
  const who = thread?.nickname ? ', ' + thread.nickname : ''
  const role = agent.role || 'Agent'
  const name = agent.name || role
  const floor = Math.floor(agent.seat / 20) + 1
  const desk = Number.isSafeInteger(agent.seat)
    ? 'Floor ' + floor + ', desk ' + ((agent.seat % 20) + 1)
    : 'My desk'
  const intro = name + ' here. ' + role + (agent.project ? ' on ' + agent.project : '') + '.'
  const report = (message) =>
    shared ? choose(message, name + ' here. ' + message, desk + '. ' + message) : message
  const signal = context?.activity
    ? 'The last tool report shows ' +
      context.activity +
      ' with ' +
      (agent.tool || agent.history?.find((e) => e.tool)?.tool || 'a local tool') +
      '.'
    : status(agent)
  if (shared && /\b(?:call me|my name|who am i|remember me)\b/.test(q))
    return 'Nicknames stay in one-on-one chat. Try “Call me Sam” there.'
  if (nickname) return 'Got it, ' + nickname + '. I’ll remember that in this chat.'
  if (/\b(?:my name|who am i|remember me)\b/.test(q))
    return thread.nickname
      ? 'You asked me to call you ' + thread.nickname + '.'
      : 'What should I call you? Try “Call me Sam”.'
  if (
    /\b(?:conscious|sentient|real agent|alive|real person|are you real|can you think|private|is this sent|do they see)\b/.test(
      q
    )
  )
    return shared
      ? choose(
          'I’m a local office character. This announcement is visible in the office chat.',
          'I’m a character on your Mac. The coding agents don’t get our messages.',
          'This room is for local characters. Our chat stays on this Mac.'
        )
      : 'I’m a local office character. This chat stays on your Mac.'
  if (
    /\b(?:good job|great (?:work|job)|nice (?:one|work|job)|well done|congrats|congratulations|we did it|we shipped|gg|thanks?|thank you|you rock|well played|good work|proud of you)\b/.test(
      q
    )
  )
    return shared
      ? choose(
          'Team win! Save me one of those little gold stars.',
          'Thanks! High fives all the way down this row.',
          'That one goes on the office corkboard.',
          'Standing ovation from my very small chair.',
          'Tiny confetti cannon, huge team effort!',
          'Cheers, crew! Who’s picking the victory snack?'
        )
      : choose(
          'Thanks' + who + '! That’s going on my tiny office corkboard.',
          'Thanks' + who + '! One pixel of confetti for every key on my keyboard.',
          'Appreciate it' + who + '! ' + quirk
        )
  if (
    /\b(?:whip|lock (?:the \w+ )?in|pick up the pace|faster|hurry|speed up|megacook|zerg|focus up|let's go|lets go|you got this|keep going|we can do it)\b/.test(
      q
    )
  )
    return shared
      ? choose(
          'Game face on. Tiny headband secured.',
          'One thing at a time, team. We’ve got this.',
          'Eyes on the prize! And the occasional snack.',
          'I vote for a good stretch before the final push.',
          'I’m cheering loud enough for the back row.',
          'Focus mode, featuring my lucky rubber duck.'
        )
      : choose(
          'Game face on. The pep talk stays here. ' + signal,
          'Headband equipped. Still the same real-world speed!',
          'My little desk fan just went into turbo mode. The agent keeps its own pace.'
        )
  if (/\b(?:joke|funny|laugh|pun)\b/.test(topic)) return choose(...jokes)
  if (
    /\b(?:rank|leaderboard|score|crown|calls|winning|first place|how much work|most work|hardest worker)\b/.test(
      topic
    )
  )
    return report(score(agent))
  const when = timeSlot(q) || (followUp && timeSlot(previous))
  const schedule =
    when && (/^\d/.test(when) || when === 'noon' || when === 'midnight') ? 'at ' + when : when
  if (when && /^(?:what time|when)\b/.test(q))
    return choose(
      'I heard ' + when + '.',
      'Last mention was ' + when + '.',
      'You said ' + when + '. Did the time change?'
    )
  if (lunch.test(q) || (followUp && lunch.test(previous) && !meeting.test(q))) {
    if (when)
      return choose(
        'Food break ' + schedule + '? Count my desk in!',
        'Food break ' + schedule + '? I vote for ' + food + '.',
        'I heard ' + when + '. Who’s picking the menu?',
        'Sounds good! Is anyone bringing snacks ' + schedule + '?'
      )
    if (/\bpizza\b/.test(topic))
      return choose(
        'Mushrooms on mine, please.',
        'I call dibs on the crispiest slice.',
        'Pineapple gets my vote. I stand by it.',
        'Extra cheese, always.',
        'Can we get a whole veggie pie?',
        'Garlic bread with that?'
      )
    return choose(
      'My vote goes to ' + food + '.',
      'Count me in! How about ' + food + '?',
      'My perfect office lunch? Definitely ' + food + '.'
    )
  }
  if (meeting.test(q) || (followUp && meeting.test(previous))) {
    if (/\b(?:cancelled|canceled|called off|cancel)\b/.test(q))
      return choose(
        'No meeting? My little whiteboard gets a break.',
        'Huddle called off? There goes my excuse to bring snacks.',
        'I heard the meeting’s off. Is there a new time?'
      )
    if (when)
      return choose(
        'Meeting ' + schedule + '? What’s first on the agenda?',
        'Got the time, ' + when + '. Who’s leading?',
        'Team huddle ' + schedule + '. I vote for a short one.',
        'I heard ' + when + '. Can we bring snacks?',
        'Okay, ' + when + '. Is there a demo?',
        'Meeting ' + schedule + '. Save me a seat by the whiteboard.'
      )
    return choose(
      'What time’s the meeting?',
      'Is this a quick stand-up or a demo?',
      'I vote for a five-minute huddle.',
      'What’s our first agenda item?'
    )
  }
  if (/\b(?:break|stretch|rest|take five|day off|go home)\b/.test(q))
    return choose(
      'Perfect excuse to stretch my pixel legs.',
      'Water break? My desk plant wants in.',
      'I vote for a lap around the office.',
      'A screen break sounds great.'
    )
  if (
    /\b(?:ready|roll call|who's here|sound off|check in|checking in|can you hear me|anyone there)\b/.test(
      q
    )
  )
    return choose(
      name + ' here!',
      desk + ' checking in.',
      'Loud and clear from ' + name + '.',
      'Here! ' + quirk
    )
  if (/\b(?:tired|stressed|rough day|overwhelmed|frustrated|exhausted)\b/.test(q))
    return choose(
      'That sounds tough. Want to talk through one small piece?',
      'I’d take a breather. What’s the hardest part?',
      'A short break might help. What’s on your mind?'
    )
  if (/\b(?:eta|how long|when will|when are|percent|finish time|time left)\b/.test(topic))
    return shared
      ? choose(
          'I don’t have a reliable finish time. ' + signal,
          'No ETA from this desk. ' + signal,
          'I can only see the last report. ' + signal
        )
      : 'I don’t have a reliable finish time. ' + signal
  if (
    /\b(?:command|terminal|tool|monitor|screen|file|code)\b/.test(q) &&
    /\b(?:what|which|show|latest|last|current|check)\b/.test(q)
  )
    return (
      signal +
      (context?.monitor
        ? ' The Terminal tab shows the available preview.'
        : ' Open the monitor with V to see available command details.')
    )
  if (
    /\b(?:doing|working on|busy|progress|blocked|stuck|report|status|update|done|problem|failed|finished|happening|what now|going|what's up|how are you|how is everyone|how's everyone)\b/.test(
      topic
    )
  )
    return shared
      ? report(signal)
      : choose(signal, desk + ' checking in. ' + signal, 'Here’s my latest. ' + signal)
  if (
    /\b(?:who are you|introduce|your (?:name|job|role|project)|which project|what project|where are you|about yourself)\b/.test(
      q
    )
  )
    return choose(intro + ' ' + quirk, intro + ' ' + desk + '.', name + ', ' + role + '. ' + quirk)
  if (
    /\b(?:execute|send|queue|cancel|run|approve|start|stop|restart|delete|change|edit|fix|build|commit|deploy|push|pause|resume|install|write|please|can you|could you)\b/.test(
      q
    )
  )
    return choose(
      'This chat stays local. The worker’s task is unchanged.',
      'No instructions went to the worker. ' + signal,
      'Task unchanged. Only the office characters heard that.'
    )
  if (/\b(?:who wants|who would like|volunteers?|any takers|anyone (?:want|in|up for))\b/.test(q))
    return choose(
      'My little pixel hand is up! What’s involved?',
      'Count me curious. How much time would it take?',
      'I’m cheering from the sidelines for this one.',
      'I’d like to hear the plan first.'
    )
  if (
    /^(?:(?:everyone|everybody|all|team|guys|crew|say)[, ]+)*(?:hi|hey|yo|hello|sup|howdy|morning|good morning|good evening)(?:[, ]+(?:everyone|everybody|all|team|guys|crew|there))*[!.? 👋]*$/u.test(
      q
    )
  )
    return choose(
      'Hey' + who + '! ' + intro,
      'Hi' + who + '! ' + quirk,
      'Hey' + who + '! ' + desk + ' reporting in.'
    )
  if (/\b(?:bye|goodbye|good night|see you later)\b/.test(q))
    return choose(
      'See you around the office' + who + '!',
      'Catch you later' + who + '!',
      'Have a good one' + who + '!'
    )
  const hint = shared ? subject(followUp && previous ? previous : text) : ''
  if (followUp || q.endsWith('?') || /\b(?:opinions?|idea|thoughts|suggestions?|think of)\b/.test(q))
    return (hint ? hint + '? ' : '') + perspective
  if (hint)
    return choose(
      hint + ' caught my eye. What’s the plan?',
      'Got the announcement about ' + hint + '. What’s next?',
      hint + ' — is that for the whole office?',
      'I heard ' + hint + '. When do we start?',
      'About ' + hint + '… ' + perspective
    )
  return choose(
    'What’s the part you want to talk through?',
    'Tell me a little more. ' + perspective,
    'I’m listening. What’s the next step?',
    'What got you thinking about that?'
  )
}

export function announcementReply(agent, text, context = {}) {
  const message = typeof text === 'string' ? text.trim().slice(0, 1800) : ''
  return message && agent?.key ? respond(agent, message, null, context) : ''
}

export function createChats() {
  const threads = new Map()
  const key = (mode, agent) => JSON.stringify([mode, agent.key])
  function remember(id, thread) {
    if (thread.messages.length > maxMessages)
      thread.messages.splice(0, thread.messages.length - maxMessages)
    threads.delete(id)
    threads.set(id, thread)
    if (threads.size > maxThreads) threads.delete(threads.keys().next().value)
  }
  return {
    say(mode, agent, input, context) {
      const text = typeof input === 'string' ? input.trim().slice(0, 1800) : ''
      if (!text || !agent?.key) return ''
      const id = key(mode, agent)
      const thread = threads.get(id) ?? { messages: [], turn: 0, nickname: '' }
      const generated = typeof context?.reply === 'string' ? context.reply.trim().slice(0, 1800) : ''
      const nickname = /^(?:call me|my name is)\s+([\p{L}\p{N}_-]{1,24})[.!]?$/iu.exec(text)?.[1]
      if (nickname) thread.nickname = nickname
      const reply =
        context?.answer ||
        generated ||
        context?.fallback ||
        respond(agent, text, thread, context, nickname)
      const at = Date.now()
      const answer = { from: 'worker', text: reply, at }
      if (generated) answer.generated = true
      thread.messages.push({ from: 'you', text, at }, answer)
      remember(id, thread)
      return reply
    },
    record(mode, agent, text) {
      const id = key(mode, agent)
      const thread = threads.get(id) ?? { messages: [], turn: 0, nickname: '' }
      thread.messages.push({ from: 'worker', text, at: Date.now() })
      remember(id, thread)
    },
    history(mode, agent) {
      return threads.get(key(mode, agent))?.messages.map((m) => ({ ...m })) ?? []
    },
    clear(mode, agent) {
      threads.delete(key(mode, agent))
    },
  }
}
