import test from 'node:test'
import assert from 'node:assert/strict'
import { discovery, rankActivity } from '../server/discovery.mjs'
import { EventHub, normalizeHook } from '../server/events.mjs'
import { Store } from '../server/store.mjs'

const now = Date.now() - 1000
function fixture(t) {
  const store = new Store()
  const hub = new EventHub(store)
  t.after(() => {
    hub.close()
    store.close()
  })
  function scores(at = now) {
    const { agents } = store.snapshot()
    rankActivity(store, agents, at)
    return Object.fromEntries(agents.map((a) => [a.id, a]))
  }
  return { store, hub, scores }
}

function tool(id, eventId, at = now, provider = 'claude') {
  return {
    provider,
    session: 'room',
    id,
    eventId,
    at,
    state: 'working',
    kind: provider === 'gemini' ? 'BeforeTool' : 'PreToolUse',
    tool: provider === 'gemini' ? 'read_file' : 'Read',
  }
}

test('the leaderboard counts tool starts across rooms and providers, beyond monitor history, sharing first place on ties', (t) => {
  const { hub, scores } = fixture(t)
  for (const provider of ['codex', 'claude', 'gemini']) {
    const count = provider === 'gemini' ? 27 : 30
    for (let i = 0; i < count; i++) {
      const event = tool(provider, 'call-' + i, now, provider)
      hub.ingest(event)
      hub.ingest({ ...event, kind: provider === 'gemini' ? 'AfterTool' : 'PostToolUse' })
    }
  }
  const { codex, claude, gemini } = scores()
  assert.equal(claude.history.length, 24)
  assert.deepEqual(
    [codex, claude, gemini].map((a) => [a.calls, a.rank, a.crowned]),
    [
      [30, 1, true],
      [30, 1, true],
      [27, 3, false],
    ]
  )
})

test('rolling cutoff, silent workers, future calls and nonworking states cannot hold the crown', (t) => {
  const { hub, scores } = fixture(t)
  hub.ingest(tool('recent', 'boundary', now - 600000))
  hub.ingest(tool('recent', 'inside', now - 599999))
  hub.ingest({ ...tool('recent', 'heartbeat'), kind: 'SessionActivity' })
  hub.ingest(tool('silent', 'event', now - 120000))
  hub.ingest(tool('future', 'later', now + 500))
  hub.ingest({ ...tool('zero', 'hello'), kind: 'SubagentStart', state: 'starting', tool: null })
  for (const [state, kind] of [
    ['completed', 'SubagentStop'],
    ['approval', 'PermissionRequest'],
    ['waiting', 'SessionActivity'],
    ['failed', 'StopFailure'],
    ['stopped', 'SessionEnd'],
  ]) {
    hub.ingest(tool(state, 'call', now - 1))
    hub.ingest({ ...tool(state, 'status'), kind, state })
  }
  const first = scores()
  assert.equal(first.recent.calls, 1)
  assert.deepEqual(
    Object.values(first)
      .filter((a) => a.crowned)
      .map((a) => a.id),
    ['recent']
  )
  assert.equal(first.silent.state, 'unknown')
  assert.equal(first.silent.live, false)
  assert.equal(first.approval.live, true)
  assert.equal(first.future.calls, 0)
  assert.equal(first.zero.rank, null)
  const second = scores(now + 1)
  assert.equal(second.recent.calls, 0)
  assert.ok(Object.values(second).every((a) => !a.crowned && a.rank === null))
})

test('overlapping local and hook reports preserve the first real delivery and use the higher count instead of adding sources', (t) => {
  const { hub, scores, store } = fixture(t)
  for (const firstLocal of [true, false]) {
    const id = firstLocal ? 'localFirst' : 'relayFirst'
    const shared = tool(id, 'same')
    assert.equal(hub.ingest(shared, firstLocal), true)
    assert.equal(hub.ingest(shared, !firstLocal), true)
    assert.equal(hub.ingest(shared, true), false)
    assert.equal(hub.ingest(shared, false), false)
    assert.equal(store.ingest(shared, true), false)
    assert.equal(store.ingest(shared, false), false)
    assert.equal(scores()[id].history.length, 1)
    hub.ingest(tool(id, 'disk-id'), true)
    hub.ingest(tool(id, 'relay-id'), false)
    assert.equal(scores()[id].calls, 2)
    hub.ingest(tool(id, 'third'), firstLocal)
    assert.equal(scores()[id].calls, 3)
  }
})

test('simultaneous scans share work, enforce project and provider fences and report only failed provider names', async (t) => {
  const { hub, store } = fixture(t)
  let scans = 0
  const notify = t.mock.method(hub, 'notify')
  const event = (cwd, id) =>
    normalizeHook(
      'claude',
      {
        hook_event_name: 'PreToolUse',
        session_id: 'root',
        tool_use_id: id,
        tool_name: 'Read',
        cwd,
      },
      now
    )
  const app = discovery({
    hub,
    projectDir: '/fixture',
    sources: {
      claude: () => async () => {
        scans++
        return [
          event('/fixture', 'a'),
          event('/fixture', 'b'),
          event('/other', 'c'),
          null,
          { ...event('/fixture', 'd'), provider: 'codex' },
        ]
      },
      gemini: () => async () => {
        if (scans === 1) throw new Error('sensitive path')
        return []
      },
    },
  })
  const a = app.scan(),
    b = app.scan()
  assert.equal(a, b)
  const status = await a
  assert.deepEqual(status.errors, ['gemini'])
  assert.equal(scans, 1)
  assert.equal(notify.mock.callCount(), 1)
  const { agents } = store.snapshot()
  assert.equal(agents.length, 1)
  assert.equal(agents[0].history.length, 2)
  assert.deepEqual((await app.scan()).errors, [])
  assert.equal(scans, 2)
  assert.equal(notify.mock.callCount(), 1)
  app.stop()
})

test('a pending discovery result cannot reach a closed office', async (t) => {
  const { hub, store } = fixture(t)
  const { promise, resolve } = Promise.withResolvers()
  const app = discovery({ hub, sources: { claude: () => () => promise } })
  const pending = app.scan()
  app.stop()
  resolve([tool('late', 'late')])
  await pending
  assert.deepEqual(store.snapshot().agents, [])
})
