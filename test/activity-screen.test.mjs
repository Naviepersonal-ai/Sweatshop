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
  assert.match(html, /Use Agents/)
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
  assert.doesNotMatch(demo, /Use Agents/)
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

test('a hidden tool result on a completed worker keeps the earlier preview with its own timing', () => {
  const html = render({
    agent: { ...agent, state: 'completed', tool: 'Tool', live: true },
    rows: [
      {
        ...rows[1],
        at: now - 600,
        endedAt: now - 200,
        phase: 'returned',
        result: { exitCode: 1 },
        text: 'npm run test …',
      },
      {
        at: now - 62,
        endedAt: now,
        tool: 'Tool',
        phase: 'returned',
        text: null,
        result: { durationMs: 62 },
      },
    ],
    progress: [{ kind: 'update', key: agent.key, at: now - 200, text: 'Checked the build.' }],
  })
  assert.match(html, /History/)
  assert.match(html, /act-console[\s\S]*Earlier preview[\s\S]*<code>.*npm run test …<\/code>/)
  assert.match(html, /act-phase">Returned · [^<]*Duration 400 ms/)
  assert.match(html, /Exit 1/)
  assert.match(html, /act-hidden">Newer report · Tool · Returned · [^<]*Duration 62 ms · Preview hidden/)
  assert.match(html, /Checked the build\./)
  assert.match(html, /Timeline/)
  assert.doesNotMatch(html, /Since start|>Live</)
})

test('a worker without a printable preview never substitutes a command or private data', () => {
  const html = render({
    agent: { ...agent, state: 'stopped', live: false },
    rows: [
      { at: now - 200, key: 'different', tool: 'Read', text: 'other-worker.js' },
      {
        at: now,
        tool: 'Tool',
        phase: 'returned',
        text: null,
        input: 'unsafe',
        result: { output: 'private' },
      },
    ],
  })
  assert.match(html, /Last report/)
  assert.match(html, /Preview hidden/)
  assert.doesNotMatch(html, /<code>|other-worker|unsafe|private|Since start/)
})

test('the most recently reported visible target replaces older commands and is escaped', () => {
  const html = render({
    rows: [{ ...rows[0], endedAt: now + 400, text: 'src/<target>.js' }, rows[1]],
    progress: [
      { at: now, text: 'Current update' },
      { at: now - 50, text: 'Prior update' },
      { at: now - 500, text: 'Old update' },
    ],
  })
  assert.match(html, /<code>src\/&lt;target&gt;\.js<\/code>/)
  assert.match(html, /Current update[\s\S]*Prior update/)
  assert.doesNotMatch(html, /<target>|Old update|Since start|npm test/)
})
