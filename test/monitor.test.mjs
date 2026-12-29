import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { normalizeHook } from '../server/events.mjs'
import { startServer } from '../server/index.mjs'
import { annotate, annotation, MonitorFeed } from '../server/monitor.mjs'

const key = 'claude:studio:artist'
const now = Date.now()
const command = 'npm test -- invoices.test.js'
const hidden = 'PRIVATE_MONITOR_CANARY'
const call = 'internal-call-reference'
const tool = {
  session_id: 'studio',
  agent_id: 'artist',
  tool_name: 'Bash',
  hook_event_name: 'PreToolUse',
  tool_use_id: call,
  tool_input: { command },
}
function fixture(t) {
  const feed = new MonitorFeed()
  t.after(() => feed.close())
  const report = (time, patch = {}, source = 'local') => {
    const payload = { ...tool, ...patch }
    const e = normalizeHook('claude', payload, time)
    annotate(e, payload.tool_name, payload.tool_input, payload.tool_use_id)
    feed.record(e, annotation(e), source, now)
  }
  return { feed, report }
}

test('monitor matches late starts, permission requests and failures by worker and call ID', (t) => {
  const { feed, report } = fixture(t)
  report(now - 100, { hook_event_name: 'PostToolUseFailure' }, 'hook')
  report(now - 300, {}, 'hook')
  report(now - 200, { hook_event_name: 'PermissionRequest' })
  report(now - 300)
  report(now - 50, { hook_event_name: 'PostToolUse' })
  report(now - 35, { agent_id: 'other', tool_input: { command: 'git status' } })
  const result = feed.read(key, now)
  assert.equal(result.length, 1)
  assert.equal(result[0].text, command)
  assert.equal(result[0].at, now - 300)
  assert.equal(result[0].endedAt, now - 100)
  assert.equal(result[0].phase, 'error')
  assert.equal(feed.read('claude:studio:other', now)[0].phase, 'started')
  assert.equal(feed.read('claude:studio:other', now)[0].text, 'git status')
  assert.ok(!JSON.stringify(result).includes(call))
  result[0].text = 'modified'
  assert.equal(feed.read(key, now)[0].text, command)
})

test('late local details enrich a completed relay row without reopening it or replacing an existing preview', (t) => {
  const { feed, report } = fixture(t)
  report(now - 300, { tool_input: undefined }, 'hook')
  report(now - 200, { hook_event_name: 'PostToolUse' }, 'hook')
  const [prior] = feed.read(key, now)
  assert.equal(prior.phase, 'returned')
  assert.equal(prior.text, null)
  report(now - 500)
  report(now - 100, { tool_input: { command: 'git status' } })
  assert.deepEqual(feed.read(key, now), [{ ...prior, text: command }])
})

test('monitor deduplicates matching sources and preserves distinct runs of the same command', (t) => {
  const { feed, report } = fixture(t)
  report(now - 1000, { tool_use_id: undefined }, 'hook')
  report(now - 900)
  report(now - 800, { tool_use_id: 'repeat' })
  report(now - 700, { tool_use_id: 'repeat', hook_event_name: 'PermissionRequest' })
  assert.deepEqual(
    feed.read(key, now).map((r) => r.phase),
    ['started', 'approval']
  )
  report(now - 600, { tool_use_id: 'repeat', hook_event_name: 'PostToolUse' })
  report(now - 500, { hook_event_name: 'PostToolUse', tool_use_id: undefined })
  const rows = feed.read(key, now)
  assert.deepEqual(
    rows.map((r) => r.phase),
    ['started', 'returned', 'returned']
  )
  assert.equal(rows[2].text, null)
})

test('monitor limits history to the 64 newest calls, drops expired evidence and clears on close', (t) => {
  const { feed, report } = fixture(t)
  for (let i = 0; i < 70; i++) report(now - 100 + i, { tool_use_id: 'call-' + i })
  report(now - 600000, { tool_use_id: 'already-expired' })
  report(now + 5000, { tool_use_id: 'future' })
  const rows = feed.read(key, now)
  assert.equal(rows.length, 64)
  assert.equal(rows[0].at, now - 94)
  assert.equal(rows.at(-1).at, now - 31)
  const cutoff = now - 31 + 600000
  assert.equal(feed.read(key, cutoff - 1).length, 1)
  assert.deepEqual(feed.read(key, cutoff), [])
  feed.prune(cutoff)
  assert.deepEqual(feed.read(key, now), [])
  report(now)
  assert.equal(feed.read(key, now).length, 1)
  feed.close()
  assert.deepEqual(feed.read(key, now), [])
})

test('monitor discards unsanitized bridge previews, raw outputs and non-tool events', (t) => {
  const { feed, report } = fixture(t)
  const e = normalizeHook('claude', tool, now - 500)
  feed.record(e, { ref: call, text: 'npm test --token=' + hidden }, 'hook', now)
  report(now - 400, {
    hook_event_name: 'PostToolUse',
    tool_input: { command: 'git status' },
    tool_response: hidden,
  })
  report(now - 200, { hook_event_name: 'UserPromptSubmit', prompt: hidden })
  const rows = feed.read(key, now)
  assert.equal(rows.length, 2)
  assert.ok(!JSON.stringify(rows).includes(hidden))
  assert.ok(!JSON.stringify(rows).includes(call))
  assert.ok(!JSON.stringify(rows).includes('git status'))
})

async function temporaryOffice(t) {
  const home = mkdtempSync(join(tmpdir(), 'sweatsop-monitor-'))
  const dataDir = join(home, 'office')
  const start = () => startServer({ home, dataDir, env: {} })
  let app
  t.after(async () => {
    await app?.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  app = await start()
  async function api(route, body, expected = 200, authorized = true) {
    const res = await fetch(app.origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(authorized ? { authorization: 'Bearer ' + app.url.split('#')[1] } : {}),
      },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, expected)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const result = await res.json()
    assert.ok(!JSON.stringify(result).includes(hidden))
    assert.ok(!JSON.stringify(result).includes(call))
    if (route !== 'monitor') assert.ok(!JSON.stringify(result).includes('invoices.test.js'))
    return result
  }
  async function relay(provider, input) {
    const proc = spawn(process.execPath, [join(dataDir, 'bridge', 'relay.mjs'), provider], {
      stdio: 'pipe',
      env: { HOME: home, USERPROFILE: home },
      timeout: 5000,
    })
    let out = '',
      err = ''
    proc.stdout.on('data', (buf) => {
      out += buf
    })
    proc.stderr.on('data', (buf) => {
      err += buf
    })
    proc.stdin.end(JSON.stringify(input))
    const [code] = await once(proc, 'close')
    assert.equal(code, 0)
    assert.equal(err, '')
    assert.deepEqual(JSON.parse(out), {})
  }
  function checkStorage() {
    for (const file of readdirSync(dataDir).filter((f) => f.startsWith('office.sqlite'))) {
      const bytes = readFileSync(join(dataDir, file))
      for (const marker of ['invoices.test.js', hidden, call]) assert.ok(!bytes.includes(marker))
    }
  }
  return {
    home,
    api,
    relay,
    checkStorage,
    restart: async () => {
      await app.close()
      app = await start()
    },
  }
}

test('installed relay passes transient previews to the selected monitor only, across three providers', async (t) => {
  const { api, relay, checkStorage, restart } = await temporaryOffice(t)
  await api('monitor', { key }, 401, false)
  await api('monitor', { key: 'missing' }, 400)
  const payload = {
    ...tool,
    prompt: hidden,
    tool_input: { command, description: hidden },
    tool_response: hidden,
  }
  await relay('claude', payload)
  await relay('claude', payload)
  const first = await api('monitor', { key })
  assert.equal(first.rows.length, 1)
  assert.equal(first.rows[0].text, command)
  await relay('claude', { ...payload, hook_event_name: 'PostToolUseFailure' })
  await relay('codex', { ...payload, tool_name: 'exec_command', tool_input: { cmd: 'git status' } })
  await relay('gemini', {
    ...payload,
    tool_name: 'run_shell_command',
    hook_event_name: 'BeforeTool',
    tool_input: { command: 'npm run build' },
  })
  assert.equal((await api('monitor', { key })).rows[0].phase, 'error')
  assert.equal((await api('monitor', { key: 'codex:studio:artist' })).rows[0].text, 'git status')
  assert.equal((await api('monitor', { key: 'gemini:studio:studio' })).rows[0].text, 'npm run build')
  assert.equal((await api('snapshot')).agents.length, 3)
  await api('analytics')
  checkStorage()
  await restart()
  assert.deepEqual((await api('monitor', { key })).rows, [])
  checkStorage()
})

test('restarting and rediscovering a local call rebuilds its preview without double counting', async (t) => {
  const { home, api, relay, checkStorage, restart } = await temporaryOffice(t)
  const dir = join(home, '.claude', 'projects', 'example', 'studio', 'subagents')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'agent-artist.jsonl'),
    JSON.stringify({
      type: 'assistant',
      agentId: 'artist',
      sessionId: 'studio',
      timestamp: new Date(Date.now() - 1000).toISOString(),
      message: {
        content: [{ type: 'tool_use', name: 'Bash', id: call, input: { command, description: hidden } }],
      },
    }) + '\n'
  )
  await relay('claude', { ...tool, tool_input: undefined })
  assert.equal((await api('monitor', { key })).rows[0].text, null)
  for (let i = 0; i < 2; i++) {
    if (i) await restart()
    const result = await api('discover', {})
    assert.deepEqual(result.errors, [])
    const { rows } = await api('monitor', { key })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].text, command)
    assert.equal((await api('snapshot')).agents[0].calls, 1)
    checkStorage()
  }
})
