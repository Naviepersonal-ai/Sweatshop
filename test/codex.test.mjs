import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { CodexObserver } from '../server/codex.mjs'
import { EventHub } from '../server/events.mjs'
import { Store } from '../server/store.mjs'

const cwd = '/private/machines/secret-project/Pixel Office'
const key = (id, root = 'root') => ['codex', root, id].join(':')
const now = () => Math.floor(Date.now() / 1000)
const active = { type: 'active', activeFlags: [] }
const notLoaded = { type: 'notLoaded' }

function thread(id = 'root', parent = null, extra = {}) {
  return {
    id,
    sessionId: id,
    parentThreadId: parent,
    cwd,
    preview: 'SECRET PROMPT',
    source: parent
      ? { subAgent: { thread_spawn: { parent_thread_id: parent, agent_role: 'tester' } } }
      : 'vscode',
    status: active,
    createdAt: now() - 10,
    updatedAt: now(),
    name: 'SECRET TITLE',
    turns: [{ items: [{ text: 'SECRET ITEM' }] }],
    ...extra,
  }
}

const turn = (id, status = 'inProgress') => ({
  id,
  status,
  startedAt: now() - 5,
  completedAt: status === 'inProgress' ? null : now(),
  error: { message: 'SECRET ERROR' },
})

async function eventually(check, ms = 2200) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await delay(10)
  assert.ok(check(), 'Observer did not reach expected state in time')
}

// Script the messages at the WebSocket boundary. No credentials, subscriptions,
// local daemon, or provider processes are involved in these tests.
function fixture(t, options = {}) {
  const feed = {
    loaded: ['root'],
    recent: [thread()],
    turns: { root: turn('t1') },
    events: [],
    statuses: [],
    requests: [],
    sockets: [],
    errors: new Set(),
  }
  function connect() {
    const socket = new EventEmitter()
    feed.sockets.push(socket)
    queueMicrotask(() => {
      socket.readyState = 1
      socket.emit('open')
    })
    socket.terminate = () => {
      socket.readyState = 3
    }
    socket.reply = (message) => socket.emit('message', JSON.stringify(message))
    socket.send = (line) => {
      const msg = JSON.parse(line)
      const { method, params: p, id } = msg
      feed.requests.push(msg)
      if (id == null) return
      let result
      if (!feed.errors.has(method)) {
        switch (method) {
          case 'initialize':
            result = { userAgent: feed.userAgent || 'test' }
            break
          case 'thread/loaded/list':
            result = feed.pages ? feed.pages[p.cursor || 'first'] : { data: feed.loaded }
            break
          case 'thread/list':
            result = { data: feed.recent }
            break
          case 'thread/items/list':
            result = { data: feed.items }
            break
          case 'thread/read':
            result = { thread: (feed.read || feed.recent).find((item) => item.id === p.threadId) }
            break
          case 'thread/turns/list':
            result = { data: [feed.turns[p.threadId]].filter(Boolean) }
            break
          case 'turn/steer':
            result = { turnId: feed.acceptId || p.expectedTurnId }
            break
          case 'turn/interrupt':
            result = {}
            break
          case 'thread/queue/add':
            result = {
              queuedSubmission: { id: 'q', clientUserMessageId: feed.receipt || p.clientUserMessageId },
            }
            break
        }
      }
      queueMicrotask(() =>
        socket.reply(result ? { id, result } : { id, error: { message: 'SECRET DETAIL' } })
      )
    }
    return socket
  }
  feed.observer = new CodexObserver({
    connect,
    pollMs: 60_000,
    onEvent: (e) => feed.events.push(e),
    onStatus: (s) => feed.statuses.push(s),
    ...options,
  })
  feed.refresh = () => feed.sockets.at(-1).reply({ method: 'thread/status/changed', params: {} })
  feed.wait = () => eventually(() => feed.statuses.at(-1)?.connected)
  t.after(() => feed.observer.stop())
  return feed
}

test('project-scoped observation filters both loaded and recent unrelated threads before reading turns', async (t) => {
  const f = fixture(t, { projectDir: cwd })
  f.loaded = ['root', 'other']
  f.recent = [
    thread(),
    thread('other', null, { cwd: '/other/Pixel Office' }),
    thread('recent', null, { cwd: '/other/project', status: notLoaded }),
  ]
  f.observer.start()
  await f.wait()
  assert.deepEqual([...new Set(f.events.map((e) => e.id))], ['root'])
  assert.equal(f.requests.find((r) => r.method === 'thread/list').params.cwd, cwd)
  assert.ok(
    f.requests.filter((r) => r.method === 'thread/turns/list').every((r) => r.params.threadId === 'root')
  )
  assert.equal(f.observer.canReadUpdates(key('other', 'other')), false)
})

test('monitor fetch is explicit and restricts the result to visible commentary on the selected turn', async (t) => {
  const f = fixture(t)
  f.observer.start()
  await f.wait()
  const publicMessage = { type: 'agentMessage', phase: 'commentary', text: 'Build complete' }
  f.items = [
    { ...publicMessage, moderation: { display: { mode: 'hide' } } },
    { ...publicMessage, moderation: { moderated: true } },
    { type: 'userMessage', text: 'secret prompt' },
    { type: 'reasoning', text: 'secret' },
    { ...publicMessage, phase: 'final_answer' },
    { ...publicMessage, text: 'token=private-value' },
    publicMessage,
  ].map((item) => ({ turnId: 't1', item }))
  f.items.push({ turnId: 't2', item: publicMessage })
  assert.ok(!f.requests.some((r) => r.method === 'thread/items/list'))
  assert.deepEqual(await f.observer.updates(key('root')), [
    { text: '[redacted]', at: null },
    { text: 'Build complete', at: null },
  ])
  await assert.rejects(f.observer.updates(key('other')))
})

test('validated Codex queue needs a current thread and matching receipt and never forces resume', async (t) => {
  const f = fixture(t)
  f.userAgent = 'codex_cli_rs/0.179.0'
  f.loaded = []
  f.recent = [thread('root', null, { status: notLoaded })]
  f.observer.start()
  await f.wait()
  assert.equal(f.observer.canQueue(key('root')), true)
  assert.equal(f.observer.capability(key('root')).interrupt, false)
  assert.equal((await f.observer.enqueue(key('root'), 'good job')).accepted, true)
  f.receipt = 'other-id'
  await assert.rejects(f.observer.enqueue(key('root'), 'test'))
  f.turns.root = turn('new')
  await assert.rejects(f.observer.enqueue(key('root'), 'stale'))
  assert.equal(f.requests.filter((r) => r.method === 'thread/queue/add').length, 2)
  assert.equal(
    f.requests.some((r) => ['turn/start', 'thread/resume'].includes(r.method)),
    false
  )
})

test('Codex groups same-provider sessions and nested agents by actual parents, not individual sessionId', async (t) => {
  const f = fixture(t)
  f.pages = { first: { data: ['leaf', 'mid'], nextCursor: 'two' }, two: { data: ['root', 'other'] } }
  f.recent = [
    thread('leaf', 'mid', { parentThreadId: null }),
    thread('mid', 'root'),
    thread(),
    thread('other'),
    thread('internal', 'root', { source: { subAgent: { other: 'helper' } } }),
    thread('old', null, { updatedAt: now() - 86400, createdAt: now() - 86400 }),
  ]
  f.turns.leaf = turn('t2')
  f.observer.start()
  f.observer.start()
  await f.wait()
  assert.equal(f.sockets.length, 1)
  assert.equal(new Set(f.events.map((e) => e.id)).size, 4)
  const leaf = f.events.findLast((e) => e.id === 'leaf')
  assert.equal(leaf.session, 'root')
  assert.equal(leaf.parent, 'mid')
  assert.equal(leaf.role, 'tester')
  assert.equal(leaf.project, 'Pixel Office')
  assert.equal(leaf.state, 'working')
  assert.match(leaf.eventId, /^[a-f0-9]{64}$/)
  assert.match(leaf.projectKey, /^[a-f0-9]{64}$/)
  assert.equal(f.events.find((e) => e.id === 'other').session, 'other')
  assert.deepEqual(f.observer.capability(key('leaf')), { send: true, interrupt: true })
  assert.deepEqual(f.observer.capability(key('leaf', 'other')), { send: false, interrupt: false })
  assert.doesNotMatch(JSON.stringify([f.events, f.statuses]), /SECRET|secret-project/)
  assert.ok(
    f.requests
      .filter((r) => r.method === 'thread/turns/list')
      .every((r) => r.params.itemsView === 'notLoaded' && r.params.limit === 1)
  )
  assert.deepEqual(
    f.requests.slice(0, 2).map((r) => r.method),
    ['initialize', 'initialized']
  )
})

test('Codex never assumes incomplete foreign records are interrupted or writable', async (t) => {
  const f = fixture(t)
  f.loaded = []
  f.recent = [thread('child', 'root', { status: notLoaded })]
  f.turns.child = { ...turn('c1', 'interrupted'), completedAt: null }
  f.observer.start()
  await f.wait()
  assert.deepEqual(
    f.events.map((e) => [e.kind, e.state]),
    [['TurnStarted', 'unknown']]
  )
  assert.deepEqual(f.observer.capability(key('child')), { send: false, interrupt: false })
  await assert.rejects(f.observer.send(key('child'), 'good job'), /No matching/)
  await assert.rejects(f.observer.interrupt(key('child')), /No matching/)
  f.recent[0].updatedAt++
  f.turns.child = turn('c1', 'completed')
  f.refresh()
  await eventually(() => f.events.length === 2)
  assert.equal(f.events.at(-1).state, 'completed')
  assert.equal(f.events.at(-1).at, f.turns.child.completedAt * 1000)
  assert.match(f.events[0].turnKey, /^[a-f0-9]{64}$/)
  assert.equal(f.events[0].turnKey, f.events[1].turnKey)
  f.refresh()
  await delay(200)
  assert.equal(f.events.length, 2)
  assert.ok(!f.requests.some((r) => /^(?:turn\/|thread\/(?:start|resume))/.test(r.method)))
})

test('Codex can capture a recently completed short task between polls without old backfill', async (t) => {
  const f = fixture(t)
  f.loaded = []
  f.recent = [
    thread('recent', 'root', { status: notLoaded }),
    thread('old', 'root', {
      status: notLoaded,
      createdAt: now() - 3600,
    }),
  ]
  f.turns.recent = turn('c1', 'failed')
  f.turns.old = { ...turn('c0', 'completed'), startedAt: now() - 3500, completedAt: now() - 3450 }
  f.observer.start()
  await f.wait()
  assert.deepEqual(
    f.events.map((e) => [e.id, e.state]),
    [
      ['recent', 'unknown'],
      ['recent', 'failed'],
    ]
  )
})

test('Codex revalidates active turns, sends only exact text, never starts new work or answers approval requests', async (t) => {
  const f = fixture(t)
  f.observer.start()
  await f.wait()
  f.sockets[0].reply({
    method: 'item/commandExecution/requestApproval',
    id: 99,
    params: { command: 'SECRET' },
  })
  const a = f.observer.send(key('root'), 'good job')
  await assert.rejects(f.observer.interrupt(key('root')), /No matching/)
  assert.deepEqual(await a, { accepted: true })
  assert.deepEqual(f.requests.at(-1).params, {
    expectedTurnId: 't1',
    threadId: 'root',
    input: [{ type: 'text', text: 'good job' }],
  })
  await f.observer.interrupt(key('root'))
  assert.deepEqual(f.requests.at(-1).params, { threadId: 'root', turnId: 't1' })
  f.turns.root = turn('new')
  await assert.rejects(f.observer.send(key('root'), 'hold'), /No matching/)
  await assert.rejects(f.observer.interrupt(key('root')), /No matching/)
  f.loaded = []
  await assert.rejects(f.observer.send(key('root'), 'hold'), /No matching/)
  assert.deepEqual(
    f.requests.filter((r) => r.method.startsWith('turn/')).map((r) => r.method),
    ['turn/steer', 'turn/interrupt']
  )
  assert.ok(!f.requests.some((r) => r.id === 99 || r.method === 'thread/resume'))
  assert.ok(f.requests.filter((r) => r.method === 'thread/read').every((r) => !r.params.includeTurns))
})

test('Codex mutation failures contain no server payload and are not retried', async (t) => {
  const f = fixture(t)
  f.observer.start()
  await f.wait()
  f.errors.add('turn/steer')
  await assert.rejects(f.observer.send(key('root'), 'SECRET'), (e) => !e.message.includes('SECRET'))
  f.errors.clear()
  f.acceptId = 'wrong-turn'
  await assert.rejects(f.observer.send(key('root'), 'hold'), /did not confirm/)
  await assert.rejects(f.observer.send(key('root'), ' '), /Invalid/)
  assert.equal(f.requests.filter((r) => r.method === 'turn/steer').length, 2)
})

test('Codex handles approval flags and disconnects, then reconnects with no stale control authority', async (t) => {
  const f = fixture(t)
  f.recent[0].status = { type: 'active', activeFlags: ['waitingOnApproval'] }
  f.observer.start()
  await f.wait()
  assert.equal(f.events.at(-1).state, 'approval')
  f.sockets[0].emit('error', new Error('SECRET SOCKET ERROR'))
  assert.equal(f.statuses.at(-1).connected, false)
  assert.equal(f.events.at(-1).state, 'disconnected')
  assert.equal(f.observer.capability(key('root')).send, false)
  f.recent[0].status = { type: 'active', activeFlags: ['waitingOnUserInput'] }
  await f.wait()
  assert.equal(f.sockets.length, 2)
  assert.equal(f.events.at(-1).state, 'unknown')
  f.observer.stop()
  assert.equal(f.observer.capability(key('root')).send, false)
  assert.doesNotMatch(JSON.stringify(f.statuses), /SECRET/)
})

test('Codex falls back to loaded metadata if recent history is unavailable, without enabling uncertain actions', async (t) => {
  const f = fixture(t)
  f.errors.add('thread/list')
  f.errors.add('thread/turns/list')
  f.observer.start()
  await f.wait()
  assert.equal(f.events[0].state, 'working')
  assert.equal(f.observer.capability(key('root')).send, false)
  f.loaded = []
  f.refresh()
  await eventually(() => f.events.at(-1)?.state === 'disconnected')
  assert.equal(f.statuses.at(-1).loaded, 0)
})

test('Codex missing executable is a recoverable offline condition', async (t) => {
  const statuses = []
  const observer = new CodexObserver({
    executable: '/no/such/agent-hq-test-codex-bin',
    onStatus: (s) => statuses.push(s),
  })
  t.after(() => observer.stop())
  observer.start()
  await eventually(() => statuses.length > 1)
  assert.ok(statuses.every((status) => !status.connected))
  assert.doesNotMatch(JSON.stringify(statuses), /agent-hq-test-codex-bin|ENOENT/)
})

test('Codex observers recover SQLite activity across reconnects and count a confirmed ending only once', async (t) => {
  const store = new Store()
  const hub = new EventHub(store)
  const f = fixture(t, { onEvent: (e) => hub.ingest(e) })
  t.after(() => {
    hub.close()
    store.close()
  })
  f.observer.start()
  await f.wait()
  assert.equal(store.get(key('root')).state, 'working')
  f.observer.stop()
  assert.equal(store.get(key('root')).state, 'disconnected')
  await delay(20)
  f.observer.start()
  await f.wait()
  assert.equal(store.get(key('root')).state, 'working')
  f.recent[0].status = { type: 'idle' }
  f.turns.root = turn('t1', 'completed')
  f.refresh()
  await eventually(() => store.get(key('root')).state === 'completed')
  f.observer.stop()
  f.observer.start()
  await f.wait()
  assert.equal(store.get(key('root')).completed, 1)
  assert.equal(store.analytics().timedTasks, 1)
})
