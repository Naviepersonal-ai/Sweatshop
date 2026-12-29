import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, appendFileSync, writeFileSync, symlinkSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeHook, sanitizeEvent } from '../server/events.mjs'
import { createCodexScanner } from '../server/live-codex.mjs'

const now = Date.now()
const at = (ms) => new Date(now + ms).toISOString()
const entry = (ms, type, payload) => JSON.stringify({ timestamp: at(ms), type, payload }) + '\n'
const meta = (id, fields = {}) =>
  entry(-5000, 'session_meta', { id, source: 'vscode', cwd: '/private/hidden/Workshop', ...fields })
const signal = (ms, type, turn_id, extra = {}) => entry(ms, 'event_msg', { type, turn_id, ...extra })
const tool = (ms, call_id, name = 'apply_patch') =>
  entry(ms, 'response_item', { type: 'custom_tool_call', name, call_id, input: 'hidden source code' })
const done = (ms, call_id) =>
  entry(ms, 'response_item', {
    type: 'custom_tool_call_output',
    call_id,
    output: 'hidden command output',
  })

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'codex-local-fixture-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'custom')
  const sessions = join(root, 'sessions')
  mkdirSync(sessions, { recursive: true })
  const file = (id, data) => {
    const path = join(sessions, 'rollout-' + id + '.jsonl')
    writeFileSync(path, data)
    return path
  }
  return { home, root, sessions, file, scan: createCodexScanner({ home, env: { CODEX_HOME: root } }) }
}

test('Codex local discovery keeps true timestamps, redacts data and resumes at partial lines', async (t) => {
  const { file, scan } = fixture(t)
  const p = file(
    'a',
    meta('a') +
      signal(-4000, 'task_started', 'turn') +
      tool(-3000, 'call-1') +
      'malformed\n' +
      done(-2000, 'call-1').slice(0, 20)
  )
  const initial = await scan(now)
  assert.deepEqual(
    initial.map((e) => [e.kind, e.at, e.state]),
    [
      ['UserPromptSubmit', now - 4000, 'working'],
      ['PreToolUse', now - 3000, 'editing'],
    ]
  )
  assert.equal(initial[1].project, 'Workshop')
  assert.equal(
    initial[1].eventId,
    normalizeHook(
      'codex',
      {
        hook_event_name: 'PreToolUse',
        session_id: 'a',
        tool_use_id: 'call-1',
        tool_name: 'apply_patch',
      },
      now
    ).eventId
  )
  assert.deepEqual(await scan(now + 100), initial)
  appendFileSync(
    p,
    done(-2000, 'call-1').slice(20) +
      signal(-1000, 'agent_message', 'turn', { message: 'hidden message' }) +
      signal(0, 'task_complete', 'turn', { last_agent_message: 'hidden final answer' })
  )
  const events = await scan(now + 200)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SessionActivity', 'Stop']
  )
  assert.equal(events.at(-1).state, 'completed')
  assert.doesNotMatch(JSON.stringify(events), /hidden|private/)
  assert.deepEqual(await scan(now + 601000), [])
})

test('Codex forks discard copied calls with brand-new timestamps and keep nested parent affinity', async (t) => {
  const { file, scan } = fixture(t)
  file('root', meta('root') + signal(-4000, 'task_started', 'a') + tool(-2500, 'rootCall'))
  const child = meta('child', {
    session_id: 'root',
    agent_path: '/root/build/qa',
    source: { subagent: { thread_spawn: { parent_thread_id: 'build' } } },
  })
  const replay =
    meta('root') +
    signal(-5000, 'task_started', 'a', { root_turn_id: 'a' }) +
    tool(-4999, 'rootCall') +
    signal(-4998, 'turn_aborted', 'a')
  const p = file(
    'child',
    child +
      replay +
      signal(-4900, 'task_started', 'b', { root_turn_id: 'a' }) +
      tool(-1200, 'childCall') +
      done(-900, 'childCall')
  )
  const events = await scan(now)
  assert.equal(events.filter((e) => e.kind === 'PreToolUse').length, 2)
  const qa = events.filter((e) => e.id === 'child')
  assert.deepEqual(
    qa.map((e) => e.kind),
    ['UserPromptSubmit', 'PreToolUse', 'PostToolUse']
  )
  for (const e of qa) {
    assert.equal(e.session, 'root')
    assert.equal(e.parent, 'build')
    assert.equal(e.role, 'qa')
    assert.deepEqual(sanitizeEvent(e), e)
  }
  appendFileSync(p, signal(0, 'turn_aborted', 'b'))
  assert.equal((await scan(now)).at(-1).state, 'stopped')
})

test('Codex discovery rejects completion-only, internal, old, symlinked and malformed files', async (t) => {
  const { home, file, scan } = fixture(t)
  assert.deepEqual(await createCodexScanner({ home, env: {} })(now), [])
  file(
    'completed',
    meta('done') + signal(-5, 'task_started', 'a') + tool(-4, 'b') + signal(-1, 'task_complete', 'a')
  )
  file('internal', meta('internal', { source: { subagent: { other: 'compaction' } } }) + tool(-3, 'foo'))
  file('old', meta('old') + tool(-1_000_000, 'old'))
  file('bad', 'not a header\n' + tool(-1, 'invalid'))
  const outside = join(home, 'rollout-outside.jsonl')
  writeFileSync(outside, meta('outside') + tool(-1, 'invalid'))
  const path = file('link', '')
  rmSync(path)
  symlinkSync(outside, path, 'file')
  assert.deepEqual(await scan(now), [])
})

test('A read-only Codex index locates an older resumed session without attributing unrelated content', async (t) => {
  const { root, sessions, scan } = fixture(t)
  const old = join(sessions, '2000', '01', '01')
  mkdirSync(old, { recursive: true })
  const path = join(old, 'rollout-long.jsonl')
  writeFileSync(
    path,
    meta('long') +
      entry(-6000, 'response_item', { type: 'message', content: 'x'.repeat(550000) }) +
      entry(-5, 'response_item', {
        type: 'function_call',
        name: 'exec_command',
        call_id: 'shell',
        arguments: 'sensitive payload',
      })
  )
  const db = new DatabaseSync(join(root, 'state_5.sqlite'))
  db.exec('CREATE TABLE threads (archived INTEGER, updated_at INTEGER, rollout_path TEXT, source TEXT)')
  db.prepare("INSERT INTO threads VALUES (0,?,?,'cli')").run(Math.floor(now / 1000), path)
  db.close()
  const events = await scan(now)
  assert.equal(events.length, 1)
  assert.equal(events[0].id, 'long')
  assert.equal(events[0].state, 'running')
  assert.doesNotMatch(JSON.stringify(events), /sensitive/)
})

test('A new Codex worker can start and stop between polls, with an observed test run', async (t) => {
  const { file, scan } = fixture(t)
  assert.deepEqual(await scan(now - 4500), [])
  file(
    'brief',
    meta('brief') +
      signal(-4000, 'task_started', 'short') +
      entry(-3000, 'response_item', {
        type: 'function_call',
        name: 'exec_command',
        call_id: 'check',
        arguments: JSON.stringify({ cmd: 'node --test private-filename.js' }),
      }) +
      signal(-500, 'task_complete', 'short')
  )
  const events = await scan(now)
  assert.deepEqual(
    events.map((e) => e.state),
    ['working', 'testing', 'completed']
  )
  assert.doesNotMatch(JSON.stringify(events), /private-filename/)
})

test('A fork with only a partial parent replay does not get leaderboard credit', async (t) => {
  const { file, scan } = fixture(t)
  const path = file(
    'derived',
    meta('derived', { forked_from_id: 'original' }) +
      meta('original') +
      signal(-4200, 'task_started', 'old', { started_at: Math.floor(now / 1000) - 3600 }) +
      tool(-2400, 'copied')
  )
  assert.deepEqual(await scan(now - 2000), [])
  appendFileSync(path, signal(-1500, 'task_started', 'fresh') + tool(-700, 'new'))
  assert.deepEqual(
    (await scan(now)).map((e) => e.kind),
    ['UserPromptSubmit', 'PreToolUse']
  )
})

test('tool starts remain countable across large tool outputs and late session closures', async (t) => {
  const { home, root, file, scan } = fixture(t)
  const log = file(
    'busy',
    meta('busy') +
      signal(-4600, 'task_started', 'turn') +
      tool(-4500, 'call-one') +
      entry(-4000, 'response_item', {
        type: 'custom_tool_call_output',
        call_id: 'call-one',
        output: 'x'.repeat(1500000),
      }) +
      tool(-3000, 'call-two')
  )
  const first = await scan(now)
  assert.equal(first.filter((e) => e.kind === 'PreToolUse').length, 2)
  appendFileSync(log, signal(-100, 'task_complete', 'turn'))
  const afterRestart = createCodexScanner({
    home,
    env: { CODEX_HOME: root },
    known: (k) => k === 'codex:busy:busy',
  })
  assert.equal((await afterRestart(now)).at(-1).state, 'completed')
})
