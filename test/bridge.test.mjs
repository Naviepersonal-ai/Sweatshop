import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { startServer } from '../server/index.mjs'

async function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), 'hq-integration-'))
  const dataDir = join(home, 'data')
  const start = async () => startServer({ dataDir, home, env: {} })
  let app = await start()
  t.after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const url = () => app.origin
  const headers = () => ({
    authorization: 'Bearer ' + app.url.split('#')[1],
    'content-type': 'application/json',
  })
  const call = async (path, body, expect = 200) => {
    const res = await fetch(url() + '/api/' + path, {
      headers: headers(),
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    })
    const result = await res.json()
    assert.equal(res.status, expect, JSON.stringify(result).slice(0, 180))
    return result
  }
  const relay = async (provider, data) => {
    const child = spawn(process.execPath, [join(dataDir, 'bridge', 'relay.mjs'), provider], {
      stdio: 'pipe',
    })
    let out = ''
    child.stdout.on('data', (buf) => (out += buf))
    child.stdin.end(JSON.stringify(data))
    const [code] = await once(child, 'close')
    assert.equal(code, 0)
    return JSON.parse(out)
  }
  return {
    call,
    relay,
    url,
    headers,
    home,
    dataDir,
    restart: async () => {
      await app.close()
      app = await start()
    },
    close: () => app.close(),
  }
}
test('real relay process → HTTP → SQLite → SSE and restart, with no raw prompt content', async (t) => {
  const { call, relay, headers, url, restart, dataDir, close } = await isolated(t)
  const stream = await fetch(url() + '/api/events', { headers: headers() })
  const reader = stream.body.getReader()
  const read = async () => new TextDecoder().decode((await reader.read()).value)
  assert.match(await read(), /event: change/)
  const base = {
    session_id: 'first',
    cwd: '/private/DO-NOT-SAVE/office',
    prompt: 'DO-NOT-SAVE',
    last_assistant_message: 'DO-NOT-SAVE',
  }
  await relay('codex', { ...base, hook_event_name: 'SessionStart' })
  assert.match(await read(), /event: change/)
  await reader.cancel()
  for (const provider of ['claude', 'gemini'])
    await relay(provider, { ...base, hook_event_name: 'SessionStart' })
  await relay('codex', { ...base, session_id: 'second', hook_event_name: 'SessionStart' })
  const child = { ...base, agent_id: 'worker', agent_type: 'Explorer', turn_id: 't1' }
  await relay('codex', { ...child, hook_event_name: 'SubagentStart' })
  await relay('codex', {
    ...child,
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'npm test DO-NOT-SAVE' },
  })
  const snap = await call('snapshot')
  assert.equal(snap.rooms.length, 4)
  assert.equal(snap.agents.length, 5)
  assert.ok(!JSON.stringify(snap).includes('DO-NOT-SAVE'))
  const worker = snap.agents.find((a) => a.id === 'worker')
  assert.equal(worker.state, 'testing')
  assert.equal(worker.parent, 'first')
  assert.equal(worker.cap.send, 'hook')
  const action = { key: worker.key, via: 'hook', text: 'DO-NOT-SAVE', action: 'send' }
  await call('action', action, 400)
  assert.equal((await call('action', { ...action, confirmed: true })).state, 'queued')
  await call('action', { ...action, confirmed: true }, 400)
  assert.deepEqual(await relay('claude', { ...base, hook_event_name: 'UserPromptSubmit' }), {})
  const next = await relay('codex', {
    ...child,
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_use_id: 'use1',
  })
  assert.match(next.hookSpecificOutput.additionalContext, /DO-NOT-SAVE/)
  assert.equal(next.hookSpecificOutput.hookEventName, 'PostToolUse')
  assert.deepEqual(
    await relay('codex', {
      ...child,
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_use_id: 'use2',
    }),
    {}
  )
  await relay('codex', { ...child, hook_event_name: 'SubagentStop' })
  await call('customize', { key: worker.key, patch: { name: 'Atlas', seat: 18, color: '#abc123' } })
  await restart()
  const later = (await call('snapshot')).agents.find((a) => a.id === 'worker')
  assert.equal(later.state, 'completed')
  assert.equal(later.name, 'Atlas')
  assert.equal(later.seat, 18)
  assert.equal(later.cap.send, 'copy')
  assert.equal(later.completed, 1)
  assert.equal((await call('analytics')).completed, 1)
  assert.deepEqual((await call('retention', { days: 30, confirmed: true })).agents, 0)
  await close()
  for (const file of readdirSync(dataDir).filter((f) => f.startsWith('office.')))
    assert.ok(!readFileSync(join(dataDir, file)).includes('DO-NOT-SAVE'))
  assert.deepEqual(await relay('codex', { ...base, hook_event_name: 'SessionStart' }), {})
})
test('installer previews, rejects stale changes and removes only owned hooks', async (t) => {
  const { call, home } = await isolated(t)
  mkdirSync(join(home, '.claude'))
  const file = join(home, '.claude', 'settings.json')
  const existing = {
    env: { private: 'DO-NOT-EXPOSE' },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'user-check' }] }] },
  }
  const initial = JSON.stringify(existing)
  writeFileSync(file, initial)
  const preview = async (provider, action) => call('preview', { provider, action })
  const apply = async (p, expected = 200) => call('apply', { confirmed: true, id: p.id }, expected)
  const first = await preview('claude', 'install')
  assert.ok(!JSON.stringify(first).includes('DO-NOT-EXPOSE'))
  assert.equal(readFileSync(file, 'utf8'), initial)
  writeFileSync(file, initial + '\n')
  await apply(first, 400)
  const p = await preview('claude', 'install')
  await call('apply', { id: p.id }, 400)
  const { backup } = await apply(p)
  assert.equal(readFileSync(backup, 'utf8'), initial + '\n')
  await apply(await preview('claude', 'install'))
  assert.equal(JSON.parse(readFileSync(file)).hooks.Stop.length, 2)
  await apply(await preview('claude', 'remove'))
  assert.deepEqual(JSON.parse(readFileSync(file)), existing)
  for (const provider of ['codex', 'claude', 'gemini'])
    assert.equal((await call('probe', { provider })).ok, true)
  for (const provider of ['codex', 'gemini']) {
    const plan = await preview(provider, 'install')
    await apply(plan)
    assert.ok(existsSync(plan.path))
    if (provider === 'gemini') {
      await apply(await preview(provider, 'telemetry'))
      const { telemetry } = JSON.parse(readFileSync(plan.path))
      assert.equal(telemetry.logPrompts, false)
      const r = await fetch(telemetry.otlpEndpoint + '/v1/logs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      assert.equal(r.status, 200)
      await apply(await preview(provider, 'unmonitor'))
    }
    await apply(await preview(provider, 'remove'))
    assert.ok(!existsSync(plan.path))
  }
  writeFileSync(file, '{ broken')
  await call('preview', { provider: 'claude', action: 'install' }, 400)
  assert.equal(readFileSync(file, 'utf8'), '{ broken')
})
test('local access boundaries, invalid requests and command allowlist', async (t) => {
  const { call, url, headers } = await isolated(t)
  assert.equal((await fetch(url() + '/api/snapshot')).status, 401)
  assert.equal(
    (await fetch(url() + '/api/snapshot', { headers: { ...headers(), origin: 'https://example.org' } }))
      .status,
    403
  )
  assert.equal(
    (await fetch(url() + '/bridge', { method: 'POST', headers: headers(), body: '{}' })).status,
    401
  )
  assert.equal((await fetch(url() + '/server/index.mjs')).status, 404)
  await call('preview', { provider: '../codex', action: 'install' }, 400)
  await call('observe', { enabled: true }, 400)
  await call('action', { key: 'fake', action: 'execute', confirmed: true }, 400)
  await call('retention', { days: 0, confirmed: true }, 400)
})

test('a project-specific observer cannot expand its scope silently across launches', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'hq-scope-'))
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }))
  const prefs = join(home, 'preferences.json')
  const project = join(home, 'one')
  const observerScope = createHash('sha256').update(project).digest('hex')
  for (const [folder, expected] of [
    [project, true],
    [join(home, 'two'), false],
    [undefined, false],
  ]) {
    writeFileSync(prefs, JSON.stringify({ observe: true, observerScope }))
    let started = false
    class Observer {
      start() {
        started = true
      }
      stop() {}
    }
    const app = await startServer({
      dataDir: home,
      home,
      env: { AGENT_HQ_OBSERVER_PROJECT: folder },
      Observer,
    })
    try {
      const response = await fetch(app.origin + '/api/snapshot', {
        headers: { Authorization: 'Bearer ' + app.url.split('#')[1] },
      })
      assert.equal((await response.json()).health.observe, expected)
      assert.equal(started, expected)
      assert.equal(JSON.parse(readFileSync(prefs)).observe, expected)
      assert.ok(!readFileSync(prefs, 'utf8').includes(home))
    } finally {
      await app.close()
    }
  }
})
