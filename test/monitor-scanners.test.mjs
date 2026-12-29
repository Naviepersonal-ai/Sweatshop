import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { annotation, MonitorFeed } from '../server/monitor.mjs'
import { createClaudeScanner } from '../server/live-claude.mjs'
import { createCodexScanner } from '../server/live-codex.mjs'
import { createGeminiScanner } from '../server/live-gemini.mjs'

const hidden = 'PRIVATE_TOOL_OUTPUT'
const stamp = (age) => new Date(Date.now() - age).toISOString()
function fixture(t, create, ...parts) {
  const home = mkdtempSync(join(tmpdir(), 'monitor-source-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const path = join(home, ...parts)
  mkdirSync(dirname(path), { recursive: true })
  return {
    scan: create({ home, env: {} }),
    append: (row) => appendFileSync(path, JSON.stringify(row) + '\n'),
  }
}

function checkPair(start, end, text) {
  const a = annotation(start)
  const b = annotation(end)
  assert.ok(a.ref && a.ref === b.ref)
  assert.ok(a.text.includes(text))
  assert.ok(!b.text)
  assert.ok(!JSON.stringify([start, end]).includes(text))
  assert.ok(!JSON.stringify([start, end, a, b]).includes(hidden))
  assert.equal(annotation(structuredClone(start)), undefined)
}

test('Claude monitor matches overlapping calls to out-of-order results across scans', async (t) => {
  const { append, scan } = fixture(
    t,
    createClaudeScanner,
    '.claude',
    'projects',
    'demo',
    'room',
    'subagents',
    'agent-abc.jsonl'
  )
  const base = { sessionId: 'room', agentId: 'abc' }
  append({
    ...base,
    type: 'assistant',
    timestamp: stamp(3000),
    message: {
      content: [
        { type: 'tool_use', id: 'one', name: 'Bash', input: { command: 'npm test' } },
        {
          type: 'tool_use',
          id: 'two',
          name: 'Edit',
          input: { file_path: 'src/index.js', new_string: hidden },
        },
      ],
    },
  })
  const starts = await scan()
  append({
    ...base,
    type: 'user',
    timestamp: stamp(2000),
    message: {
      content: [
        { type: 'tool_result', tool_use_id: 'two', content: hidden },
        { type: 'tool_result', tool_use_id: 'one', content: hidden, is_error: true },
      ],
    },
  })
  const ends = await scan()
  assert.deepEqual(
    ends.map((e) => [e.kind, e.tool]),
    [
      ['PostToolUse', 'Edit'],
      ['PostToolUseFailure', 'Bash'],
    ]
  )
  checkPair(starts[0], ends[1], 'npm test')
  checkPair(starts[1], ends[0], 'index.js')
  assert.notEqual(annotation(starts[0]).ref, annotation(starts[1]).ref)
  assert.deepEqual(await scan(), [])
})

test('Codex monitor reads JSON arguments and literal commands from custom calls without replaying source', async (t) => {
  const { append, scan } = fixture(t, createCodexScanner, '.codex', 'sessions', 'rollout-activity.jsonl')
  append({ type: 'session_meta', timestamp: stamp(4500), payload: { id: 'desk' } })
  const item = (age, payload) => append({ type: 'response_item', timestamp: stamp(age), payload })
  item(3500, {
    type: 'function_call',
    call_id: 'one',
    name: 'exec_command',
    arguments: JSON.stringify({ cmd: 'git status' }),
  })
  item(3000, { type: 'function_call_output', call_id: 'one', output: hidden })
  item(2500, {
    type: 'custom_tool_call',
    call_id: 'two',
    name: 'exec',
    input: "text(await tools.exec_command({cmd:'npm test'}))",
  })
  item(1800, { type: 'custom_tool_call_output', call_id: 'two', output: hidden })
  item(1600, {
    type: 'custom_tool_call',
    call_id: 'three',
    name: 'apply_patch',
    input: '*** Begin Patch\n*** Add File: hello.js\n+' + hidden + '\n*** End Patch',
  })
  item(1200, { type: 'custom_tool_call_output', call_id: 'three', output: hidden })
  const events = await scan()
  checkPair(events[0], events[1], 'git status')
  checkPair(events[2], events[3], 'npm test')
  checkPair(events[4], events[5], 'hello.js')
  assert.deepEqual((await scan()).map(annotation), events.map(annotation))
})

test('Gemini monitor preserves per-child identity through repeated tool records and errors', async (t) => {
  const { append, scan } = fixture(
    t,
    createGeminiScanner,
    '.gemini',
    'tmp',
    'demo',
    'chats',
    'parent',
    'agent.jsonl'
  )
  append({ sessionId: 'agent', kind: 'subagent', startTime: stamp(4500) })
  const call = {
    id: 'invoke#1',
    name: 'run_shell_command',
    args: { command: 'git status' },
    timestamp: stamp(2500),
  }
  const record = (status) =>
    append({
      type: 'gemini',
      id: 'msg',
      timestamp: stamp(2000),
      toolCalls: [{ ...call, status, result: hidden }],
    })
  record('executing')
  record('executing')
  const starts = await scan()
  record('error')
  const tools = (await scan()).filter((e) => e.tool)
  assert.deepEqual(
    tools.map((e) => e.kind),
    ['BeforeTool', 'ToolFailed']
  )
  assert.ok(tools.every((e) => e.session === 'parent' && e.id === 'agent'))
  assert.deepEqual(annotation(starts.at(-1)), annotation(tools[0]))
  checkPair(tools[0], tools[1], 'git status')
  const feed = new MonitorFeed()
  t.after(() => feed.close())
  for (const row of [...starts, ...tools, ...(await scan())]) feed.record(row, annotation(row))
  const activity = feed.read('gemini:parent:agent')
  assert.equal(activity.length, 1)
  assert.equal(activity[0].text, 'git status')
  assert.equal(activity[0].phase, 'error')
  assert.deepEqual(feed.read('gemini:parent:parent'), [])
})
