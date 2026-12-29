import test from 'node:test'
import assert from 'node:assert/strict'
import { announcementReply, createChats } from '../web/chat.js'

const worker = Object.freeze({
  key: 'claude:room:agent',
  name: 'Arlo',
  role: 'Reviewer',
  project: 'Orbit',
  seat: 22,
  state: 'testing',
  calls: 31,
  rank: 1,
  crowned: true,
  history: Object.freeze([
    Object.freeze({ tool: 'Bash', output: 'private-output', command: 'private-command' }),
  ]),
  cap: Object.freeze({ send: 'direct', interrupt: true }),
})

test('local conversations isolate modes and rooms and clear only their own memory', () => {
  const c = createChats()
  const other = { ...worker, key: 'claude:another:agent' }
  c.say('live', worker, 'Call me Alex')
  assert.match(c.say('live', worker, 'What’s my name?'), /Alex/)
  assert.deepEqual(c.history('demo', worker), [])
  assert.doesNotMatch(c.say('live', other, 'What’s my name?'), /Alex/)
  const history = c.history('live', worker)
  assert.deepEqual(
    history.map((m) => m.from),
    ['you', 'worker', 'you', 'worker']
  )
  assert.ok(history.every((m) => Number.isSafeInteger(m.at)))
  history[0].text = 'changed'
  assert.equal(c.history('live', worker)[0].text, 'Call me Alex')
  c.clear('live', worker)
  assert.deepEqual(c.history('live', worker), [])
  assert.doesNotMatch(c.say('live', worker, 'What’s my name?'), /Alex/)
  assert.equal(c.history('live', other).length, 2)
})

test('worker answers use the latest evidence and never read raw commands or outputs', () => {
  const c = createChats()
  const ask = (text) => c.say('live', worker, text)
  assert.match(ask('What are you doing?'), /test run.*Bash/)
  assert.match(ask('What command are you running?'), /monitor/)
  assert.match(ask('Rank?'), /#1 👑 with 31 observed tool calls/)
  assert.match(ask('ETA?'), /reliable/)
  assert.match(ask('Are you conscious?'), /local office character/)
  assert.match(c.say('live', { ...worker, state: 'disconnected' }, 'Status?'), /connection dropped/)
  assert.match(
    c.say('live', { ...worker, crowned: false, rank: null, calls: 0 }, 'rank?'),
    /Unranked with 0/
  )
  assert.match(c.say('demo', { ...worker, calls: undefined }, 'rank?'), /No live call count/)
  assert.doesNotMatch(JSON.stringify(c.history('live', worker)), /private-/)
})

test('chat varies by character and conversation without changing any task or using a network', (t) => {
  const outbound = t.mock.method(globalThis, 'fetch', () => {
    throw Error('Unexpected network access')
  })
  const phrases = [
    'hello',
    'good job',
    'good job',
    'lock the fuck in',
    'Pick up the pace. Focus on the next concrete milestone, keep the checks in place, and flag any blocker.',
    'Please stop and delete it',
    'tell a joke',
    'tell a joke',
  ]
  const conversation = (a) => {
    const chat = createChats()
    return phrases.map((p) => chat.say('live', a, p))
  }
  const copy = structuredClone(worker)
  const replies = conversation(worker)
  assert.deepEqual(conversation(worker), replies)
  assert.notDeepEqual(conversation({ ...worker, name: 'Min', role: 'Design' }), replies)
  assert.notEqual(replies[1], replies[2])
  assert.notEqual(replies[6], replies[7])
  assert.match(replies[5], /unchanged|No instructions/)
  assert.equal(outbound.mock.callCount(), 0)
  assert.deepEqual(worker, copy)
})

test('empty messages do nothing and retained text and thread counts stay bounded', () => {
  const c = createChats()
  assert.equal(c.say('demo', worker, '   '), '')
  assert.deepEqual(c.history('demo', worker), [])
  for (let i = 0; i < 25; i++) c.say('demo', worker, String(i))
  c.say('demo', worker, 'A'.repeat(10000))
  const retained = c.history('demo', worker)
  assert.equal(retained.length, 40)
  assert.equal(retained[0].text, '6')
  assert.equal(retained.at(-2).text.length, 1800)
  for (let i = 0; i < 128; i++) c.say('demo', { ...worker, key: 'k' + i }, 'Hey')
  assert.deepEqual(c.history('demo', worker), [])
})

test('public announcements get three distinct reactions and rotate across turns', () => {
  const answer = (text, index, turn) => announcementReply(worker, text, { index, turn })
  for (const text of [
    'Great job everyone!',
    'Say hello everyone',
    'Who is winning?',
    'Is this private?',
    'Lock the fuck in',
    'Who wants pizza?',
    'Roll call!',
    'What do you think of the new logo?',
    'Lunch at 11:30',
    'Meeting at 3pm',
    'Tell a joke',
    'Status?',
    'Hey team, wear purple on Friday',
  ]) {
    const responses = [0, 1, 2].map((index) => answer(text, index, 0))
    assert.equal(new Set(responses).size, 3, text)
    assert.notEqual(responses[0], answer(text, 0, 1), text)
    assert.ok(
      responses.every((response) => response.length > 0 && response.length < 120),
      text
    )
  }
  assert.match(answer('Hey team, wear purple on Friday', 0, 1), /purple on Friday/)
  assert.match(answer('What do you think of the new logo?', 0, 1), /new logo/)
  assert.equal(answer('  ', 0, 0), '')
})

test('follow-ups use the right conversation and never turn an announcement into a private nickname', () => {
  const c = createChats()
  const tell = (text) => c.say('live', worker, text)
  const announce = (text, previous) => announcementReply(worker, text, { previous, index: 0 })
  tell('Call me Sky')
  tell('Meeting at 1:15')
  const before = c.history('live', worker)
  assert.match(announce('Team huddle tomorrow at 4 pm'), /4 pm/)
  assert.match(announce('Make it 5:45', 'Team huddle tomorrow at 4 pm'), /5:45/)
  assert.match(announce('What time?', 'Make it 5:45'), /5:45/)
  assert.doesNotMatch(announce('What time?'), /1:15|5:45/)
  assert.doesNotMatch(announce('Who am I?'), /Sky/)
  assert.doesNotMatch(announce('Call me Taylor'), /Taylor/)
  assert.deepEqual(c.history('live', worker), before)
  assert.match(tell('What time?'), /1:15/)
  assert.match(tell('What’s my name?'), /Sky/)
  assert.notEqual(tell('Tell me a joke'), tell('Another one!'))
  tell('Status?')
  assert.match(c.say('live', { ...worker, state: 'completed' }, 'What about now?'), /marked complete/)
})

test('public responses stay local, use reported activity and never include private tool details', (t) => {
  const outbound = t.mock.method(globalThis, 'fetch', () => {
    throw Error('Unexpected network access')
  })
  const copy = structuredClone(worker)
  const tell = (text) => announcementReply(worker, text, { index: 0, activity: 'running tests' })
  assert.match(tell('How is everyone doing?'), /running tests with Bash/)
  assert.match(tell('Leaderboard?'), /#1 👑 with 31 observed tool calls/)
  assert.match(tell('ETA?'), /reliable/)
  assert.match(tell('Please deploy'), /unchanged/)
  assert.doesNotMatch(tell('Who is working on the report?'), /private-/)
  assert.doesNotMatch(tell('<script>alert("test")</script>'), /script|alert/)
  assert.doesNotMatch(tell('password is sunshine'), /sunshine/)
  assert.equal(outbound.mock.callCount(), 0)
  assert.deepEqual(worker, copy)
})

test('a generated local reply replaces just that response, preserving history and fallback memory', () => {
  const c = createChats()
  const answer = c.say('live', worker, 'Call me Sky', { reply: '  Welcome, Sky.  ' })
  assert.equal(answer, 'Welcome, Sky.')
  assert.match(c.say('live', worker, 'Remember me?', { reply: '  ' }), /Sky/)
  assert.match(c.say('live', worker, 'Status?', { reply: false }), /test run/)
  const messages = c.history('live', worker)
  assert.equal(messages[1].text, answer)
  assert.deepEqual(
    messages.filter((m) => 'generated' in m),
    [messages[1]]
  )
  assert.equal(messages[1].generated, true)
  assert.equal(messages[1].from, 'worker')
  assert.deepEqual(c.history('demo', worker), [])
  c.clear('live', worker)
  assert.deepEqual(c.history('live', worker), [])
})
