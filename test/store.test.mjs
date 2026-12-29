import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { Store } from '../server/store.mjs'
import { normalizeHook } from '../server/events.mjs'

const base = { provider: 'codex', session: 'session', id: 'worker' }
const key = 'codex:session:worker'
const event = (at, kind = 'SubagentStart', state = 'starting', extra = {}) => ({
  ...base,
  at,
  kind,
  state,
  ...extra,
})
function office(t, file) {
  const store = new Store(file)
  t.after(() => store.close())
  return store
}
function database(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-hq-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'office.sqlite')
}

test('an empty store rejects unknown sources and keeps only safe, projected metadata', (t) => {
  const file = database(t)
  const store = office(t, file)
  assert.equal(store.ingest(null), false)
  assert.equal(store.ingest(event(1, 'SubagentStart', 'starting', { provider: 'demo' })), false)
  assert.equal(store.ingest(event(1, 'SubagentStart', 'starting', { id: 'agent:id' })), false)
  assert.deepEqual(store.snapshot(), { rooms: [], agents: [] })
  assert.equal(store.get(key), undefined)
  const privateText = 'should-never-reach-storage'
  const hook = normalizeHook(
    'codex',
    {
      session_id: base.session,
      agent_id: base.id,
      hook_event_name: 'PreToolUse',
      tool_name: 'exec_command',
      tool_input: { command: 'npm test ' + privateText },
      cwd: '/Users/' + privateText + '/Project',
      agent_type: 'reviewer',
    },
    5
  )
  assert.equal(
    store.ingest({ ...hook, raw: privateText, prompt: privateText, output: privateText }),
    true
  )
  assert.equal(store.get(key).tool, 'exec_command')
  assert.equal(store.get(key).project, 'Project')
  assert.equal(store.get(key).state, 'testing')
  assert.equal(JSON.stringify(store.snapshot()).includes(privateText), false)
  store.close()
  assert.equal(readFileSync(file).includes(privateText), false)
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0)
})

test('provider and root scope the employee, desk and dedup key, even in a shared project', (t) => {
  const store = office(t)
  const child = event(50, 'SubagentStart', 'starting', {
    parent: 'parent',
    role: 'reviewer',
    project: 'Worktree',
    eventId: 'a'.repeat(64),
  })
  for (const provider of ['claude', 'codex']) {
    for (const session of ['session', 'second']) {
      assert.ok(store.ingest({ ...child, provider, session }))
      assert.ok(
        store.ingest(
          event(10, 'SessionStart', 'starting', {
            provider,
            id: session,
            session,
            project: 'Root',
            projectKey: 'b'.repeat(64),
          })
        )
      )
    }
  }
  assert.ok(store.ingest(event(60, 'PostToolUse', 'working', { project: 'Other' })))
  const { agents, rooms } = store.snapshot()
  assert.equal(agents.length, 8)
  assert.equal(rooms.length, 4)
  for (const room of rooms) {
    assert.equal(room.project, 'Root')
    assert.deepEqual(
      agents.filter((a) => a.room === room.id).map((a) => a.seat),
      [0, 1]
    )
  }
  assert.deepEqual(
    agents.filter((a) => a.id === 'worker').map((a) => a.name),
    Array(4).fill('Reviewer 01')
  )
  assert.equal(store.get(key).parent, 'parent')
  assert.equal(store.get(key).role, 'reviewer')
})

test('atomic swaps and employee preferences persist across restarts', (t) => {
  const file = database(t)
  const store = office(t, file)
  const other = 'codex:session:other'
  store.ingest(event(10))
  store.ingest({ ...event(10), id: 'other' })
  assert.ok(store.customize(key, { name: 'นาวี', color: '#123456', seat: 1, look: 7, department: 'QA' }))
  assert.equal(store.get(key).seat, 1)
  assert.equal(store.get(other).seat, 0)
  assert.ok(store.customize(other, { seat: 18 }))
  store.ingest({ ...event(30), id: 'third' })
  assert.equal(store.get('codex:session:third').seat, 0)
  const snapshot = store.snapshot()
  for (const patch of [
    null,
    {},
    { prompt: 'x' },
    { seat: -1 },
    { seat: 20 },
    { name: ' ' },
    { look: 8 },
    { color: '#fff' },
    { department: 'QA\n' },
    { name: 'New', seat: 1.5 },
  ]) {
    assert.equal(store.customize(key, patch), false)
  }
  assert.deepEqual(store.snapshot(), snapshot)
  store.close()
  const restored = office(t, file)
  assert.equal(restored.ingest(event(10)), false)
  assert.deepEqual(restored.snapshot(), snapshot)
  const db = new DatabaseSync(file)
  db.exec("CREATE TRIGGER reject BEFORE UPDATE OF name ON agents BEGIN SELECT RAISE(ABORT,'test'); END")
  db.close()
  assert.throws(() => restored.customize(key, { seat: 18 }))
  assert.deepEqual(restored.snapshot(), snapshot)
})

test('committed metadata survives a process exit without Store.close', (t) => {
  const file = database(t)
  const source = `
    import { Store } from ${JSON.stringify(new URL('../server/store.mjs', import.meta.url).href)}
    const store = new Store(process.argv[1])
    store.ingest(${JSON.stringify(event(1))})
    process.exit(17)`
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source, file], {
    timeout: 5000,
  })
  assert.equal(child.status, 17)
  assert.equal(office(t, file).get(key).state, 'starting')
})

test('generic observations preserve specific activity, expiry preserves timestamps and history', (t) => {
  const store = office(t)
  store.ingest(event(10, 'PreToolUse', 'editing', { tool: 'apply_patch' }))
  assert.equal(store.ingest(event(11, 'ThreadDiscovered', 'unknown')), false)
  assert.equal(store.ingest(event(12, 'ThreadStatusChanged', 'working')), false)
  assert.equal(store.get(key).state, 'editing')
  assert.equal(store.expire(10), 0)
  assert.equal(store.expire(12), 1)
  assert.equal(store.expire(13), 0)
  assert.equal(store.get(key).state, 'disconnected')
  assert.equal(store.get(key).lastAt, 10)
  assert.equal(store.get(key).history.length, 1)
  store.ingest(event(1))
  assert.equal(store.get(key).state, 'disconnected')
  store.ingest(event(20, 'ThreadStatusChanged', 'working'))
  assert.equal(store.get(key).state, 'working')
  store.ingest(event(30, 'SubagentStop', 'completed'))
  assert.equal(store.expire(31), 0)
  assert.equal(store.ingest(event(32, 'ThreadClosed', 'disconnected')), false)
  assert.equal(store.get(key).state, 'completed')
})

test('loaded-server heartbeats supersede stale tool evidence and a later turn has its own outcome', (t) => {
  const store = office(t)
  store.ingest(event(10, 'PreToolUse', 'testing', { tool: 'exec_command' }))
  store.ingest(event(5, 'TurnStarted', 'unknown', { parent: 'nested' }))
  assert.equal(store.get(key).parent, 'nested')
  assert.equal(store.get(key).state, 'testing')
  assert.equal(store.ingest(event(600_010, 'ThreadStatusChanged', 'working')), true)
  assert.equal(store.expire(400_000), 0)
  store.ingest(event(600_015, 'TurnCompleted', 'completed'))
  store.ingest(event(600_020, 'TurnStarted', 'unknown'))
  assert.equal(store.get(key).state, 'unknown')
  store.ingest(event(600_120, 'TurnCompleted', 'completed'))
  assert.equal(store.get(key).completed, 2)
  assert.deepEqual(
    store.analytics().recent.map((row) => row.durationMs),
    [100, 600_010]
  )
})

test('late reports recover elapsed time and separate tasks without reverting the current state', (t) => {
  const store = office(t)
  store.ingest(event(900, 'TurnCompleted', 'completed'))
  assert.equal(store.analytics().averageDurationMs, null)
  store.ingest(event(901, 'SubagentStop', 'completed'))
  assert.equal(store.analytics().completed, 1)
  store.ingest(event(100))
  store.ingest(event(200, 'TurnCompleted', 'completed'))
  store.ingest(event(600, 'UserPromptSubmit', 'working'))
  store.ingest(event(650, 'PreToolUse', 'running', { tool: 'exec_command' }))
  store.ingest(event(675, 'PostToolUse', 'working', { tool: 'exec_command' }))
  assert.equal(store.get(key).state, 'completed')
  assert.equal(store.get(key).lastAt, 901)
  assert.equal(store.get(key).completed, 2)
  assert.equal(store.get(key).startedAt, 600)
  const totals = store.analytics()
  assert.equal(totals.completed, 2)
  assert.equal(totals.durationMs, 400)
  assert.equal(totals.averageDurationMs, 200)
  assert.deepEqual(totals.daily, [{ day: '1970-01-01', events: 7, completed: 2, failed: 0 }])
  assert.deepEqual(
    totals.recent.map((task) => task.durationMs),
    [300, 100]
  )
  assert.deepEqual(totals.tools, [{ tool: 'exec_command', count: 1 }])
  totals.tools[0].count = 90
  assert.equal(store.analytics().tools[0].count, 1)
})

test('a closed session, tool failure or missing start never inflates task metrics', (t) => {
  const store = office(t)
  const claude = { provider: 'claude' }
  store.ingest(event(10, 'PostToolUseFailure', 'working', claude))
  store.ingest(event(20, 'StopFailure', 'failed', claude))
  store.ingest(event(30, 'SessionEnd', 'stopped', claude))
  store.ingest(event(100, 'AgentStart', 'working', { provider: 'gemini' }))
  store.ingest(event(120, 'AgentFinish', 'stopped', { provider: 'gemini' }))
  const summary = store.analytics()
  assert.equal(summary.timedTasks, 1)
  assert.equal(summary.failed, 1)
  assert.equal(summary.stopped, 1)
  assert.equal(summary.completed, 0)
  assert.deepEqual(
    summary.recent.map((item) => item.durationMs),
    [20, null]
  )
})

test('retention prunes old outcomes and inactive rooms, keeping current seats and preferences', (t) => {
  const store = office(t)
  const day = 86_400_000
  store.ingest(event(10))
  store.ingest(event(20, 'SubagentStop', 'completed'))
  store.ingest(event(25, 'SubagentStop', 'completed', { session: 'gone' }))
  store.ingest(event(30, 'PreToolUse', 'running', { id: 'abandoned' }))
  store.expire(day)
  store.ingest(event(day, 'UserPromptSubmit', 'working'))
  store.customize(key, { seat: 3, name: 'Keeper' })
  assert.throws(() => store.retention(0))
  assert.deepEqual(store.retention(1, 2 * day), { events: 4, agents: 2, rooms: 1 })
  assert.equal(store.get(key).name, 'Keeper')
  assert.equal(store.get(key).seat, 3)
  assert.equal(store.get(key).completed, 0)
  assert.equal(store.analytics().events, 1)
  assert.equal(store.analytics().completed, 0)
})

for (const size of [10, 25, 50]) {
  test('indexed history and twenty-seat floors for ' + size + ' workers', (t) => {
    const store = office(t)
    const start = performance.now()
    for (let n = 0; n < size; n++) {
      const who = { id: 'employee-' + n }
      store.ingest({ ...event(0), ...who })
      for (let j = 1; j <= 25; j++) store.ingest(event(j, 'PostToolUse', 'working', who))
    }
    const snapshotAt = performance.now()
    const { agents } = store.snapshot()
    const end = performance.now()
    t.diagnostic(
      size * 26 +
        ' in-memory events in ' +
        (snapshotAt - start).toFixed(1) +
        ' ms, snapshot in ' +
        (end - snapshotAt).toFixed(1) +
        ' ms'
    )
    assert.equal(agents.length, size)
    assert.deepEqual(
      agents.map((a) => a.seat),
      Array.from({ length: size }, (_, i) => i)
    )
    assert.equal(Math.floor(agents.at(-1).seat / 20) + 1, Math.ceil(size / 20))
    assert.equal(agents[0].history.length, 24)
    assert.equal(agents[0].history[0].at, 25)
    assert.equal(agents[0].history.at(-1).at, 2)
    assert.equal(store.analytics().events, size * 26)
  })
}

test('same Codex turn ending through both hook and rounded App Server counts once', (t) => {
  for (const reverse of [false, true]) {
    const store = office(t)
    const extra = { turnKey: 'a'.repeat(64) }
    const batch = [
      event(1000, 'TurnStarted', 'unknown', extra),
      event(1000, 'TurnCompleted', 'completed', extra),
      event(1200, 'SubagentStart', 'starting', extra),
      event(1340, 'PreToolUse', 'editing', extra),
      event(1450, 'SubagentStop', 'completed', extra),
    ]
    for (const row of reverse ? batch.reverse() : batch) store.ingest(row)
    assert.equal(store.get(key).completed, 1)
    assert.equal(store.analytics().completed, 1)
    assert.equal(store.analytics().durationMs, 250)
    assert.equal(store.get(key).state, 'completed')
  }
})
