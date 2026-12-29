import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createStaff, managerOrder, replies, resolveTarget, workerOrder } from '../web/orders.js'
import { createPatrol, supervisor } from '../web/patrol.js'
import { createManager } from '../web/manager.js'
import { createOfficeChat } from '../web/office-chat.js'

const rae = Object.freeze({
  name: 'Rae',
  key: 'one',
  seat: 20,
  room: 'floor',
  state: 'working',
  rank: 1,
  calls: 9,
  crowned: true,
})
const kim = Object.freeze({ name: 'Kim Ray', key: 'two', seat: 21, room: 'floor', state: 'approval' })
const ben = Object.freeze({
  name: 'Ben',
  key: 'three',
  seat: 39,
  room: 'floor',
  state: 'running',
  slacking: true,
})
const team = Object.freeze([rae, kim, ben])

test('worker orders recognize only direct whole phrases and have a matching local response', () => {
  const cases = {
    fire: ['You’re fired!', 'i am firing you', 'pack your things'],
    rehire: ['Welcome back', 'You are rehired'],
    leave: ['Get out of my office', "You're dismissed", 'go back to your desk'],
    work: ['   GET   BACK to WORK, please! ', 'stop slacking off', 'lock the fuck in'],
    come: ['Report to my office', 'come here', 'follow me'],
    cuff: ['Put the cuffs on', 'handcuff yourself'],
    uncuff: ['Handcuffs off', 'release yourself'],
    sleep: ['Take a nap', 'go to sleep'],
    stay: ['Don’t leave', 'stay put'],
  }
  for (const [verb, examples] of Object.entries(cases)) {
    assert.ok(replies[verb]?.length > 6)
    for (const text of examples) assert.equal(workerOrder(text), verb, text)
  }
  for (const text of [
    '',
    'Am I fired?',
    'Please don’t go to sleep',
    'Never leave',
    'I heard “you’re fired”',
    'you’re fired and close the window',
    'Run tests',
    'Can we talk?',
  ])
    assert.equal(workerOrder(text), null, text)
})

test('manager commands distinguish reports, patrol changes, named orders and ordinary chat', () => {
  for (const [verb, text] of Object.entries({
    help: 'Hey Ellis, can you please show commands?',
    pause: 'pause your rounds',
    resume: 'resume patrol',
    autoOn: 'if you see someone slacking off, whip them',
    autoOff: 'don’t whip anyone',
    slackers: 'Who is sleeping?',
    blockers: 'Who needs help?',
    report: 'Give me a status report',
    leading: 'Who is working hardest?',
    unknown: 'run this command in the terminal',
    chat: 'What’s your favorite color?',
  }))
    assert.deepEqual(managerOrder(text), { verb }, text)
  for (const [verb, text] of Object.entries({
    summon: 'Ellis, bring Rae to my office',
    inspect: 'Go check on Rae, please.',
    leave: 'send Rae home',
    work: 'tell Rae to get back to work',
    sleep: 'let Rae take a nap',
    cuff: 'handcuff Rae',
    uncuff: 'release Rae',
    fire: 'fire Rae',
    rehire: 'bring back Rae',
    whip: 'go whip Rae',
  }))
    assert.deepEqual(managerOrder(text), { verb, target: 'rae' }, text)
  assert.deepEqual(managerOrder('inspect'), { verb: 'inspect', target: '' })
  assert.deepEqual(managerOrder('do not fire Rae'), { verb: 'unknown' })
})

test('only direct commands to Ellis override worker selection', () => {
  for (const [action, examples] of Object.entries({
    fire: [
      'you’re fired!',
      'fire Ellis',
      'Ellis, you are fired.',
      'sack the manager',
      'ur getting fired',
    ],
    rehire: ['rehire Ellis', 'you’re rehired', 'bring back the manager', 'I rehire you'],
    cuff: ['cuff yourself', 'please handcuff Ellis', 'put cuffs on yourself'],
    uncuff: ['uncuff yourself', 'free Ellis', 'take your cuffs off'],
    whip: ['whip Ellis', 'go whip yourself'],
    desk: ['go to your desk', 'return to your desk', 'send Ellis back to his desk'],
    resume: ['resume Ellis', 'get back on patrol'],
  })) {
    for (const text of examples) assert.deepEqual(managerOrder(text), { verb: 'self', action }, text)
  }
  for (const verb of ['whip', 'fire', 'rehire', 'cuff', 'uncuff']) {
    assert.deepEqual(managerOrder(verb), { verb, target: '' })
    assert.deepEqual(managerOrder(verb + ' desk 3'), { verb, target: 'desk 3' })
  }
  for (const text of [
    'don’t fire Ellis',
    'you’re not fired',
    'I heard “you’re fired”',
    'cuff yourself and fire Rae',
    'you’re fired and close this',
    'please don’t whip Ellis',
    'fire Ellis Smith',
  ])
    assert.notEqual(managerOrder(text).verb, 'self', text)
})

// Exercise the actual controller, command inputs and chat queues without
// loading a browser, speaking, or reading any local provider settings.
function managerFixture(t, bridge, workers = team) {
  const nodes = new Map()
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        dataset: {},
        value: '',
        children: id === 'roundControls' ? ['pause', 'auto', 'report'].map(node) : [],
        classList: { toggle() {} },
        addEventListener() {},
        setAttribute() {},
        blur() {},
      })
    return nodes.get(id)
  }
  const previous = globalThis.document
  globalThis.document = { getElementById: node }
  t.after(() => {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  })
  let mode = 'live'
  const acts = [],
    spoken = [],
    swings = []
  const chats = createOfficeChat({
    bridge,
    lookup: () => supervisor,
    spoken: (_, agent, text) => spoken.push([agent.key, text]),
    changed: () => manager.refresh(),
  })
  const manager = createManager({
    mode: () => mode,
    crew: () => workers,
    chats,
    act: (worker, verb) => !!acts.push([worker.key, verb]),
    summon: () => false,
    portrait: () => () => 'local-avatar',
    changed() {},
    voices: { stop() {}, speak() {} },
    sound: { prepareSound() {}, snapWhip() {}, soundEnabled: () => false },
    whipEllis: () => swings.push(mode) === 1,
    error: assert.fail,
  })
  manager.refresh()
  return {
    chats,
    manager,
    acts,
    spoken,
    swings,
    node,
    send(text) {
      node('managerInput').value = text
      node('managerInput').onkeydown({ key: 'Enter', preventDefault() {} })
    },
    move(next) {
      mode = next
      manager.moved()
    },
  }
}

test('manager desk, cuff and dismissal states are per mode and keep worker orders separate', (t) => {
  const { manager, send, acts, move, node } = managerFixture(t)
  const order = manager.order
  node('orderTarget').value = kim.key
  node('orderTarget').onchange()
  send('cuff')
  assert.deepEqual(acts, [[kim.key, 'cuff']])
  assert.equal(order().cuffed, false)
  send('pause patrol')
  send('inspect desk 1')
  assert.equal(order().key, rae.key)
  send('cuff yourself')
  assert.ok(order().cuffed && order().paused)
  assert.equal(order().key, undefined)
  assert.equal(manager.visit(0, rae.key), false)
  assert.match(node('ellisActions').innerHTML, /data-ellis-action="uncuff"/)
  assert.equal(manager.self('desk'), false)
  assert.equal(manager.self('resume'), false)
  send('uncuff Ellis')
  assert.ok(!order().cuffed && order().paused)
  send('go to your desk')
  assert.ok(order().atDesk && order().paused)
  assert.match(node('ellisActions').innerHTML, /data-ellis-action="resume"/)
  send('fire Rae')
  assert.equal(acts.length, 1)
  send('report')
  assert.match(node('managerLog').innerHTML, /on this floor working/)
  move('demo')
  assert.ok(!order().atDesk && !order().paused)
  send('fire Ellis')
  assert.ok(order().dismissed && order().paused)
  move('live')
  assert.ok(order().atDesk && !order().dismissed)
  manager.reset('demo')
  assert.ok(order().atDesk)
  send('resume patrol')
  assert.ok(!order().atDesk && !order().paused)
  move('demo')
  assert.ok(!order().dismissed && !order().paused)
})

test('firing cancels pending local replies, patrol visits and swings, rehire starts fresh', async (t) => {
  const started = Promise.withResolvers()
  const answer = Promise.withResolvers()
  let stopped = false
  const { manager, chats, send, spoken, node, acts } = managerFixture(t, {
    status: () => ({ available: true }),
    reply: () => {
      started.resolve()
      return answer.promise
    },
    cancel: () => {
      stopped = true
    },
  })
  send('whip desk 1')
  assert.ok(manager.visit(0, rae.key))
  const waiting = chats.direct('live', supervisor, 'Hello')
  await started.promise
  const previous = spoken.length
  send('you’re fired')
  assert.ok(stopped && manager.order().dismissed && manager.order().paused)
  assert.equal(manager.order().key, undefined)
  assert.match(node('managerLog').innerHTML, /Ellis was fired/)
  assert.match(node('ellisActions').innerHTML, /data-ellis-action="rehire"/)
  assert.ok(node('orderTarget').disabled)
  answer.resolve({ text: 'obsolete reply' })
  await waiting
  for (const text of ['report', 'resume patrol', 'let desk 1 sleep', 'hey', 'rehire Rae']) send(text)
  assert.equal(manager.visit(19, ben.key), false)
  assert.equal(manager.hit('late hit'), false)
  assert.equal(manager.self('whip'), false)
  assert.equal(spoken.length, previous)
  assert.deepEqual(chats.speech('live', supervisor.key), [])
  send('you’re rehired')
  assert.ok(!manager.order().dismissed && !manager.order().paused)
  assert.doesNotMatch(node('managerLog').innerHTML, /obsolete reply/)
  assert.equal(manager.impact(0, rae.key), undefined)
  assert.deepEqual(acts, [])
  assert.ok(manager.visit(19, ben.key))
  assert.equal(manager.impact(19, ben.key), ben)
  assert.equal(manager.impact(19, ben.key), undefined)
  assert.deepEqual(acts, [[ben.key, 'work']])
})

test('Ellis reacts only on confirmed impact, with no duplicate audio', (t) => {
  const { manager, chats, send, node, spoken, swings } = managerFixture(t)
  send('whip Ellis')
  assert.deepEqual(swings, ['live'])
  assert.deepEqual(chats.speech('live', supervisor.key), [])
  assert.ok(manager.hit('My clipboard!'))
  assert.match(node('managerLog').innerHTML, /My clipboard!/)
  assert.equal(chats.speech('live')[0].kind, 'reaction')
  assert.equal(manager.self('whip'), false)
  assert.equal(manager.self('bogus'), false)
  assert.equal(manager.hit(''), false)
  assert.deepEqual(spoken, [])
})

test('targets use floor-local numbered desks, selected keys and unique names without guessing', () => {
  for (const [query, expected] of [
    ['desk #1', rae],
    ['#02', kim],
    ['worker 20', ben],
    ['seat 21', null],
    ['desk 0', null],
    ['the selected worker', kim],
    ['them', kim],
    ['', kim],
    ['Kim', kim],
    ['KIM RAY', kim],
    ['K', null],
    ['everyone', null],
    ['missing', null],
  ])
    assert.equal(resolveTarget(team, query, kim.key), expected, query)
  const duplicate = { ...kim, key: 'four' }
  assert.equal(resolveTarget([...team, duplicate], 'Kim Ray'), null)
  assert.equal(resolveTarget([...team, { ...duplicate, name: 'Kim View' }], 'Kim'), null)
  assert.equal(resolveTarget(team, 'her', 'gone'), null)
})

test('staff effects follow individual keys, leave provider evidence untouched and isolate Live and Demo', () => {
  const staff = createStaff()
  assert.equal(staff.paint('live', null), null)
  assert.equal(staff.act('live', null, 'cuff'), false)
  assert.equal(staff.act('live', rae, 'approve'), false)
  assert.equal(staff.act('live', rae, 'sleep'), true)
  assert.equal(staff.act('live', rae, 'cuff'), true)
  assert.deepEqual(staff.paint('live', rae), { ...rae, cuffed: true, slacking: true })
  assert.deepEqual(staff.paint('demo', rae), rae)
  assert.deepEqual(staff.paint('live', kim), kim)
  const updated = { ...rae, seat: 39, state: 'completed', calls: 13, rank: null, crowned: false }
  assert.deepEqual(staff.paint('live', updated), { ...updated, cuffed: true, slacking: true })
  staff.act('live', updated, 'uncuff')
  assert.equal(staff.paint('live', rae).cuffed, false)
  for (const v of ['work', 'leave', 'come']) {
    staff.act('live', rae, 'sleep')
    staff.act('live', rae, v)
    assert.equal(staff.paint('live', rae).slacking, false)
  }
  staff.act('demo', rae, 'sleep')
  staff.reset('live')
  assert.deepEqual(staff.paint('live', rae), rae)
  assert.equal(staff.paint('demo', rae).slacking, true)
})

test('dismissal clears accessories, prevents further actions and can be reversed independently', () => {
  const staff = createStaff()
  staff.act('demo', rae, 'sleep')
  staff.act('demo', rae, 'cuff')
  assert.ok(staff.act('demo', rae, 'fire'))
  assert.deepEqual(staff.paint('demo', rae), { ...rae, dismissed: true, cuffed: false, slacking: false })
  for (const action of ['stay', 'work', 'cuff', 'sleep', 'come'])
    assert.equal(staff.act('demo', rae, action), false)
  assert.deepEqual(staff.paint('live', rae), rae)
  assert.ok(staff.act('demo', rae, 'rehire'))
  assert.deepEqual(staff.paint('demo', rae), rae)
})

function rounds() {
  const visits = []
  const patrol = createPatrol((seat, key) => visits.push({ seat, key }))
  return {
    visits,
    patrol,
    step: (seconds) => {
      for (let i = 0; i < 20 * seconds; i++) patrol.step(0.05)
    },
  }
}
test('an explicit manager visit outranks automatic rounds and runs once even when paused', () => {
  const { visits, patrol, step } = rounds()
  const order = { id: 31, key: rae.key, paused: true, auto: true }
  patrol.update('a', team, order)
  step(2)
  patrol.update('a', team, { ...order })
  step(18)
  assert.deepEqual(visits, [{ seat: 0, key: rae.key }])
  patrol.update('a', team, { ...order, id: 32, key: kim.key })
  step(12)
  assert.deepEqual(visits, [
    { seat: 0, key: rae.key },
    { seat: 1, key: kim.key },
  ])
})

test('a manager order for a missing or dismissed worker never sends a paused manager to a bystander', () => {
  const { visits, patrol, step } = rounds()
  const order = { id: 31, key: rae.key, paused: true }
  patrol.update('a', team, order)
  step(0.5)
  patrol.update('a', [{ ...rae, dismissed: true }, kim], order)
  step(13)
  assert.deepEqual(visits, [])
  patrol.update('a', [kim], { ...order, id: 32 })
  step(13)
  assert.deepEqual(visits, [])
})

test('automatic rounds prioritize sleeping workers, normal rounds prioritize blockers and skip dismissals', () => {
  for (const [auto, staff, expected] of [
    [true, team, ben],
    [false, team, kim],
    [true, [rae, kim, { ...ben, dismissed: true }], kim],
  ]) {
    const { visits, patrol, step } = rounds()
    patrol.update('a', staff, { id: 4, auto, paused: false })
    step(15)
    assert.deepEqual(visits[0], { seat: expected.seat % 20, key: expected.key })
  }
})

test('new manager instructions can interrupt a walk without a stale impact or room leak', () => {
  const { visits, patrol, step } = rounds()
  patrol.update('one', team, { id: 1, key: rae.key })
  step(1)
  patrol.update('one', team, { id: 2, paused: true })
  const before = { ...patrol.state }
  step(9)
  assert.deepEqual(patrol.state, before)
  assert.deepEqual(visits, [])
  patrol.update('one', team, { id: 3, key: ben.key, paused: true })
  step(10)
  patrol.update('two', [kim], { id: 3, key: kim.key, paused: true })
  step(10)
  assert.deepEqual(visits, [
    { seat: 19, key: ben.key },
    { seat: 1, key: kim.key },
  ])
})

test('screenshot language, local actions and orders to wake without whipping stay distinct', () => {
  assert.equal(workerOrder('Ur getting fired'), 'fire')
  assert.equal(workerOrder('get out'), 'leave')
  assert.equal(workerOrder('Please leave the office now!'), 'leave')
  assert.equal(workerOrder('cuff'), 'cuff')
  assert.equal(workerOrder('uncuff'), 'uncuff')
  assert.equal(workerOrder('im serious'), null)
  assert.equal(workerOrder("You're not fired."), null)
  assert.deepEqual(managerOrder('wake desk 1 up'), { verb: 'work', target: 'desk 1' })
  assert.deepEqual(managerOrder('wake up desk 1'), { verb: 'work', target: 'desk 1' })
  assert.deepEqual(managerOrder('whip desk 1'), { verb: 'whip', target: 'desk 1' })
  assert.deepEqual(managerOrder('what are you doing?'), { verb: 'duty' })
})

test('starting a break mid-swing leaves auto contact to the Lounge and still allows explicit orders', (t) => {
  const sleepy = { ...ben }
  const { manager, acts, send } = managerFixture(t, undefined, [sleepy])
  assert.ok(manager.visit(19, sleepy.key))
  sleepy.state = 'completed'
  assert.equal(manager.impact(19, sleepy.key), undefined)
  assert.equal(manager.visit(19, sleepy.key), false)
  sleepy.state = 'stopped'
  assert.equal(manager.visit(19, sleepy.key), false)
  assert.deepEqual(acts, [])
  send('whip desk 20')
  assert.ok(manager.visit(19, sleepy.key))
  assert.equal(manager.impact(19, sleepy.key), sleepy)
  assert.deepEqual(acts, [[sleepy.key, 'work']])
})
