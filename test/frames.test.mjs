import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeHook } from '../server/events.mjs'
import { stageFrame, WorkFrames } from '../server/frames.mjs'
import { annotate, annotateImage, annotation, MonitorFeed } from '../server/monitor.mjs'

const now = Date.now()
const expiry = now + 600_000
const key = 'claude:room:artist'
const other = 'claude:room:reviewer'
const image = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'

function stage(id, payload = { image }, at = now) {
  const event = { eventId: 'event-' + id, at }
  const detail = { ref: 'ref-' + id }
  const row = { id, ref: detail.ref, phase: 'returned', tool: 'Read' }
  stageFrame(detail, event, payload)
  return {
    event,
    detail,
    row,
    accept: (frames, worker = key) => frames.accept(detail, worker, row, event),
  }
}

test('a staged frame requires the original annotation, matching event and call, and can be used once', () => {
  const frames = new WorkFrames()
  const first = stage(1)
  const second = stage(2)
  const third = stage(3)
  const rows = [first.row, second.row, third.row]
  frames.accept({ ...first.detail }, key, first.row, first.event)
  frames.accept(second.detail, key, second.row, first.event)
  frames.accept(third.detail, key, first.row, third.event)
  assert.deepEqual(frames.list(key, rows, now).items, [])

  first.accept(frames)
  const [{ id }] = frames.list(key, rows, now).items
  assert.deepEqual(frames.frame(key, rows, id, now), { image })
  const anotherOffice = new WorkFrames()
  first.accept(anotherOffice)
  assert.equal(anotherOffice.frame(key, rows, id, now), null)
  assert.deepEqual(frames.list(other, rows, now).items, [])
  assert.equal(frames.frame(other, rows, id, now), null)
  assert.deepEqual(frames.frame(key, [second.row], id, now), { image })
  frames.close()
  assert.equal(frames.frame(key, rows, id, now), null)
})

test('frame reads expire at ten minutes and pruning clears both accepted and pending data', () => {
  const frames = new WorkFrames()
  const first = stage(1)
  const waiting = stage(2)
  const rows = [first.row, waiting.row]
  first.accept(frames)
  const [{ id }] = frames.list(key, rows, expiry - 1).items
  assert.deepEqual(frames.frame(key, rows, id, expiry - 1), { image })
  assert.equal(frames.frame(key, rows, id, expiry), null)
  assert.deepEqual(frames.list(key, rows, expiry).items, [])
  frames.prune(expiry)
  waiting.accept(frames)
  assert.deepEqual(frames.list(key, rows, now).items, [])
})

test('only the newest sixteen frames per worker survive out-of-order reports', () => {
  const frames = new WorkFrames()
  const rows = []
  for (let i = 1; i <= 18; i++) {
    const item = stage(i, { image }, now - i)
    rows.push(item.row)
    item.accept(frames, i === 1 ? other : key)
  }
  assert.deepEqual(
    frames.list(other, rows, now).items.map((item) => item.rowId),
    [1]
  )
  assert.deepEqual(
    frames.list(key, rows, now).items.map((item) => item.rowId),
    Array.from({ length: 16 }, (_, i) => 17 - i)
  )
})

test('oversized images and edits are rejected without displacing a valid frame', () => {
  const frames = new WorkFrames()
  const items = [
    stage(1, { image: 'a'.repeat(2_800_000) }),
    stage(2, { image: 'a'.repeat(2_800_001) }),
    stage(3, { edit: { path: 'src/app.js', lines: [{ type: 'add', text: 'x'.repeat(60_000) }] } }),
  ]
  for (const item of items) item.accept(frames)
  const rows = items.map((item) => item.row)
  assert.deepEqual(
    frames.list(key, rows, now).items.map((item) => item.rowId),
    [1]
  )
})

test('staging and office pools separately evict the oldest entries at byte and count limits', () => {
  // Reuse the same string to exercise byte accounting without allocating a full pool.
  const large = 'a'.repeat(2 * 1024 * 1024)
  for (const [payload, pendingLimit, officeLimit] of [
    [{ image: large }, 8, 16],
    [{ image }, 256, 256],
  ]) {
    const frames = new WorkFrames()
    const [evicted, oldest, ...pending] = Array.from({ length: pendingLimit + 1 }, (_, i) =>
      stage(i + 1, payload)
    )
    const rows = [evicted.row, oldest.row, pending[0].row]
    evicted.accept(frames, 'worker-1')
    oldest.accept(frames, 'worker-2')
    assert.deepEqual(frames.list('worker-1', rows, now).items, [])
    const [{ id }] = frames.list('worker-2', rows, now).items
    for (const item of pending) item.accept(frames, 'worker-' + item.row.id)
    for (let i = pendingLimit + 2; i <= officeLimit + 1; i++) {
      stage(i, payload).accept(frames, 'worker-' + i)
    }
    assert.ok(frames.frame('worker-2', rows, id, now))
    stage(officeLimit + 2, payload).accept(frames, 'another-worker')
    assert.equal(frames.frame('worker-2', rows, id, now), null)
    assert.equal(frames.list('worker-3', rows, now).items.length, 1)
    frames.close()
  }
})

function report(kind, call, at, tool = 'Read', input) {
  const event = normalizeHook(
    'claude',
    {
      session_id: 'room',
      agent_id: 'artist',
      hook_event_name: kind,
      tool_name: tool,
      tool_use_id: call,
    },
    at
  )
  return annotate(event, tool, input, call)
}

test('only a local report can enrich a completed relay row with a redacted edit', (t) => {
  const feed = new MonitorFeed()
  t.after(() => feed.close())
  const input = {
    file_path: 'src/total.ts',
    old_string: 'return price',
    new_string: 'const password = "private-canary"\nreturn price * count',
  }
  const start = report('PreToolUse', 'edit', now - 100, 'Edit', input)
  const end = report('PostToolUse', 'edit', now, 'Edit')
  feed.record(start, annotation(start), 'hook', now)
  feed.record(end, annotation(end), 'hook', now)
  const [row] = feed.read(key, now)
  assert.deepEqual(feed.visuals(key, now).items, [])
  feed.record(start, annotation(start), 'local', now)
  const { items } = feed.visuals(key, now)
  const [{ id }] = items
  assert.deepEqual(items, [
    {
      id,
      rowId: row.id,
      at: start.at,
      type: 'edit',
      path: input.file_path,
      added: 2,
      removed: 1,
      phase: 'returned',
      tool: 'Edit',
    },
  ])
  assert.deepEqual(feed.read(key, now), [row])
  assert.doesNotMatch(JSON.stringify([start, annotation(start), row, items]), /price|private-canary/)
  const { edit } = feed.frame(key, id, now)
  assert.doesNotMatch(JSON.stringify(edit), /private-canary/)
  assert.deepEqual(edit.lines.at(-1), { type: 'add', text: 'return price * count' })
})

test('images expire ten minutes after the tool result, independently of earlier start rows', (t) => {
  const feed = new MonitorFeed()
  t.after(() => feed.close())
  const start = report('PreToolUse', 'read', now - 100)
  const end = annotateImage(report('PostToolUse', 'read', now), image)
  feed.record(end, annotation(end), 'local', now)
  feed.record(start, annotation(start), 'local', now)
  const retry = annotateImage(report('PostToolUse', 'read', now), 'data:image/png;base64,AAAA')
  feed.record(retry, annotation(retry), 'local', now)
  const rows = feed.read(key, now)
  const { items } = feed.visuals(key, now)
  assert.equal(rows.length, 1)
  assert.equal(items.length, 1)
  const [{ id, rowId }] = items
  assert.equal(rowId, rows[0].id)
  assert.doesNotMatch(JSON.stringify([end, annotation(end), rows, items]), /base64/)
  assert.deepEqual(feed.frame(key, id, expiry - 101), { image })
  assert.equal(feed.frame(other, id, now), null)
  feed.prune(expiry - 100)
  assert.deepEqual(feed.read(key, expiry - 100), [])
  assert.deepEqual(feed.visuals(key, expiry - 1).items, items)
  assert.deepEqual(feed.frame(key, id, expiry - 1), { image })
  assert.deepEqual(feed.visuals(key, expiry).items, [])
  assert.equal(feed.frame(key, id, expiry), null)
})

test('a busy agent retains its images when later edits and commands displace the associated rows', (t) => {
  const feed = new MonitorFeed()
  t.after(() => feed.close())
  const record = (e) => feed.record(e, annotation(e), 'local', now)
  const old = now - 1000
  record(annotateImage(report('PostToolUse', 'shot', old), image))
  const [shot] = feed.visuals(key, now).items
  for (let n = 0; n < 18; n++) {
    record(
      report('PreToolUse', 'edit-' + n, old + 1 + n, 'Edit', {
        file_path: 'src/total.ts',
        old_string: 'return a',
        new_string: 'return b',
      })
    )
  }
  const previews = feed.visuals(key, now).items
  assert.equal(previews.length, 17)
  assert.deepEqual(previews[0], shot)
  const edit = previews.at(-1)
  assert.ok(feed.frame(key, edit.id, now).edit)
  for (let n = 0; n < 70; n++) record(report('PreToolUse', 'cmd-' + n, old + 20 + n))
  assert.equal(feed.read(key, now).length, 64)
  assert.deepEqual(feed.visuals(key, now).items, [shot])
  assert.equal(feed.frame(key, edit.id, now), null)
  assert.deepEqual(feed.frame(key, shot.id, now), { image })
  assert.equal(feed.frame(other, shot.id, now), null)
  assert.deepEqual(feed.visuals(other, now).items, [])
  assert.doesNotMatch(JSON.stringify(shot), /base64|ref|eventId|shot/)
  // A replay may be assigned a new row ID, or have a later timestamp.
  const replay = () =>
    record(annotateImage(report('PostToolUse', 'shot', now), 'data:image/png;base64,AAAA'))
  replay()
  assert.deepEqual(feed.visuals(key, now).items, [shot])
  assert.deepEqual(feed.frame(key, shot.id, now), { image })
  feed.prune(old + 600_000)
  replay()
  assert.deepEqual(feed.visuals(key, old + 600_000).items, [])
})

test('an idle pool drops image bytes on its deadline without a subsequent scan', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const frames = new WorkFrames()
  const first = stage(1, { image }, now - 599_950)
  const waiting = stage(2, { image }, now - 599_950)
  first.accept(frames)
  const [{ id }] = frames.list(key, [], now).items
  t.mock.timers.tick(49)
  assert.deepEqual(frames.frame(key, [], id, now), { image })
  t.mock.timers.tick(1)
  // Pass the old time to prove both pools have already released the payloads.
  waiting.accept(frames)
  assert.equal(frames.frame(key, [], id, now), null)
  assert.deepEqual(frames.list(key, [], now).items, [])
  frames.close()
})
