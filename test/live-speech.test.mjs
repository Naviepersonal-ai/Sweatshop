import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startServer } from '../server/index.mjs'
import { SpeechFeed } from '../server/speech.mjs'

const hidden = 'must never appear'
const safe = 'Finished checking the layouts.'
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'crew-speech-'))
  const dataDir = join(home, 'app')
  const projectDir = join(home, 'studio')
  const stamp = (age) => new Date(Date.now() - age).toISOString()
  let app
  t.after(async () => {
    await app?.close()
    rmSync(home, { recursive: true, force: true })
  })
  function append(path, row) {
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, JSON.stringify(row) + '\n')
  }
  function claude(age, content, fields = {}) {
    const name = fields.agentId ?? 'design'
    const room = fields.sessionId ?? 'team'
    append(join(home, '.claude', 'projects', 'studio', room, 'subagents', 'agent-' + name + '.jsonl'), {
      type: 'assistant',
      timestamp: stamp(age),
      agentId: name,
      sessionId: room,
      cwd: projectDir,
      message: { role: 'assistant', content },
      ...fields,
    })
  }
  async function api(route, body, auth = true) {
    const res = await fetch(app.origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: 'Bearer ' + app.url.split('#')[1] } : {}),
      },
    })
    assert.equal(res.status, auth ? 200 : 401)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const result = await res.json()
    assert.ok(!JSON.stringify(result).includes(hidden))
    return result
  }
  return {
    home,
    dataDir,
    projectDir,
    stamp,
    append,
    claude,
    api,
    async start(options = {}) {
      await app?.close()
      app = await startServer({ home, dataDir, env: {}, ...options })
    },
    async scan() {
      assert.deepEqual((await api('discover', {})).errors, [])
      return (await api('speech')).messages
    },
  }
}
const send = (id, input) => ({ type: 'tool_use', name: 'SendMessage', id, input })

test('Claude teammate messages stay scoped to the original speaker and room across polls and renames', async (t) => {
  const { claude, scan, start, api, projectDir, dataDir } = fixture(t)
  claude(8000, [
    { type: 'text', text: safe },
    { type: 'thinking', thinking: hidden },
  ])
  claude(7000, [send('first', { type: 'message', recipient: 'qa', content: 'Can you verify this?' })])
  claude(6500, [{ type: 'text', text: 'I can do that.' }], { agentId: 'qa' })
  claude(6000, [send('broadcast', { type: 'broadcast', content: 'Everyone take a look.' })])
  claude(5000, [send('second', { to: 'team-lead', message: 'Ready to ship.' })])
  claude(4000, [send('three', { to: 'qa', message: hidden })], {
    sessionId: 'other',
    cwd: projectDir + '-private',
  })
  claude(3000, [{ type: 'text', text: hidden }], { agentId: 'qa', type: 'user' })
  claude(2000, [{ type: 'tool_result', content: hidden, tool_use_id: 'first' }], { type: 'user' })
  claude(1900, [{ type: 'text', text: hidden, hidden: true }])
  claude(1850, [{ type: 'text', text: hidden }], { isMeta: true })
  claude(1800, [send('four', { type: 'shutdown_request', recipient: 'qa', content: hidden })])
  claude(1700, [send('five', { recipient: 'qa', content: 'API_KEY: ' + hidden })])
  claude(1600, [{ type: 'text', text: 'sk-example123456789 ' + hidden }])
  claude(1500, [{ type: 'text', text: hidden }], { isApiErrorMessage: true })
  await start({ projectDir })
  await api('speech', undefined, false)
  assert.deepEqual(await api('speech'), { messages: [] })
  const rows = await scan()
  assert.deepEqual(
    rows.map(({ key, text, kind, to }) => [key, text, kind, to]),
    [
      ['claude:team:design', safe, 'update', null],
      ['claude:team:design', 'Can you verify this?', 'message', 'Agent 02'],
      ['claude:team:qa', 'I can do that.', 'update', null],
      ['claude:team:design', 'Everyone take a look.', 'message', 'Team'],
      ['claude:team:design', 'Ready to ship.', 'message', 'team-lead'],
    ]
  )
  assert.deepEqual(await scan(), rows)
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
  assert.ok(rows.every((r) => typeof r.id === 'string' && Number.isSafeInteger(r.at)))
  await api('customize', { key: 'claude:team:qa', patch: { name: 'Zoe' } })
  assert.equal((await api('speech')).messages[1].to, 'Zoe')
  claude(1000, [send('followup', { recipient: 'design', content: 'Nice work.' })], { agentId: 'qa' })
  assert.equal((await scan()).at(-1).text, 'Nice work.')
  for (const data of [
    await api('snapshot'),
    await api('analytics'),
    await api('monitor', { key: 'claude:team:design' }),
  ])
    for (const row of rows) assert.ok(!JSON.stringify(data).includes(row.text))
  for (const file of readdirSync(dataDir).filter((f) => f.startsWith('office.sqlite'))) {
    const bytes = readFileSync(join(dataDir, file))
    for (const text of [hidden, ...rows.map((r) => r.text)]) assert.ok(!bytes.includes(text))
  }
  await start({ projectDir })
  assert.deepEqual(await api('speech'), { messages: [] })
  assert.equal((await scan()).length, 6)
})

test('Codex only publishes visible commentary and explicit coordination calls, with no fork replays', async (t) => {
  const { home, start, stamp, append, scan } = fixture(t)
  const put = (age, type, payload) =>
    append(join(home, '.codex', 'sessions', 'rollout-one.jsonl'), {
      timestamp: stamp(age),
      type,
      payload,
    })
  put(9500, 'session_meta', {
    id: 'worker',
    session_id: 'team',
    source: { subagent: { thread_spawn: { parent_thread_id: 'team' } } },
  })
  put(9400, 'session_meta', { id: 'team' })
  put(9300, 'event_msg', { type: 'task_started', turn_id: 'old', root_turn_id: 'old' })
  put(9200, 'event_msg', { type: 'agent_message', phase: 'commentary', message: hidden })
  put(8000, 'event_msg', { type: 'task_started', turn_id: 'new', root_turn_id: 'old' })
  put(7000, 'event_msg', { type: 'agent_message', phase: 'commentary', message: safe })
  put(6000, 'event_msg', { type: 'agent_message', phase: 'final_answer', message: hidden })
  put(5000, 'event_msg', {
    type: 'agent_message',
    phase: 'commentary',
    moderation: { display: { mode: 'hide' } },
    message: hidden,
  })
  put(4000, 'response_item', {
    type: 'function_call',
    call_id: 'm1',
    name: 'send_message',
    arguments: JSON.stringify({ target: '/root/qa', message: 'Could you review?' }),
  })
  put(3000, 'response_item', { type: 'function_call_output', call_id: 'm1', output: hidden })
  put(2000, 'event_msg', { type: 'agent_reasoning', text: hidden })
  put(1000, 'response_item', {
    type: 'function_call',
    call_id: 'm2',
    name: 'send_input',
    arguments: { id: 'team', message: 'All clear.' },
  })
  put(900, 'response_item', {
    type: 'function_call',
    call_id: 'm3',
    name: 'spawn_agent',
    arguments: { id: 'another', message: hidden },
  })
  await start()
  assert.deepEqual(
    (await scan()).map(({ key, text, kind, to }) => [key, text, kind, to]),
    [
      ['codex:team:worker', safe, 'update', null],
      ['codex:team:worker', 'Could you review?', 'message', '/root/qa'],
      ['codex:team:worker', 'All clear.', 'message', 'team'],
    ]
  )
})

test('Gemini excludes thoughts, user parts and tool results, including repeated records', async (t) => {
  const { home, start, stamp, append, scan } = fixture(t)
  const put = (row) => append(join(home, '.gemini', 'tmp', 'studio', 'chats', 'session-room.jsonl'), row)
  put({ sessionId: 'room', startTime: stamp(5000) })
  put({ type: 'user', id: 'question', timestamp: stamp(4000), content: hidden })
  const row = {
    type: 'gemini',
    id: 'reply',
    timestamp: stamp(3000),
    thoughts: [{ description: hidden }],
    content: [
      { text: hidden, thought: true },
      { text: hidden, type: 'reasoning' },
      { functionResponse: { text: hidden } },
      { text: safe },
    ],
  }
  put(row)
  put(row)
  put({
    type: 'gemini',
    id: 'm',
    timestamp: stamp(2000),
    content: 'Sending my notes.',
    toolCalls: [
      { id: 'call0', name: 'read_file', timestamp: stamp(1700), status: 'success', result: hidden },
      {
        id: 'call1',
        timestamp: stamp(1400),
        name: 'send_message',
        status: 'success',
        args: { recipient: 'reviewer', message: 'Review time.' },
        result: hidden,
      },
    ],
  })
  await start()
  const rows = await scan()
  assert.deepEqual(
    rows.map(({ key, text, kind, to }) => [key, text, kind, to]),
    [
      ['gemini:room:room', safe, 'update', null],
      ['gemini:room:room', 'Sending my notes.', 'update', null],
      ['gemini:room:room', 'Review time.', 'message', 'reviewer'],
    ]
  )
  assert.deepEqual(await scan(), rows)
})

test('speech expires, clips by Unicode character, deduplicates repeated scans and caps memory', (t) => {
  const feed = new SpeechFeed()
  t.after(() => feed.close())
  const now = Date.now()
  for (let i = 0; i < 140; i++) {
    const event = { provider: 'claude', session: 'room', id: 'draft', at: now - i }
    feed.claude(event, { type: 'assistant', message: { content: '😀'.repeat(300) } })
    feed.publish(event, event, now)
    feed.publish(event, event, now)
    feed.endScan()
  }
  const rows = feed.read(undefined, now)
  assert.equal(rows.length, 128)
  assert.equal(rows[0].at, now - 127)
  assert.equal(rows.at(-1).text, '😀'.repeat(239) + '…')
  rows[0].text = 'overwrite'
  assert.notEqual(feed.read(undefined, now)[0].text, 'overwrite')
  assert.equal(feed.read(undefined, now + 599999).length, 1)
  assert.deepEqual(feed.read(undefined, now + 600000), [])
})
