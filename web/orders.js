// Explicit game commands are interpreted only from the player's input.
// A character reply or a live provider excerpt can never execute a command.
function clean(input) {
  return String(input)
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[.?!,]+$/g, '')
    .replace(
      /^(?:(?:hey |yo )?ellis[, ]+)?(?:can you |could you |would you |will you )?(?:please |pls )?/,
      ''
    )
    .replace(/[ ,]+(?:please|pls|now|right now|immediately)$/, '')
    .trim()
}
const rules = [
  [
    'fire',
    /^(?:(?:you(?:'re| are|re|r)|ur|u r|you|u) (?:getting |being )?fired|i(?:'m| am|m) firing (?:you|u)|i fire you|you are sacked|pack your things)$/,
  ],
  ['rehire', /^(?:rehire|you(?:'re| are|re) (?:re)?hired|welcome back|i rehire you)$/],
  [
    'leave',
    /^(?:get (?:the (?:hell|fuck) )?out(?: of (?:here|my office|the office|my room|the room))?|leave(?: (?:the room|my room|(?:my|the) office|me alone))?|go away|go home|dismiss(?:ed)?|you(?:'re| are|re) dismissed|return to (?:your |the )?desk|go back(?: to (?:your |the )?(?:desk|workstation))?|back to your desk|gtfo|exit)$/,
  ],
  [
    'work',
    /^(?:(?:go |get |go get )?back to work|start working|resume(?: work| working)?|wake up|focus|stop slacking(?: off)?|get to work|keep working|work(?: harder| faster)?|lock (?:the (?:fuck|hell) )?in)$/,
  ],
  [
    'come',
    /^(?:come (?:here|in|(?:in)?to (?:my|the) office|to me)|report to my office|meet me in my office|follow me|summon)$/,
  ],
  ['cuff', /^(?:put (?:the )?(?:hand)?cuffs on|(?:hand)?cuff(?: (?:up|yourself))?|(?:hand)?cuffs? on)$/],
  [
    'uncuff',
    /^(?:take (?:the )?(?:hand)?cuffs off|(?:un(?:hand)?cuff|free|release)(?: yourself)?|(?:hand)?cuffs? off)$/,
  ],
  ['sleep', /^(?:take a nap|go to sleep|sleep|nap|slack off|doze off)$/],
  ['stay', /^(?:stay(?: here| put)?|wait here|don't leave|do not leave)$/],
]
export function workerOrder(text) {
  const q = clean(text)
  return rules.find(([, r]) => r.test(q))?.[0] || null
}
export const replies = {
  fire: 'Understood. I’ll clear my desk and head out.',
  rehire: 'Thanks for bringing me back. I’m on my way to my desk.',
  leave: 'Understood. I’m heading out now.',
  work: 'On it. Back to my desk.',
  come: 'I’ll meet you in your office.',
  cuff: 'Okay. The cuffs are on.',
  uncuff: 'Thanks. I can move my hands again.',
  sleep: 'I’ll close my eyes for a minute.',
  stay: 'I’ll stay right here.',
}
const bossRules = [
  [
    'duty',
    /^(?:what (?:are you|are u) doing|what(?:'s| is) your (?:job|assignment|task)|where are you|what are you up to)$/,
  ],
  ['help', /^(?:help|commands|what can you do|show commands|what are your orders)$/],
  [
    'resume',
    /^(?:(?:start|resume|continue|go on|go) )?(?:patrol(?:ling)?|rounds|your rounds|patrol the (?:floor|office))$|^(?:get back to work|start working|go to work|resume|do your job)$/,
  ],
  [
    'pause',
    /^(?:wait|stop|stay(?: here| put)?|stand down|hold position|pause|(?:stop|pause|cancel|end) (?:the |your )?(?:rounds|patrol(?:ling)?|order|task|everything))$/,
  ],
  [
    'autoOff',
    /^(?:stop whipping(?: .*)?|(?:don't|do not|never) whip(?: .*)?|(?:turn off|disable|stop) (?:auto )?(?:whip(?:ping)?|discipline)|auto[- ]?whip off)$/,
  ],
  [
    'autoOn',
    /^(?:auto[- ]?whip on|(?:turn on|enable|start) (?:auto )?(?:whip(?:ping)?|discipline)|(?:go )?whip (?:the )?(?:slackers|idle workers|sleeping workers|(?:anyone|everyone|somebody|someone|workers) slacking(?: off)?|(?:anyone|everyone|someone|workers) (?:who is |who's |that is )?(?:slacking(?: off)?|sleeping)|(?:them|people|workers|everyone) (?:when|if) they (?:slack off|sleep|are slacking(?: off)?))|if (?:you see )?(?:someone|anyone) slacking(?: off)?,? whip them)$/,
  ],
  [
    'slackers',
    /^(?:who(?:'s| is) (?:slacking(?: off)?|sleeping|idle)|show slackers|list slackers|who needs a wake up)$/,
  ],
  [
    'blockers',
    /^(?:who(?:'s| is) (?:stuck|blocked|waiting)|(?:show |check |find |list )?(?:the )?blockers|who needs help)$/,
  ],
  [
    'report',
    /^(?:(?:give me |show me |send me )?(?:a |the )?(?:status(?: report)?|floor report|report|update|progress|summary|briefing)|how(?:'s| is) (?:it|everyone)(?: going| doing)?|who(?:'s| is) (?:working|here)|what are (?:they|you|the workers) doing|how many (?:people|workers|agents) are working)$/,
  ],
  [
    'leading',
    /^(?:who(?:'s| is) (?:working (?:the )?(?:most|hardest)|winning|leading|in the lead)|leaderboard|top worker)$/,
  ],
]
const orders = [
  ['rehire', /^(?:rehire|hire|reinstate|bring back)(?: (.+))?$/],
  [
    'summon',
    /^(?:summon|call in|bring|send|call|fetch) (.+?) (?:in|here|over|to me|to (?:the |my )?office|into (?:the |my )?office)$/,
  ],
  [
    'work',
    /^(?:send|put|get|tell|make) (.+?) (?:to (?:get )?)?(?:back to work|to work|to wake up|to lock in)$/,
  ],
  ['leave', /^(?:send|tell) (.+?) (?:home|away|to leave|back to (?:their |the )?desk)$/],
  ['sleep', /^(?:let|make|tell) (.+?) (?:to )?(?:take a nap|sleep|slack off)$/],
  [
    'inspect',
    /^(?:check(?: on)?|go check(?: on)?|visit|inspect|find|go to|watch|report on|status of|look at|look in on)(?: (.+))?$/,
  ],
  ['summon', /^(?:summon|call in|bring|fetch)(?: (.+))?$/],
  ['work', /^(?:wake (?:up )?)(.+?)(?: up)?$/],
  ['whip', /^(?:go )?whip(?: (.+))?$/],
  ['cuff', /^(?:hand)?cuff(?: (.+))?$/],
  ['uncuff', /^(?:un(?:hand)?cuff|free|release)(?: (.+))?$/],
  ['fire', /^(?:fire|sack)(?: (.+))?$/],
  ['leave', /^dismiss(?: (.+))?$/],
]
// A bare action belongs to the worker picker. Only commands explicitly
// addressing Ellis can change his job or override the selected worker.
const ellisRules = [
  [
    'desk',
    /^(?:(?:(?:go|head|walk|get|return)(?: back)? to|back to|sit at|stay at) your (?:desk|workstation)|send (?:ellis|the manager|yourself) (?:back )?to (?:his|their|your) desk)$/,
  ],
  ['resume', /^(?:resume (?:ellis|your patrol)|return to patrol|(?:get |go )?back (?:on|to) patrol)$/],
  ['cuff', /^put (?:the )?(?:hand)?cuffs on (?:yourself|ellis|the manager)$/],
  [
    'uncuff',
    /^(?:take (?:the )?(?:hand)?cuffs off (?:yourself|ellis|the manager)|take your (?:hand)?cuffs off)$/,
  ],
]
const selfActions = new Set(['whip', 'cuff', 'uncuff', 'fire', 'rehire'])
export function managerOrder(text) {
  const q = clean(text)
  const direct = rules.find(([, re]) => re.test(q))?.[0]
  if (direct === 'fire' || (direct === 'rehire' && q !== 'rehire'))
    return { verb: 'self', action: direct }
  for (const [action, re] of ellisRules) if (re.test(q)) return { verb: 'self', action }
  if (/^(?:don't|do not|never) whip (?:ellis|yourself|the manager)$/.test(q)) return { verb: 'unknown' }
  for (const [verb, re] of bossRules) if (re.test(q)) return { verb }
  for (const [verb, re] of orders) {
    const m = re.exec(q)
    if (!m) continue
    const target = (m[1] || '').trim()
    if (selfActions.has(verb) && /^(?:ellis|yourself|(?:the )?(?:floor )?manager)$/.test(target))
      return { verb: 'self', action: verb }
    return { verb, target }
  }
  if (
    /^(?:don't|do not|never|no |cancel |instead |stop |please |set |delete |remove |build |write |run |start |send |order |make |tell |go |execute |approve |schedule |assign |launch |open |fix |ask |create )/.test(
      q
    )
  )
    return { verb: 'unknown' }
  return { verb: 'chat' }
}
export function resolveTarget(crew, query, selection) {
  const name = query?.trim().toLowerCase()
  if (
    !name ||
    /^(?:him|her|them|this (?:person|worker)|selected(?: worker)?|the selected worker)$/.test(name)
  ) {
    return crew.find((a) => a.key === selection) || null
  }
  const desk = /^(?:(?:desk|worker|seat|agent) *)?#?(\d{1,2})$/.exec(name)
  if (desk) return crew.find((a) => (a.seat % 20) + 1 === Number(desk[1])) || null
  const exact = crew.filter((a) => a.name.toLowerCase() === name)
  if (exact.length) return exact.length === 1 ? exact[0] : null
  const partial = crew.filter((a) => a.name.toLowerCase().startsWith(name + ' '))
  return partial.length === 1 ? partial[0] : null
}
export function createStaff() {
  const modes = { live: new Map(), demo: new Map() }
  function paint(mode, a) {
    if (!a) return null
    return { ...a, ...modes[mode].get(a.key) }
  }
  function act(mode, a, verb) {
    if (!a) return false
    const state = modes[mode].get(a.key) || {}
    if (state.dismissed && verb !== 'rehire') return false
    if (verb === 'rehire') modes[mode].delete(a.key)
    else {
      switch (verb) {
        case 'fire':
          Object.assign(state, { cuffed: false, dismissed: true, slacking: false })
          break
        case 'cuff':
          state.cuffed = true
          break
        case 'uncuff':
          state.cuffed = false
          break
        case 'work':
        case 'come':
        case 'leave':
          state.slacking = false
          break
        case 'sleep':
          state.slacking = true
          break
        case 'stay':
          break
        default:
          return false
      }
      modes[mode].set(a.key, state)
    }
    return true
  }
  return { act, paint, reset: (mode) => modes[mode].clear() }
}
