import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createClaudeScanner } from '../server/live-claude.mjs'
import { normalizeHook } from '../server/events.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'sweatsop-claude-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.claude')
  const project = join(root, 'projects', '-private-example')
  const children = join(project, 'session', 'subagents')
  const workflow = join(children, 'workflows', 'wf-one')
  mkdirSync(workflow, { recursive: true })
  return { home, root, project, children, workflow, scan: createClaudeScanner({ home }) }
}
const line = (obj) => JSON.stringify(obj) + '\n'
const call = (agentId, at, id = 'tool-1') => ({
  sessionId: 'session',
  cwd: '/private/example',
  agentId,
  type: 'assistant',
  timestamp: new Date(at).toISOString(),
  message: {
    content: [
      { type: 'thinking', thinking: 'secret' },
      { type: 'tool_use', name: 'Bash', id, input: { command: 'npm test -- secret' } },
    ],
    stop_reason: 'tool_use',
  },
})

test('Claude workflow journal separates five concurrent workers from finished siblings', async (t) => {
  const { home, scan, workflow } = fixture(t)
  const now = Date.now()
  const journal = join(workflow, 'journal.jsonl')
  for (let n = 0; n <= 5; n++) {
    const agentId = 'child-' + n
    appendFileSync(journal, line({ type: 'started', agentId, label: 'secret' }))
    writeFileSync(
      join(workflow, 'agent-' + agentId + '.meta.json'),
      JSON.stringify({ agentType: 'workflow-worker', description: 'secret' })
    )
    writeFileSync(join(workflow, 'agent-' + agentId + '.jsonl'), line(call(agentId, now - 500)))
  }
  appendFileSync(journal, line({ type: 'result', agentId: 'child-0', result: 'secret' }))
  const events = await scan(now)
  assert.equal(events.length, 5)
  assert.equal(new Set(events.map((e) => e.id)).size, 5)
  assert.ok(
    events.every(
      (e) =>
        e.parent === 'session' &&
        e.role === 'workflow-worker' &&
        e.state === 'testing' &&
        e.project === 'example'
    )
  )
  assert.doesNotMatch(JSON.stringify(events), /secret|private|npm|tool-1/)
  const hook = normalizeHook(
    'claude',
    { session_id: 'session', agent_id: 'child-2', tool_use_id: 'tool-1', hook_event_name: 'PreToolUse' },
    now
  )
  assert.equal(events.find((e) => e.id === 'child-2').eventId, hook.eventId)
  assert.deepEqual(await scan(now), [])
  appendFileSync(journal, line({ type: 'result', agentId: 'child-2', result: 'secret' }))
  const done = await scan(Date.now())
  assert.deepEqual(
    done.map((e) => [e.id, e.kind]),
    [['child-2', 'SubagentStop']]
  )
  const afterRestart = await createClaudeScanner({ home })()
  const pending = await createClaudeScanner({ home, known: (k) => k === 'claude:session:child-2' })()
  assert.equal(pending.filter((e) => e.id === 'child-2').at(-1).state, 'completed')
  assert.equal(afterRestart.length, 4)
  assert.ok(afterRestart.every((e) => events.some((prior) => prior.eventId === e.eventId)))
})

test('Claude append-only transcript reads split lines and tools with matching call IDs', async (t) => {
  const { children, scan } = fixture(t)
  const path = join(children, 'agent-worker.jsonl')
  const now = Date.now()
  const row = line(call('worker', now - 1000))
  writeFileSync(
    path,
    line({ type: 'api-request-blob', message: 'secret'.repeat(180000) }) + row.slice(0, -20)
  )
  assert.deepEqual(await scan(now), [])
  appendFileSync(path, row.slice(-20))
  assert.equal((await scan(now))[0].state, 'testing')
  appendFileSync(
    path,
    line({
      sessionId: 'session',
      agentId: 'worker',
      type: 'user',
      timestamp: new Date(now - 500).toISOString(),
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'tool-1', is_error: true, content: 'secret' }],
      },
    })
  )
  const result = await scan(now)
  assert.equal(result.length, 1)
  assert.equal(result[0].tool, 'Bash')
  assert.equal(result[0].kind, 'PostToolUseFailure')
  assert.doesNotMatch(JSON.stringify(result), /secret/)
  appendFileSync(
    path,
    line({
      sessionId: 'session',
      agentId: 'worker',
      type: 'assistant',
      timestamp: new Date(now).toISOString(),
      message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'secret' }] },
    })
  )
  assert.equal((await scan(now))[0].kind, 'SubagentStop')
})

test('Claude finds a fresh root but skips stale timestamps, mismatched identities, links and wire copies', async (t) => {
  const { home, project, children } = fixture(t)
  const now = Date.now()
  const path = join(project, 'session.jsonl')
  const actual = call(undefined, now - 5)
  writeFileSync(
    path,
    'bad line\n' +
      line(call(undefined, now - 700000)) +
      line({ ...actual, type: 'api-request-blob' }) +
      line(call('worker', now - 20)) +
      line(actual)
  )
  const elsewhere = join(home, 'elsewhere')
  writeFileSync(elsewhere, line(call('worker', now - 20)))
  symlinkSync(elsewhere, join(children, 'agent-worker.jsonl'))
  writeFileSync(join(children, 'agent-done.jsonl'), line(call('done', now - 1000)))
  writeFileSync(join(children, 'agent-done.meta.json'), '{"finished":true}')
  const scan = createClaudeScanner({
    home: '/invalid',
    env: { CLAUDE_CONFIG_DIR: join(home, '.claude') },
  })
  const events = await scan(now)
  assert.equal(events.length, 1)
  assert.equal(events[0].id, 'session')
  assert.equal(events[0].at, now - 5)
})

test('Claude registry requires a live PID and fresh busy status before any transcript exists', async (t) => {
  const { root, scan } = fixture(t)
  const now = Date.now()
  const dir = join(root, 'sessions')
  mkdirSync(dir)
  const file = join(dir, process.pid + '.json')
  const entry = {
    pid: process.pid,
    sessionId: 'session',
    cwd: '/private/example',
    name: 'secret',
    status: 'busy',
    statusUpdatedAt: now - 1000,
  }
  for (const changes of [{ statusUpdatedAt: now - 700000 }, { status: 'idle' }, { pid: -1 }]) {
    writeFileSync(file, JSON.stringify({ ...entry, ...changes }))
    assert.deepEqual(await scan(now), [])
  }
  writeFileSync(file, JSON.stringify(entry))
  const records = await scan(now)
  assert.equal(records.length, 1)
  assert.equal(records[0].kind, 'SessionActivity')
  assert.equal(records[0].at, now - 1000)
  assert.equal(records[0].state, 'working')
  assert.doesNotMatch(JSON.stringify(records), /private|secret/)
})
