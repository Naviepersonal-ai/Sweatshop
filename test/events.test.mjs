import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { EventHub, HOOK_NAMES, normalizeHook, sanitizeEvent } from '../server/events.mjs'

const now = 1_700_000_000_000
const hash = (value) => createHash('sha256').update(value).digest('hex')
function hook(provider, kind, fields = {}, at = now) {
  return normalizeHook(provider, { session_id: 's-01', hook_event_name: kind, ...fields }, at)
}

test('Codex reports a subagent as a child of its parent session without raw work', () => {
  const event = hook('codex', 'SubagentStart', {
    cwd: '/Users/private-tenant/repo/',
    agent_id: 'a-01',
    agent_type: 'explorer',
    transcript_path: '/private-tenant/conversation.jsonl',
    turn_id: 'private-turn',
    prompt: 'confidential',
    last_assistant_message: 'confidential',
    permission_mode: 'default',
  })
  assert.deepEqual(event, {
    session: 's-01',
    id: 'a-01',
    parent: 's-01',
    project: 'repo',
    role: 'explorer',
    projectKey: hash('/Users/private-tenant/repo'),
    kind: 'SubagentStart',
    state: 'starting',
    provider: 'codex',
    at: now,
    eventId: event.eventId,
    turnKey: hash('private-turn'),
  })
  assert.match(event.eventId, /^[0-9a-f]{64}$/)
  assert.deepEqual(sanitizeEvent(event), event)
  assert.equal(hook('codex', 'SubagentStop', { agent_id: 'a-01' }).state, 'completed')
  assert.equal(hook('codex', 'Interrupt').state, 'stopped')
  assert.equal(hook('codex', 'SessionEnd').state, 'stopped')
})

test('Claude propagates child identity to tool events and never stores a shell invocation', () => {
  const event = hook('claude', 'PreToolUse', {
    agent_type: 'test-runner',
    agent_id: 'worker1',
    cwd: 'C:\\Users\\private\\My Project\\',
    tool_name: 'Bash',
    tool_use_id: 'tool-u',
    tool_input: { command: 'npm run test -- -k secret' },
    tool_response: 'secret',
  })
  assert.equal(event.tool, 'Bash')
  assert.equal(event.state, 'testing')
  assert.equal(event.role, 'test-runner')
  assert.equal(event.id, 'worker1')
  assert.equal(event.project, 'My Project')
  assert.equal(event.projectKey, hash('C:\\Users\\private\\My Project'))
  assert.doesNotMatch(JSON.stringify(event), /secret|npm run|private|tool-u/)
  assert.equal(hook('claude', 'PermissionRequest', { tool_name: 'Edit' }).state, 'approval')
  assert.equal(hook('claude', 'PostToolUseFailure', { error: 'secret' }).state, 'working')
  assert.equal(hook('claude', 'StopFailure', { error_details: 'secret' }).state, 'failed')
  assert.equal(hook('claude', 'Stop').state, 'completed')
})

test('Gemini session hooks report the real root, delegated tool, and permission events', () => {
  const tool = hook('gemini', 'BeforeTool', {
    agent_id: 'no-official-id',
    agent_type: 'unknown',
    tool_name: 'codebase_investigator',
  })
  assert.equal(tool.id, tool.session)
  assert.equal(tool.tool, 'codebase_investigator')
  assert.ok(!tool.role && !tool.parent)
  assert.equal(hook('gemini', 'BeforeAgent').state, 'working')
  assert.equal(hook('gemini', 'AfterAgent').state, 'completed')
  assert.equal(hook('gemini', 'Notification', { notification_type: 'ToolPermission' }).state, 'approval')
  assert.equal(hook('gemini', 'Notification', { notification_type: 'other' }), null)
  assert.equal(hook('gemini', 'AfterTool', { tool_response: { error: 'secret' } }).kind, 'ToolFailed')
})

test('all public hook registrations produce a valid metadata event from documented fields', () => {
  for (const [provider, kinds] of Object.entries(HOOK_NAMES)) {
    for (const kind of kinds) {
      const fields = { notification_type: 'ToolPermission', tool_name: 'Read' }
      if (kind.startsWith('Subagent')) fields.agent_id = 'sub-01'
      const event = hook(provider, kind, fields)
      assert.equal(event?.kind, kind, provider + ' ' + kind)
      assert.equal(event?.provider, provider)
      assert.deepEqual(sanitizeEvent(event), event)
    }
  }
})

test('tool classifications use only known evidence, never arbitrary text about tests', () => {
  for (const [tool, command, expected] of [
    ['apply_patch', '', 'editing'],
    ['Edit', '', 'editing'],
    ['write_file', '', 'editing'],
    ['Bash', 'git status', 'running'],
    ['run_shell_command', 'pytest -vv', 'testing'],
    ['Bash', 'echo "npm test"', 'running'],
    ['Bash', 'npm run testing-not-a-test', 'running'],
    ['Bash', 'python3.12 -m unittest discover', 'testing'],
    ['wait_agent', '', 'waiting'],
    ['Read', '', 'working'],
    ['unrecognized', '', 'working'],
  ]) {
    const event = hook('codex', 'PreToolUse', { tool_name: tool, tool_input: { command } })
    assert.equal(event.state, expected, tool + ' ' + command)
  }
  const event = hook('claude', 'PreToolUse', { tool_name: 'mcp__secret__secret' })
  assert.equal(event.tool, 'MCP')
  assert.equal(hook('claude', 'PreToolUse', { tool_name: 'custom-company-tool' }).tool, 'Tool')
})

test('invalid messages, cross-provider kinds, ambiguous identity and forged fields cannot enter history', () => {
  const valid = hook('codex', 'SessionStart')
  for (const bogus of [null, undefined, 1, 'secret', [], {}, { provider: '__proto__' }]) {
    assert.equal(sanitizeEvent(bogus), null)
    assert.equal(normalizeHook('claude', bogus), null)
  }
  for (const patch of [
    { id: 'one:two' },
    { session: '/path' },
    { session: 'abc\n' },
    { id: 'x'.repeat(161) },
    { session: 'sk-12345678901234567890' },
    { id: 's-02', parent: 's-02' },
    { kind: 'BeforeTool' },
    { kind: 'anything' },
    { provider: 'demo' },
    { state: 'paid' },
    { at: -1 },
    { at: Infinity },
    { at: Date.now() + 600_000 },
    { at: '2025-07-01' },
  ])
    assert.equal(sanitizeEvent({ ...valid, ...patch }), null)
  assert.equal(hook('__proto__', 'Stop'), null)
  assert.equal(hook('gemini', 'SubagentStart', { agent_id: 'x' }), null)
  assert.equal(hook('codex', 'SubagentStart'), null)
  assert.equal(hook('claude', 'SubagentStop', { agent_id: 's-01' }), null)
  assert.equal(hook('codex', 'PreToolUse', { agent_id: 'invalid id' }), null)
  const stripped = sanitizeEvent({
    ...valid,
    role: 'sk-proj-secretsecretsecret',
    project: '/private/folder',
    projectKey: 'password',
    tool: 'run arbitrary command',
    text: 'confidential',
    output: 'private',
  })
  assert.equal(stripped.tool, 'Tool')
  assert.ok(!stripped.role && !stripped.project && !stripped.projectKey)
  assert.doesNotMatch(JSON.stringify(stripped), /secret|private|password|arbitrary|confidential/)
})

test('project keys distinguish same-name folders and preserve non-ASCII folder labels', () => {
  const a = hook('claude', 'SessionStart', { cwd: '/repo-a/สำนักงานใหญ่' })
  const b = hook('claude', 'SessionStart', { cwd: '/repo-b/สำนักงานใหญ่' })
  assert.equal(a.project, 'สำนักงานใหญ่')
  assert.equal(a.project, b.project)
  assert.notEqual(a.projectKey, b.projectKey)
})

test('native identifiers deduplicate retries without collapsing distinct invocations', () => {
  const fields = { turn_id: 'turn', tool_name: 'Edit', tool_use_id: 'tool1' }
  const first = hook('codex', 'PreToolUse', fields)
  const retry = hook('codex', 'PreToolUse', fields, now + 500)
  const second = hook('codex', 'PreToolUse', { ...fields, tool_use_id: 'tool2' })
  const end = hook('codex', 'PostToolUse', fields)
  assert.equal(first.eventId, retry.eventId)
  assert.notEqual(first.eventId, second.eventId)
  assert.notEqual(first.eventId, end.eventId)
  assert.equal(
    hook('claude', 'Stop', { prompt_id: 'p1' }).eventId,
    hook('claude', 'Stop', { prompt_id: 'p1' }, now + 50).eventId
  )
  const info = { timestamp: '2026-01-10T01:02:03.123Z', tool_name: 'read_file' }
  assert.equal(
    hook('gemini', 'BeforeTool', info).eventId,
    hook('gemini', 'BeforeTool', info, now + 50).eventId
  )
})

class Response extends EventEmitter {
  chunks = []
  writeHead(status, headers) {
    this.status = status
    this.headers = headers
  }
  write(chunk) {
    this.chunks.push(chunk)
    return !this.stalled
  }
  end() {
    this.writableEnded = true
    this.emit('close')
  }
  destroy() {
    this.destroyed = true
    this.emit('close')
  }
}

test('hub notifies SSE listeners on changes, deduplicates by employee and refreshes on reconnect', (t) => {
  const events = []
  const hub = new EventHub({
    ingest(event) {
      events.push(event)
      return event.state !== 'unknown'
    },
    expire(before) {
      assert.equal(before, now - 900_000)
      return 2
    },
  })
  t.after(() => hub.close())
  const client = new Response()
  hub.subscribe(client)
  assert.equal(client.status, 200)
  assert.match(client.headers['Content-Type'], /^text\/event-stream/)
  assert.match(client.chunks[0], /event: change\ndata: \{\}\n\n/)
  assert.equal(hub.subscriberCount, 1)
  const event = hook('codex', 'SessionStart')
  assert.equal(hub.ingest(event), true)
  assert.equal(hub.ingest({ ...event, at: now + 500 }), false)
  assert.equal(hub.ingest({ ...event, session: 'next', id: 'next' }), true)
  assert.equal(
    hub.ingest({ ...event, id: 'another', kind: 'ThreadDiscovered', state: 'unknown' }),
    false
  )
  assert.equal(hub.ingest({ ...event, id: 'invalid:id' }), false)
  assert.equal(events.length, 3)
  assert.equal(client.chunks.length, 3)
  assert.equal(hub.sweep(now), 2)
  assert.equal(client.chunks.length, 4)
  assert.doesNotMatch(client.chunks.join(''), /codex|another|next|SessionStart/)
  client.end()
  assert.equal(hub.subscriberCount, 0)
  const reconnect = new Response()
  hub.subscribe(reconnect)
  assert.match(reconnect.chunks[0], /event: change/)
  hub.close()
  assert.ok(reconnect.writableEnded)
  assert.equal(hub.ingest(event), false)
  assert.equal(hub.sweep(now), 0)
})

test('SSE backpressure, connection errors, and heartbeats do not block healthy clients', async (t) => {
  const hub = new EventHub({ ingest: () => true, expire: () => 0 }, { heartbeatMs: 5 })
  t.after(() => hub.close())
  const healthy = new Response()
  const blocked = new Response()
  const dropped = new Response()
  for (const client of [healthy, blocked, dropped]) hub.subscribe(client)
  blocked.stalled = true
  dropped.emit('error', new Error('client disconnected'))
  hub.notify()
  assert.ok(blocked.destroyed)
  assert.equal(hub.subscriberCount, 1)
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.match(healthy.chunks.join(''), /: keep-alive\n\n/)
  assert.equal(hub.sweep(), 0)
})

test('failed writes to storage do not poison later retries', (t) => {
  let attempt = 0
  const hub = new EventHub({
    ingest() {
      if (++attempt === 1) throw new Error('temporary')
      return true
    },
  })
  t.after(() => hub.close())
  const event = hook('claude', 'Stop')
  assert.throws(() => hub.ingest(event), /temporary/)
  assert.equal(hub.ingest(event), true)
  assert.equal(hub.ingest(event), false)
})
