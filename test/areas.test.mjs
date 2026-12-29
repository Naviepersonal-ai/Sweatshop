import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../server/store.mjs'
import { areaView } from '../web/areas.js'
import { demoOffice, demoAnalytics } from '../web/demo.js'

const roomId = 'codex:c1'
const sample = () => {
  const data = demoOffice()
  return { ...data, roomId, demo: true, analytics: demoAnalytics(data) }
}
const html = (id, data) => areaView(id, data).html

test('meeting room uses only the selected session and resolves direct parents', () => {
  const data = sample()
  const [lead, child, grandchild] = data.agents
  grandchild.parent = child.id
  const view = html('meeting', data)
  assert.ok(view.includes('class="hq-parent" data-worker="' + child.key + '"'))
  assert.ok(view.includes('class="hq-parent" data-worker="' + lead.key + '"'))
  assert.ok(view.indexOf('Needs attention') < view.indexOf('Delegation'))
  assert.match(view, /Waiting for approval/)
  assert.match(view, /Waiting for agent/)
  assert.doesNotMatch(view, /claude:a1|gemini:g1/)
  data.agents = data.agents.filter((a) => a !== child)
  const missing = html('meeting', data)
  assert.ok(missing.includes('ID ' + child.id))
  assert.ok(!missing.includes('data-worker="' + child.key + '"'))
})

test('project list retains separate tabs for matching providers and projects', () => {
  const data = sample()
  data.rooms[3].projectKey = data.rooms[0].projectKey
  const view = html('manager', data)
  assert.match(view, /Codex 01/)
  assert.match(view, /Codex 02/)
  assert.ok(view.includes('data-room="' + roomId + '" aria-current="true"'))
  assert.equal(view.match(/data-room=/g).length, data.rooms.length)
  assert.equal(view.match(/aria-current=/g).length, 1)
  assert.match(view, /Average duration<\/dt><dd>—/)
  assert.match(view, /Demo · simulated crew/)
})

test('retained outcomes use measured durations and the original agent links', (t) => {
  const store = new Store()
  t.after(() => store.close())
  const end = Date.now() - 1000
  const base = { provider: 'codex', session: 's1', id: 's1', project: 'Harbor' }
  for (const [kind, state, at, tool] of [
    ['UserPromptSubmit', 'working', end - 12345],
    ['PreToolUse', 'testing', end - 6000, 'Bash'],
    ['Stop', 'completed', end],
  ])
    assert.equal(store.ingest({ ...base, kind, state, tool, at }), true)
  const view = html('manager', {
    ...store.snapshot(),
    analytics: store.analytics(),
    health: { days: 1 },
  })
  assert.match(view, /Average duration<\/dt><dd>12s/)
  assert.match(view, /Bash/)
  assert.match(view, /1 task with a recorded start/)
  assert.match(view, /1 session · 1 worker/)
  assert.match(view, /data-worker="codex:s1:s1"/)
  assert.match(view, /Daily history · UTC/)
  assert.ok(view.includes(new Date(end).toISOString().slice(0, 10)))
  assert.ok(!view.includes('Demo'))
})

test('lounge only lists completed and stopped workers, with newest first', () => {
  const data = sample()
  data.agents = data.agents.slice(0, 5)
  for (const [index, state] of ['completed', 'unknown', 'disconnected', 'failed', 'stopped'].entries()) {
    data.agents[index].state = state
    data.agents[index].lastAt = 100 + index
  }
  const view = html('break', data)
  assert.equal(view.match(/data-worker=/g).length, 2)
  assert.ok(view.indexOf(data.agents[4].key) < view.indexOf(data.agents[0].key))
  assert.doesNotMatch(view, /Unknown|Disconnected|Failed/)
})

test('server separates stream, observer, collector and hook evidence from demo', () => {
  const health = {
    observe: true,
    observer: { connected: true, loaded: 3, recorded: 7, message: 'Recorded children' },
    uptime: 88,
    memory: 124 * 1048576,
    subscribers: 2,
    days: 30,
    lastSeen: { gemini: Date.now() },
    collector: true,
  }
  const live = html('server', { health, connected: false })
  assert.match(live, /Event stream disconnected/)
  assert.match(live, /3 loaded · 7 recorded/)
  assert.match(live, /124 MiB/)
  assert.match(live, /1m 28s/)
  assert.match(live, /data-action="setup"/)
  assert.equal(live.match(/No reports/g).length, 2)
  const demo = html('server', { health, connected: true, demo: true })
  assert.match(demo, /data-mode="live"/)
  assert.doesNotMatch(demo, /MiB|data-action="setup"|Recorded children/)
})

test('report labels and identifiers are escaped, unsupported areas rejected', () => {
  const data = sample()
  const unsafe = '"><img src=x onerror=alert(1)>'
  data.agents[1].name = unsafe
  data.agents[1].role = unsafe
  data.agents[1].key = unsafe
  data.agents[1].tool = unsafe
  data.agents[1].state = 'completed'
  data.rooms[0].project = unsafe
  data.analytics.tools[0].tool = unsafe
  for (const id of ['manager', 'meeting', 'break']) {
    const view = html(id, data)
    assert.ok(view.includes('&lt;img'))
    assert.doesNotMatch(view, /<img/)
  }
  assert.doesNotMatch(html('server', { health: { observer: { message: unsafe } } }), /<img/)
  assert.throws(() => areaView('__proto__', data), RangeError)
})

test('fresh live install has no workers, reported activity or demo labels', () => {
  const data = { agents: [], rooms: [], health: {} }
  for (const id of ['manager', 'meeting', 'break', 'server']) {
    const view = html(id, data)
    assert.doesNotMatch(view, /Demo|data-worker=|NaN|undefined/)
    assert.ok(view.includes('data-area="' + id + '"'))
  }
})
