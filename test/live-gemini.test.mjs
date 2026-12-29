import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createGeminiScanner } from '../server/live-gemini.mjs'

const project = '/hidden/Folder'
const projectHash = createHash('sha256').update(project).digest('hex')
const stamp = (delta) => new Date(Date.now() - delta).toISOString()
const header = (sessionId, age = 5000) => ({ sessionId, projectHash, startTime: stamp(age) })
const lines = (...records) => records.map((o) => JSON.stringify(o) + '\n').join('')
const tool = (id, status = 'success') => ({
  id,
  name: 'write_file',
  status,
  timestamp: stamp(1000),
  args: { content: 'hidden' },
})
const message = (...toolCalls) => ({
  id: 'm',
  type: 'gemini',
  timestamp: stamp(1100),
  toolCalls,
  content: 'hidden',
})
async function setup(t, sandbox = false) {
  const home = await mkdtemp(join(tmpdir(), 'gemini-fixture-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const base = join(home, 'profile')
  const root = join(base, sandbox ? '.cache' : '', '.gemini', 'tmp', 'project')
  const chats = join(root, 'chats')
  await mkdir(chats, { recursive: true })
  await writeFile(join(root, '.project_root'), project)
  const scan = createGeminiScanner({ home, env: { GEMINI_CLI_HOME: base } })
  return { scan, chats }
}

test('Gemini CLI JSONL observes simultaneous children, repeated records, termination and private data', async (t) => {
  const { scan, chats } = await setup(t)
  assert.deepEqual(await scan(), [])
  await writeFile(
    join(chats, 'session-main.jsonl'),
    lines(header('lead'), { type: 'user', timestamp: stamp(3800), content: 'hidden' })
  )
  await mkdir(join(chats, 'lead'))
  for (const id of ['a', 'b']) {
    const record = message(tool('parallel#1', 'executing'))
    await writeFile(
      join(chats, 'lead', id + '.jsonl'),
      lines(
        { ...header(id), kind: 'subagent' },
        {
          $set: {
            subagentMetadata: { parentSessionId: 'lead', agentName: 'Reviewer', objective: 'hidden' },
          },
        },
        record,
        record
      )
    )
  }
  const active = await scan()
  assert.ok(
    active.every((e) => e.provider === 'gemini' && e.session === 'lead' && e.project === 'Folder')
  )
  assert.equal(active.filter((e) => e.kind === 'BeforeAgent').length, 1)
  const starts = active.filter((e) => e.kind === 'BeforeTool')
  assert.deepEqual(starts.map((e) => e.id).sort(), ['a', 'b'])
  assert.ok(starts.every((e) => e.parent === 'lead' && e.role === 'Reviewer' && e.state === 'editing'))
  assert.ok(!JSON.stringify(active).includes('hidden'))
  assert.deepEqual(await scan(), active)
  await appendFile(
    join(chats, 'lead', 'a.jsonl'),
    lines(message(tool('parallel#1')), { $set: { subagentMetadata: { terminateReason: 'GOAL' } } })
  )
  const next = (await scan()).filter((e) => e.id === 'a')
  assert.equal(next.filter((e) => e.kind === 'BeforeTool').length, 1)
  assert.equal(
    next.find((e) => e.kind === 'BeforeTool').eventId,
    starts.find((e) => e.id === 'a').eventId
  )
  assert.equal(next.at(-1).state, 'completed')
  assert.deepEqual(await scan(Date.now() + 601000), [])
})

test('Gemini legacy snapshots count successful invocations once and avoid assuming turn completion', async (t) => {
  const { scan, chats } = await setup(t, true)
  const calls = message(
    tool('first'),
    tool('second'),
    tool('denied', 'cancelled'),
    tool('failed', 'error')
  )
  const reply = { ...message(), id: 'end', timestamp: stamp(10) }
  await writeFile(
    join(chats, 'session-legacy.json'),
    JSON.stringify({ ...header('old'), messages: [calls, reply] })
  )
  const events = await scan()
  assert.equal(events.filter((e) => e.kind === 'BeforeTool').length, 2)
  assert.equal(events.filter((e) => e.kind === 'ToolFailed').length, 1)
  assert.equal(events.at(-1).kind, 'ModelReply')
  assert.equal(events.at(-1).state, 'unknown')
})

test('Gemini bounds large histories, ignores stale activity, malformed entries and symlinks', async (t) => {
  const { scan, chats } = await setup(t)
  await writeFile(
    join(chats, 'session-stale.jsonl'),
    lines(header('stale', 900000), { type: 'user', timestamp: stamp(700000) })
  )
  await writeFile(join(chats, 'outside.jsonl'), lines(header('linked')))
  await symlink(join(chats, 'outside.jsonl'), join(chats, 'session-link.jsonl'))
  await writeFile(
    join(chats, 'session-live.jsonl'),
    lines(
      header('live', 800000),
      { type: 'info', content: 'a'.repeat(1200000) },
      message(tool('success'))
    ) + '{"partial":'
  )
  const events = await scan()
  assert.deepEqual(
    events.map((e) => e.kind),
    ['BeforeTool', 'AfterTool']
  )
  assert.ok(events.every((e) => e.session === 'live'))
})

test('Gemini skips already finished subagents and conflicting parent IDs on initial discovery', async (t) => {
  const { scan, chats } = await setup(t)
  await mkdir(join(chats, 'lead'))
  await writeFile(
    join(chats, 'lead', 'done.jsonl'),
    lines({ ...header('done'), kind: 'subagent' }, message(tool('seen-before')), {
      $set: { subagentMetadata: { terminateReason: 'GOAL' } },
    })
  )
  await writeFile(
    join(chats, 'lead', 'wrong.jsonl'),
    lines({
      ...header('wrong'),
      kind: 'subagent',
      subagentMetadata: { parentSessionId: 'different-lead' },
    })
  )
  assert.deepEqual(await scan(), [])
})
