import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOfficeChat, speakers } from '../web/office-chat.js'
import { supervisor } from '../web/patrol.js'

const crew = Array.from({ length: 6 }, (_, i) => {
  const room = i === 5 ? 'codex:beta' : 'claude:alpha'
  return {
    room,
    key: room + ':' + (i % 5),
    seat: i % 5,
    name: 'Worker ' + (i + 1),
    role: 'Builder',
    state: 'running',
    tool: 'Bash',
    rank: 1,
    calls: 5,
    history: [{ tool: 'Bash', command: 'hidden-command', output: 'hidden-output' }],
    cap: { send: 'direct', interrupt: true, receipt: 'hidden-receipt' },
  }
})
const floor = crew.slice(0, 5)
const [a, b] = crew
const other = crew[5]
const create = (options = {}) =>
  createOfficeChat({
    changed() {},
    lookup: (_, key) => crew.find((x) => x.key === key),
    wait: async () => {},
    ...options,
  })
function fakeModel(reply, cancel = () => {}) {
  return { status: () => ({ available: true, engine: 'Fake' }), reply, cancel }
}

test('public replies rotate, prioritize visible seats and respect the supplied audience', () => {
  const first = speakers(crew, floor, 0)
  assert.equal(new Set(first).size, 3)
  assert.ok(first.every((w) => floor.includes(w)))
  assert.notDeepEqual(first, speakers(crew, floor, 1))
  assert.equal(speakers(crew, [other], 0)[0], other)
  assert.deepEqual(speakers([other], floor, 0), [other])
  assert.deepEqual(speakers([], floor, 0), [])
})

test('model receives only the selected conversation and limited activity fields', async () => {
  const calls = []
  const chat = create({
    bridge: fakeModel((request) => {
      calls.push(request)
      return { text: 'Local answer ' + calls.length }
    }),
  })
  const direct = (agent, text) =>
    chat.direct('live', agent, text, { activity: 'testing', command: 'hidden-command' })
  const publish = (text, scope) => chat.announce('live', text, [a], floor, scope, scope)
  await direct(a, 'Desk secret')
  await direct(other, 'Other room')
  await publish('Team news', 'all')
  await publish('Room news', a.room)
  await publish('Team follow-up', 'all')
  await direct(a, 'One more idea')
  assert.equal(chat.engine(), 'Fake')
  assert.equal(calls.length, 6)
  assert.ok(!JSON.stringify(calls).includes('hidden-'))
  assert.deepEqual(calls[1].history, [])
  for (const call of calls.slice(2, 5)) {
    assert.ok(call.public)
    assert.deepEqual(call.history, [])
    assert.ok(!JSON.stringify(call).includes('Desk secret'))
  }
  assert.equal(calls[3].previous, undefined)
  assert.equal(calls[4].previous, 'Team news')
  assert.deepEqual(
    calls[5].history.map((m) => m.text),
    ['Desk secret', 'Local answer 1']
  )
  assert.equal(chat.history('live', a).at(-1).generated, true)
  assert.deepEqual(chat.history('demo', a), [])
  assert.deepEqual(chat.channel('demo').messages, [])
  assert.deepEqual(
    chat.speech('live', a.key).map((s) => s.key),
    [a.key]
  )
  assert.equal(chat.speech('live').length, 0)
})

test('native replies serialize across desks and clearing an active desk drops its late reply', async () => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const calls = []
  let cancelled = 0
  const chat = create({
    bridge: fakeModel(
      async ({ message }) => {
        calls.push(message)
        if (message === 'First') {
          entered.resolve()
          await release.promise
        }
        return { text: message + ' response' }
      },
      () => cancelled++
    ),
  })
  const first = chat.direct('live', a, 'First', {})
  await entered.promise
  assert.equal(chat.busy('live', a), 'First')
  await chat.direct('live', a, 'Duplicate', {})
  const second = chat.direct('live', b, 'Second', {})
  const third = chat.direct('demo', other, 'Third', {})
  chat.leave('demo')
  assert.equal(cancelled, 0)
  chat.clear('live', a)
  assert.equal(cancelled, 1)
  assert.deepEqual(calls, ['First'])
  release.resolve()
  await Promise.all([first, second, third])
  assert.deepEqual(calls, ['First', 'Second'])
  assert.deepEqual(chat.history('live', a), [])
  assert.deepEqual(chat.history('demo', other), [])
  assert.equal(chat.history('live', b).at(-1).text, 'Second response')
  assert.equal(chat.speech('live', a.key).length, 0)
  assert.equal(chat.speech('live', b.key).length, 1)
})

test('an announcement supersedes pending replies and clearing removes shared bubbles only', async () => {
  const gate = Promise.withResolvers()
  let count = 0
  const chat = create({ wait: () => (count++ === 0 ? gate.promise : Promise.resolve()) })
  await chat.direct('live', other, 'Hello', {})
  const first = chat.announce('live', 'First post', floor, floor, a.room, 'Room')
  await chat.announce('live', 'Second post', floor, floor, a.room, 'Room')
  gate.resolve()
  await first
  const messages = chat.channel('live').messages
  assert.deepEqual(
    messages.slice(0, 2).map((m) => m.text),
    ['First post', 'Second post']
  )
  assert.equal(messages.length, 5)
  assert.equal(chat.speech('live').length, 3)
  chat.clear('live')
  assert.deepEqual(chat.channel('live').messages, [])
  assert.deepEqual(chat.speech('live'), [])
  assert.equal(chat.speech('live', other.key).length, 1)
  assert.equal(chat.history('live', other).length, 2)
})

test('switching modes cancels the active public model and ignores its eventual completion', async () => {
  const entered = Promise.withResolvers()
  const late = Promise.withResolvers()
  let cancelled = 0
  const chat = create({
    bridge: fakeModel(
      () => {
        entered.resolve()
        return late.promise
      },
      () => cancelled++
    ),
  })
  const broadcast = chat.announce('live', 'Pizza?', crew, floor, 'all', 'Everyone')
  await entered.promise
  chat.leave('live')
  late.resolve({ text: 'Late answer' })
  await broadcast
  assert.equal(cancelled, 1)
  assert.equal(chat.channel('live').messages.length, 1)
  assert.equal(chat.channel('live').job, null)
  assert.deepEqual(chat.channel('demo').messages, [])
  assert.deepEqual(chat.speech('live'), [])
})

test('reported facts bypass generation and failed or duplicate model replies use local dialogue', async () => {
  let requests = 0
  const chat = create({
    bridge: fakeModel(() => {
      if (++requests === 1) throw Error('Model unavailable')
      return { text: 'Same reply' }
    }),
  })
  await chat.direct('live', a, 'What is your rank?', {})
  assert.equal(requests, 0)
  assert.match(chat.history('live', a).at(-1).text, /Rank #1/)
  await chat.announce('live', 'Pizza?', crew, floor, 'all', 'Everyone')
  const answers = chat.channel('live').messages.slice(1)
  assert.equal(requests, 3)
  assert.deepEqual(
    answers.map((m) => m.generated),
    [false, true, false]
  )
  assert.equal(new Set(answers.map((m) => m.text)).size, 3)
})

test('a direct game order takes precedence over a pending model reply and speaks exactly once', async () => {
  let began,
    finish,
    cancellations = 0
  const running = new Promise((resolve) => (began = resolve))
  const spoken = []
  const chats = create({
    spoken: (mode, who, text) => spoken.push([mode, who.key, text]),
    bridge: fakeModel(
      () =>
        new Promise((resolve) => {
          finish = resolve
          began()
        }),
      () => {
        cancellations++
      }
    ),
  })
  const first = chats.direct('live', a, 'How was your day?')
  await running
  await chats.direct('live', a, 'get out', { answer: 'Heading out.' })
  assert.equal(cancellations, 1)
  assert.equal(chats.busy('live', a), undefined)
  finish({ text: 'You’ve been dismissed.' })
  await first
  assert.deepEqual(spoken, [['live', a.key, 'Heading out.']])
  assert.deepEqual(
    chats.history('live', a).map((m) => m.text),
    ['get out', 'Heading out.']
  )
  assert.ok(!chats.history('live', a).at(-1).generated)
  assert.equal(chats.speech('live', a.key).length, 1)
  assert.equal(chats.speech('live', b.key).length, 0)
})

test('an action receipt is scoped to its character and mode with optional silent playback', async () => {
  const spoken = []
  const chats = create({ spoken: (_mode, _a, line) => spoken.push(line) })
  await chats.direct('demo', a, 'inspect desk 1', { answer: 'I’m heading there.' })
  chats.report('demo', a, 'Desk 1 is awake.', false)
  assert.deepEqual(spoken, ['I’m heading there.'])
  assert.equal(chats.history('demo', a).at(-1).text, 'Desk 1 is awake.')
  assert.equal(chats.history('live', a).length, 0)
  assert.equal(chats.history('demo', b).length, 0)
  assert.equal(chats.channel('demo').messages.length, 0)
})

test('Ellis’s first impact creates a floor reaction and keeps later dialogue private', async () => {
  const chat = create({ spoken: assert.fail })
  chat.report('live', supervisor, 'My clipboard!', false, 'reaction')
  const [reaction] = chat.speech('live')
  assert.equal(reaction.kind, 'reaction')
  assert.equal(reaction.key, supervisor.key)
  assert.equal(reaction.shared, false)
  assert.deepEqual(chat.speech('live', a.key), [reaction])
  assert.deepEqual(
    chat.history('live', supervisor).map((m) => m.text),
    ['My clipboard!']
  )
  assert.deepEqual(chat.history('live', a), [])
  assert.deepEqual(chat.speech('demo', supervisor.key), [])
  assert.deepEqual(chat.history('demo', supervisor), [])
  chat.report('live', supervisor, 'Private report', false)
  assert.deepEqual(chat.speech('live'), [])
  assert.deepEqual(chat.speech('live', a.key), [])
  assert.equal(chat.speech('live', supervisor.key)[0].text, 'Private report')
  assert.deepEqual(chat.channel('live').messages, [])
})

test('cancelling Ellis silences late replies and preserves prior history and other modes', async () => {
  const started = Promise.withResolvers()
  const reply = Promise.withResolvers()
  let cancelled = 0
  const chat = create({
    spoken: assert.fail,
    bridge: fakeModel(
      () => {
        started.resolve()
        return reply.promise
      },
      () => cancelled++
    ),
  })
  chat.report('demo', supervisor, 'Demo only', false)
  chat.report('live', a, 'Worker only', false)
  chat.report('live', supervisor, 'Previous visit', false)
  const history = chat.history('live', supervisor)
  const pending = chat.direct('live', supervisor, 'Any news?')
  await started.promise
  chat.cancel('live', supervisor)
  assert.equal(cancelled, 1)
  assert.equal(chat.busy('live', supervisor), undefined)
  assert.deepEqual(chat.speech('live', supervisor.key), [])
  reply.resolve({ text: 'Late reply' })
  await pending
  assert.deepEqual(chat.history('live', supervisor), history)
  assert.deepEqual(chat.speech('live', supervisor.key), [])
  assert.equal(chat.speech('live', a.key)[0].text, 'Worker only')
  assert.equal(chat.speech('demo', supervisor.key)[0].text, 'Demo only')
  assert.equal(chat.history('demo', supervisor)[0].text, 'Demo only')
})
