// Each mode has one public conversation and a separate thread per character.
// This module never uses the service, the clipboard or browser storage.
import { createChats, announcementReply } from './chat.js'

const voices = [
  'Talk like an upbeat teammate. Use concrete details.',
  'Be dry and funny, with a soft spot for tiny details.',
  'Be curious. Ask one specific follow-up if it makes sense.',
  'Be laid-back and give a short personal opinion.',
  'Sound excited, playful and informal.',
  'Be direct and practical. Give an unexpected example.',
]
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const id = (mode, a) => mode + '/' + a.key
const short = (text) =>
  String(text || '')
    .trim()
    .slice(0, 1800)
// Keep stats, identities and claims of access grounded in what was reported.
const factual =
  /\b(?:rank|crown|calls|leaderboard|progress|how much work|eta|which (?:command|file|tool)|what (?:command|file|tool)|finish time|time left|your (?:job|task|role|name|project)|what (?:are you|is everyone) (?:doing|working)|status|current (?:tool|command|file)|last (?:tool|command|file)|what.?s my name|call me|are you (?:real|sentient|conscious)|can you see my|sent to (?:the )?agents)\b/i

export function speakers(crew, visible, turn) {
  const local = new Set(visible.map((a) => a.key))
  const groups = [crew.filter((a) => local.has(a.key)), crew.filter((a) => !local.has(a.key))]
  const picks = []
  for (const group of groups) {
    const n = Math.min(group.length, 3 - picks.length)
    if (!n) continue
    // Use separated seats so neighbors do not spend the whole time talking over each other.
    for (let i = 0; i < n; i++)
      picks.push(group[(turn + Math.floor((i * group.length) / n)) % group.length])
  }
  return picks
}

export function createOfficeChat({ bridge, changed, lookup, style, spoken, wait = delay }) {
  const chats = createChats()
  const rooms = new Map()
  const pending = new Map()
  let bubbles = [],
    active,
    sequence = Promise.resolve(),
    next = 0
  let engine = ''
  const ready = Promise.resolve()
    .then(() => bridge?.status())
    .then((s) => {
      if (s?.available) engine = s.engine || 'On-device'
    })
    .catch(() => {})
  function channel(mode) {
    if (!rooms.has(mode)) rooms.set(mode, { messages: [], turn: 0, unread: 0 })
    return rooms.get(mode)
  }
  function speak(mode, a, text, shared = false, audible = true, kind) {
    const start = performance.now()
    bubbles = bubbles.filter((b) => b.until > start && (b.mode !== mode || b.key !== a.key))
    bubbles.push({
      mode,
      shared,
      key: a.key,
      name: a.name,
      ...(kind === 'reaction' ? { kind, label: 'Reaction · in game' } : {}),
      text,
      start,
      until: start + Math.max(11500, text.length * 72),
    })
    changed(mode, shared)
    if (audible) spoken?.(mode, a, text, shared)
  }
  function stop(job) {
    if (!job) return
    job.cancelled = true
    if (job === active) bridge?.cancel()
  }
  // Serialize native inference across all desks. Output goes only to the job
  // that owns the request, even if the selected desk changes in the meantime.
  function generate(job, agent, history, context) {
    const run = async () => {
      await ready
      if (!engine || job.cancelled || factual.test(job.text)) return ''
      const seed = [...agent.key].reduce((a, c) => a + c.charCodeAt(0), 0)
      active = job
      try {
        const result = await bridge.reply({
          name: agent.name,
          role: agent.role,
          message: job.text,
          public: job.shared,
          history: job.shared ? [] : history.slice(-6),
          previous: job.shared ? job.previous : undefined,
          reactions: job.shared ? job.reactions.slice() : undefined,
          style: style?.(job.mode, agent) || voices[seed % voices.length],
          activity: [agent.state, agent.tool, context.activity].filter(Boolean).join(' · '),
        })
        return typeof result?.text === 'string' ? result.text.trim().slice(0, 400) : ''
      } catch {
        return ''
      } finally {
        active = null
      }
    }
    sequence = sequence.then(run, run)
    return sequence
  }
  async function direct(mode, a, input, context = {}) {
    const text = short(input)
    const key = id(mode, a)
    if (!text) return
    if (pending.has(key)) {
      if (!context.answer) return
      stop(pending.get(key))
    }
    const job = { text, shared: false, mode }
    pending.set(key, job)
    changed(mode, false)
    const reply = context.answer ? '' : await generate(job, a, chats.history(mode, a), context)
    if (job.cancelled) return
    pending.delete(key)
    const response = chats.say(mode, lookup(mode, a.key) || a, text, { ...context, reply })
    speak(mode, a, response)
  }
  function append(room, m) {
    room.messages.push({ ...m, at: Date.now(), id: ++next })
    if (room.messages.length > 100) room.messages.shift()
  }
  async function announce(mode, input, crew, visible, scope, label) {
    const room = channel(mode)
    const text = short(input)
    if (!text || !crew.length) return
    stop(room.job)
    const turn = room.turn++
    const previous = room.messages.findLast((m) => m.from === 'you' && m.scope === scope)?.text
    const job = { shared: true, text, previous, mode, scope, reactions: [] }
    room.job = job
    const selected = speakers(crew, visible, turn)
    append(room, { from: 'you', text, scope, label, total: crew.length })
    const used = new Set()
    for (const [index, person] of selected.entries()) {
      if (job.cancelled) return
      job.name = person.name
      changed(mode, true)
      await wait(index ? 1050 : 450)
      if (job.cancelled) return
      const a = lookup(mode, person.key)
      if (!a) continue
      const context = { index, turn, previous }
      const generated = await generate(job, a, [], context)
      if (job.cancelled) return
      if (!lookup(mode, a.key)) continue
      const useModel = !!generated && !used.has(generated.toLowerCase())
      const answer = useModel ? generated : announcementReply(a, text, context)
      used.add(answer.toLowerCase())
      job.reactions.push(answer)
      append(room, {
        from: 'worker',
        key: a.key,
        name: a.name,
        look: a.look,
        color: a.color,
        crowned: a.crowned === true,
        room: a.room,
        seat: a.seat,
        scope,
        label,
        text: answer,
        generated: useModel,
      })
      room.unread++
      speak(mode, a, answer, true)
    }
    if (room.job === job) {
      room.job = null
      changed(mode, true)
    }
  }
  function cancel(mode, a) {
    stop(pending.get(id(mode, a)))
    pending.delete(id(mode, a))
    bubbles = bubbles.filter((b) => b.mode !== mode || b.shared || b.key !== a.key)
  }
  function clear(mode, a, notify = true) {
    if (a) {
      cancel(mode, a)
      chats.clear(mode, a)
    } else {
      stop(channel(mode).job)
      rooms.delete(mode)
      bubbles = bubbles.filter((b) => b.mode !== mode || !b.shared)
    }
    if (notify) changed(mode, !a)
  }
  function leave(mode) {
    const c = channel(mode)
    stop(c.job)
    c.job = null
    for (const [k, job] of pending) {
      if (job.mode === mode) {
        stop(job)
        pending.delete(k)
      }
    }
    bubbles = bubbles.filter((b) => b.mode !== mode)
  }
  return {
    ready,
    channel,
    clear,
    cancel,
    leave,
    direct,
    announce,
    speak,
    report(mode, a, text, audible = true, kind) {
      chats.record(mode, a, text)
      speak(mode, a, text, false, audible, kind)
    },
    engine: () => engine,
    busy: (mode, a) => pending.get(id(mode, a))?.text,
    history: (mode, a) => chats.history(mode, a),
    speech: (mode, privateKey) =>
      bubbles.filter(
        (b) =>
          b.mode === mode &&
          (b.shared || b.kind === 'reaction' || b.key === privateKey) &&
          b.until > performance.now()
      ),
  }
}
