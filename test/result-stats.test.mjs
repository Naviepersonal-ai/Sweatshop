import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createClaudeScanner } from '../server/live-claude.mjs'
import { createCodexScanner } from '../server/live-codex.mjs'
import { createGeminiScanner } from '../server/live-gemini.mjs'
import { annotation, MonitorFeed } from '../server/monitor.mjs'
import { claudeStats, codexStats, geminiStats } from '../server/result-stats.mjs'

const secret = 'PRIVATE_DIAGNOSTIC'
const tap = `TAP version 13
ok 1 - ${secret}
1..12
# tests 12
# suites 0
# pass 9
# fail 2
# cancelled 0
# skipped 1
# todo 0
# duration_ms 53.684125
`
const totals = { tests: 12, passed: 9, failed: 2, skipped: 1, durationMs: 54 }
const python = '======== 1 failed, 5 passed, 2 skipped, 1 warning in 0.24s ========'
const stamp = (age) => new Date(Date.now() - age).toISOString()

function fixture(t, create, provider, ...path) {
  const home = mkdtempSync(join(tmpdir(), 'monitor-stats-'))
  const file = join(home, ...path)
  mkdirSync(dirname(file), { recursive: true })
  const scan = create({ home, env: {} })
  const feed = new MonitorFeed()
  t.after(() => {
    feed.close()
    rmSync(home, { recursive: true, force: true })
  })
  return {
    append: (data) => appendFileSync(file, JSON.stringify(data) + '\n'),
    async rows() {
      const events = await scan()
      for (const event of events) feed.record(event, annotation(event))
      const activity = feed.read(provider + ':office:office')
      assert.ok(!JSON.stringify([activity, events, events.map(annotation)]).includes(secret))
      assert.ok(events.every((event) => !('result' in event)))
      return activity.filter((row) => row.result)
    },
  }
}

test('Claude associates failure summaries across polls only with a verified shell call', async (t) => {
  const { append, rows } = fixture(
    t,
    createClaudeScanner,
    'claude',
    '.claude',
    'projects',
    'demo',
    'office.jsonl'
  )
  const row = (type, age, ...content) =>
    append({ sessionId: 'office', type, timestamp: stamp(age), message: { content } })
  row(
    'assistant',
    4000,
    { type: 'tool_use', name: 'Bash', id: 'first', input: { command: 'npm test' } },
    { type: 'tool_use', name: 'Read', id: 'second', input: { file_path: 'tests.txt' } },
    { type: 'tool_use', name: 'Bash', id: 'late', input: { command: 'npm run build' } }
  )
  assert.deepEqual(await rows(), [])
  const end = (id) => ({
    type: 'tool_result',
    tool_use_id: id,
    content: [{ type: 'text', text: 'Exit code 1\n' + tap }],
    is_error: true,
  })
  row('user', 3000, { type: 'text', text: tap }, end('unknown'), end('second'))
  row('user', 5000, end('late'))
  assert.deepEqual(await rows(), [])
  row('user', 2000, end('first'))
  const result = await rows()
  assert.equal(result.length, 1)
  assert.equal(result[0].tool, 'Bash')
  assert.equal(result[0].phase, 'error')
  assert.deepEqual(result[0].result, { ...totals, exitCode: 1 })
})

test('Codex matches tool kind and ID before accepting CLI headers or code-mode JSON', async (t) => {
  const { append, rows } = fixture(
    t,
    createCodexScanner,
    'codex',
    '.codex',
    'sessions',
    'rollout-office.jsonl'
  )
  append({ type: 'session_meta', timestamp: stamp(6000), payload: { id: 'office' } })
  const item = (age, type, call_id, data) =>
    append({ type: 'response_item', timestamp: stamp(age), payload: { type, call_id, ...data } })
  const output =
    'Chunk ID: 18a20c\nWall time: 0.2 seconds\nProcess exited with code 1\nOriginal token count: 53\nOutput:\n' +
    tap
  item(5000, 'function_call', 'cli', { name: 'exec_command', arguments: '{"cmd":"node --test"}' })
  item(4900, 'function_call', 'file', { name: 'read_file' })
  item(4800, 'custom_tool_call', 'code', {
    name: 'exec',
    input: "text(await tools.exec_command({cmd:'pytest'}))",
  })
  item(4700, 'custom_tool_call_output', 'cli', { output })
  item(4600, 'function_call_output', 'file', { output })
  item(4500, 'function_call_output', 'other', { output })
  assert.deepEqual(await rows(), [])
  item(4000, 'function_call_output', 'cli', { output })
  item(3500, 'custom_tool_call_output', 'code', {
    output: [
      {
        type: 'input_text',
        text: JSON.stringify({
          chunk_id: '23fd',
          wall_time_seconds: 2.32,
          exit_code: 1,
          output: secret + '\n' + python,
          passed: 99,
          secret,
        }),
      },
    ],
  })
  const expected = [
    { ...totals, exitCode: 1, durationMs: 200 },
    { failed: 1, passed: 5, skipped: 2, durationMs: 2320, exitCode: 1 },
  ]
  assert.deepEqual(
    (await rows()).map((row) => row.result),
    expected
  )
  assert.deepEqual(
    (await rows()).map((row) => row.result),
    expected
  )
})

test('Gemini excludes unrelated, conflicting and pending function responses', async (t) => {
  const { append, rows } = fixture(
    t,
    createGeminiScanner,
    'gemini',
    '.gemini',
    'tmp',
    'sample',
    'chats',
    'session-stats.jsonl'
  )
  append({ sessionId: 'office', startTime: stamp(5000) })
  const name = 'run_shell_command'
  const response = (id) => ({
    functionResponse: {
      id,
      name,
      response: {
        output: 'Command: pytest\nOutput: ' + secret + '\n' + python + '\nExit Code: 1\nSignal: 0',
      },
    },
  })
  const call = (id, status = 'success', result = [response(id)]) => ({ id, name, status, result })
  append({
    type: 'gemini',
    timestamp: stamp(4000),
    toolCalls: [
      call('pending', 'executing'),
      call('bad', 'success', [response('bad'), response('conflict')]),
      { ...call('file'), name: 'read_file' },
      call('error', 'error'),
    ],
  })
  const result = await rows()
  assert.equal(result.length, 1)
  assert.equal(result[0].phase, 'error')
  assert.deepEqual(result[0].result, { passed: 5, failed: 1, skipped: 2, durationMs: 240, exitCode: 1 })
})

test('accept only bounded numeric summaries without inferring counts, success or exit status', () => {
  assert.deepEqual(claudeStats(tap.replaceAll('#', 'ℹ').replaceAll('\n', '\r\n')), totals)
  assert.deepEqual(claudeStats('5 passed in 1.50s'), { passed: 5, durationMs: 1500 })
  assert.deepEqual(
    geminiStats({ name: 'run_shell_command', result: 'Command: ' + tap + '\nOutput: ' + python }),
    { passed: 5, failed: 1, skipped: 2, durationMs: 240 }
  )
  assert.deepEqual(claudeStats('Tests:       2 failed, 7 passed, 9 total'), {
    passed: 7,
    failed: 2,
    tests: 9,
  })
  assert.deepEqual(
    codexStats(
      'shell',
      JSON.stringify({ output: secret, metadata: { exit_code: 0, duration_seconds: 1.1234 } })
    ),
    { exitCode: 0, durationMs: 1123 }
  )
  assert.deepEqual(
    codexStats('shell_command', 'Exit code: 0\nWall time: 0.05 seconds\nOutput:\n' + secret),
    { exitCode: 0, durationMs: 50 }
  )
  assert.deepEqual(
    codexStats(
      'exec',
      'Script completed\nWall time: 1.5 seconds\nOutput:\n' +
        JSON.stringify({ output: secret, exit_code: 0, wall_time_seconds: 1.25 })
    ),
    { exitCode: 0, durationMs: 1250 }
  )
  assert.equal(
    geminiStats({
      name: 'run_shell_command',
      result: [{ functionResponse: { name: 'read_file', response: { output: tap } } }],
    }),
    undefined
  )
  for (const value of [
    null,
    { text: tap },
    [{ type: 'image', text: tap }],
    [
      { type: 'text', text: tap },
      { type: 'text', text: tap },
    ],
    secret + ' 8 passed in 1s',
    'I passed 42 tests',
    '# pass 6',
    'Exit code 999',
    'Exit code -1',
    '2 passed, 4 passed in 1s',
    tap + tap,
    tap + python,
    '9000000 passed in 1s',
    tap.replace('tests 12', 'tests 8'),
    secret.repeat(16000) + tap,
    { passed: 4, failed: 2 },
  ])
    assert.equal(claudeStats(value), undefined)
  assert.equal(
    codexStats('exec', JSON.stringify({ output: secret, exit_code: '0', wall_time_seconds: 1e20 })),
    undefined
  )
  assert.equal(
    codexStats('exec', JSON.stringify({ output: tap, session_id: 122, wall_time_seconds: 0.1 })),
    undefined
  )
})
