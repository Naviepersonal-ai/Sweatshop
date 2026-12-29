import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { roomTabs, summonList } from '../web/tabs.js'
import { getPreference, preferenceId, setPreference } from '../web/preferences.js'

const rooms = Array.from({ length: 8 }, (_, i) => {
  const provider = i % 2 ? 'claude' : 'codex'
  const session = 'session-' + Math.floor(i / 2)
  return {
    id: provider + ':' + session,
    provider,
    session,
    project: 'Test',
    projectKey: i < 6 ? 'a' : 'b',
  }
})
const tabs = (project) => roomTabs('live', rooms, project)

beforeEach(() => {
  setPreference('closedLive', [])
  setPreference('closedDemo', [])
})

test('close buttons require over five rooms in scope and leave one open', () => {
  assert.equal(roomTabs('live', rooms.slice(0, 5)).canClose, false)
  assert.equal(tabs('b').hide(rooms[6].id), undefined)
  assert.equal(tabs('a').hide(rooms[7].id), undefined)
  assert.deepEqual(tabs().closed, [])
  for (let i = 0; i < 5; i++) {
    assert.equal(tabs('a').hide(rooms[i].id), rooms[i + 1].id)
    assert.equal(tabs('a').visible.length, 5 - i)
  }
  assert.equal(tabs('a').hide(rooms[5].id), undefined)
  assert.deepEqual(tabs('a').visible, [rooms[5]])
  assert.deepEqual(tabs('b').visible, rooms.slice(6))
  assert.deepEqual(tabs().closed, rooms.slice(0, 5))
})

test('closing the last tab in the strip selects its left neighbor and never changes the snapshot', () => {
  const snapshot = structuredClone(rooms)
  assert.equal(tabs().hide(rooms[7].id), rooms[6].id)
  assert.equal(tabs().hide(rooms[6].id), rooms[5].id)
  assert.deepEqual(rooms, snapshot)
  assert.equal(tabs('b').project, '')
  assert.deepEqual([...tabs().projects.keys()], ['a'])
  assert.deepEqual(tabs('a').closed, rooms.slice(6))
  assert.equal(tabs('a').reveal(rooms[7].id), '')
  assert.deepEqual(tabs('b').visible, [rooms[7]])
  assert.equal(tabs('b').reveal(rooms[6].id), 'b')
  assert.deepEqual(tabs().visible, rooms)
})

test('closed tabs use opaque IDs and stay closed through polling, retention and mode changes', () => {
  tabs().hide(rooms[0].id)
  assert.deepEqual(getPreference('closedLive', []), [preferenceId(rooms[0].id)])
  assert.match(getPreference('closedLive', [])[0], /^[\da-f]{16}$/)
  assert.deepEqual(roomTabs('demo', rooms).visible, rooms)
  roomTabs('demo', rooms).hide(rooms[1].id)
  assert.deepEqual(roomTabs('live', []).closed, [])
  const refresh = [{ ...rooms[0], project: 'Updated' }, rooms[1]]
  assert.deepEqual(roomTabs('live', refresh).visible, [rooms[1]])
  assert.deepEqual(roomTabs('live', refresh.slice(0, 1)).visible, [])
  assert.deepEqual(tabs().closed, [rooms[0]])
  tabs().hide(rooms[1].id)
  tabs().revealAll()
  assert.deepEqual(tabs().visible, rooms)
  assert.deepEqual(roomTabs('demo', rooms).closed, [rooms[1]])
})

test('summon dialog escapes room labels, project names and session identifiers', () => {
  const bad = '"><img>'
  const html = summonList([{ ...rooms[0], project: bad, session: bad, id: bad }], () => bad)
  assert.doesNotMatch(html, /<img>/)
  assert.match(html, /data-summon-room="&quot;&gt;&lt;img&gt;"/)
  assert.match(html, /data-action="summonAll"/)
})
