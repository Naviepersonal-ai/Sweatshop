import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityScreen } from '../web/activity-screen.js'

const now = Date.now()
const agent = {
  key: 'one',
  project: 'A & B',
  state: 'running',
  tool: 'Bash',
  lastAt: now,
  live: true,
  history: [{ at: now - 4000, kind: 'SessionStart' }],
}
const rows = [
  { at: now - 3000, endedAt: now - 1000, phase: 'returned', tool: 'Read', text: 'src/file.js' },
  { at: now, phase: 'started', tool: 'Bash', text: 'npm test' },
]
const render = (overrides = {}) => activityScreen({ agent, rows, connected: true, ...overrides })

test('timeline plots measured tool spans and leaves unmatched starts as points', () => {
  const html = render()
  assert.match(html, /left:25\.000%;width:50\.000%/)
  assert.match(html, /left:100\.000%;width:0\.000%/)
  assert.match(html, /src\/file\.js/)
  assert.match(html, /npm test/)
  assert.match(html, /Since start/)
  assert.match(html, /Watch window/)
  assert.doesNotMatch(html, /<img|<video/)
})

test('paused, offline and historical views never imply a running tool', () => {
  for (const [args, label] of [
    [{ error: true }, 'Feed paused'],
    [{ connected: false }, 'Offline'],
    [{ agent: { ...agent, live: false } }, 'History'],
    [{ agent: { ...agent, state: 'approval' } }, 'Waiting'],
  ]) {
    const html = render(args)
    assert.ok(html.includes(label))
    assert.doesNotMatch(html, /Since start/)
  }
  const demo = render({ demo: true, rows: null })
  assert.match(demo, /Simulated/)
  assert.doesNotMatch(demo, /Watch window/)
})

test('only escaped public progress, filtered previews and numeric results enter the panel', () => {
  const result = {
    passed: 9,
    failed: 1,
    skipped: 0,
    tests: 10,
    durationMs: 820,
    exitCode: 1,
    output: 'private output',
  }
  const html = render({
    rows: [{ ...rows[0], tool: 'Tool<1>', text: 'a"<img>.js', result }],
    progress: [
      { at: now, text: 'a < b && c', kind: 'update', key: agent.key },
      { at: now, text: 'private message', kind: 'message' },
      { at: now, text: 'another worker', key: 'two' },
    ],
  })
  for (const part of [
    'A &amp; B',
    'a&quot;&lt;img&gt;.js',
    'Tool&lt;1&gt;',
    'a &lt; b &amp;&amp; c',
    '10 tests',
    '9 passed',
    '1 failed',
    '0 skipped',
    '820 ms',
    'Exit 1',
  ])
    assert.ok(html.includes(part), part)
  assert.doesNotMatch(html, /<img|private|another worker/)
})
