// Exercise the actual Gemini CLI core event classes, SDK and OTLP exporter.
// This is a local compatibility fixture. No CLI login, trust decision, model
// requests, project hooks or real agents are involved.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { startServer } from '../server/index.mjs'
import { HOOK_NAMES } from '../server/events.mjs'

const root = resolve('.local/sdk/node_modules/@google/gemini-cli-core')
const load = (file) => import(pathToFileURL(join(root, 'dist/src', file + '.js')))
const release = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
assert.equal(release, '0.74.1')
const home = mkdtempSync(join(tmpdir(), 'hq-gemini-sdk-'))
const dataDir = join(home, 'hq')
const cwd = join(home, 'Fixture')
mkdirSync(cwd)
const original = process.cwd()
const activePath = process.env.PATH
for (const key of Object.keys(process.env)) delete process.env[key]
Object.assign(process.env, {
  HOME: home,
  USERPROFILE: home,
  PATH: activePath,
  NO_PROXY: '127.0.0.1,localhost',
  HTTPS_PROXY: 'http://127.0.0.1:1',
  HTTP_PROXY: 'http://127.0.0.1:1',
})
process.chdir(cwd)
let app, config, sdk
const call = async (path, body) => {
  const reply = await fetch(app.origin + '/api/' + path, {
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.url.split('#')[1] },
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
  })
  assert.ok(reply.ok, 'Local request failed for ' + path)
  return reply.json()
}
const session = randomUUID(),
  id = randomUUID(),
  marker = 'HQ-SDK-PRIVATE-TEST'
const relay = async (kind, props = {}) => {
  const proc = spawn(process.execPath, [join(dataDir, 'bridge', 'relay.mjs'), 'gemini'], {
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 4500,
  })
  let output = ''
  proc.stdout.on('data', (buf) => (output += buf))
  proc.stdin.end(
    JSON.stringify({
      cwd,
      session_id: session,
      timestamp: new Date().toISOString(),
      hook_event_name: kind,
      ...props,
    })
  )
  const [exit] = await once(proc, 'close')
  assert.equal(exit, 0)
  return JSON.parse(output)
}
try {
  app = await startServer({ home, dataDir, env: {} })
  const settings = join(home, '.gemini', 'settings.json')
  for (const action of ['install', 'telemetry']) {
    const plan = await call('preview', { provider: 'gemini', action })
    assert.equal(plan.path, settings)
    await call('apply', { id: plan.id, confirmed: true })
  }
  const { hooks, telemetry } = JSON.parse(readFileSync(settings, 'utf8'))
  assert.equal(telemetry.target, 'local')
  assert.equal(new URL(telemetry.otlpEndpoint).hostname, '127.0.0.1')
  assert.equal(telemetry.logPrompts, false)
  assert.equal(telemetry.traces, false)
  const { Config } = await load('config/config')
  const { HookEventName, createHookOutput } = await load('hooks/types')
  const { AgentStartEvent, AgentFinishEvent } = await load('telemetry/types')
  const { logAgentStart, logAgentFinish } = await load('telemetry/loggers')
  sdk = await load('telemetry/sdk')
  config = new Config({
    sessionId: session,
    cwd,
    targetDir: cwd,
    debugMode: false,
    telemetry,
    usageStatisticsEnabled: false,
  })
  await sdk.initializeTelemetry(config)
  assert.ok(sdk.isTelemetrySdkInitialized())
  for (const name of HOOK_NAMES.gemini) {
    assert.equal(HookEventName[name], name)
    assert.equal(hooks[name][0].hooks[0].type, 'command')
  }
  await relay('SessionStart')
  const lead = (await call('snapshot')).agents.find((a) => a.id === session)
  assert.equal(lead.cap.send, 'hook')
  const result = await call('action', {
    key: lead.key,
    action: 'send',
    via: 'hook',
    text: marker,
    confirmed: true,
  })
  assert.equal(result.state, 'queued')
  const payload = await relay('BeforeAgent', { prompt: marker })
  const context = createHookOutput(HookEventName.BeforeAgent, payload)
  assert.ok(context.getAdditionalContext().endsWith(marker))
  assert.equal(context.shouldStopExecution(), false)
  assert.equal(context.isBlockingDecision(), false)
  console.log(
    'Gemini CLI core',
    release,
    'recognized all hook names and decoded additional context from the HQ relay.'
  )
  const agent = 'codebase_investigator'
  const check = async (state) => {
    await sdk.flushTelemetry(config)
    const snapshot = await call('snapshot')
    assert.doesNotMatch(JSON.stringify(snapshot), /HQ-SDK-PRIVATE-TEST/)
    const child = snapshot.agents.find((a) => a.id === id)
    assert.ok(child, 'Missing Gemini SDK lifecycle event')
    assert.equal(child.parent, session)
    assert.equal(child.role, agent)
    assert.equal(child.room, lead.room)
    assert.notEqual(child.seat, lead.seat)
    assert.equal(child.state, state)
    assert.equal(child.cap.send, 'copy')
    return child
  }
  logAgentStart(config, new AgentStartEvent(id, agent))
  await check('working')
  logAgentFinish(config, new AgentFinishEvent(id, agent, 1200, 1, 'GOAL'))
  const final = await check('completed')
  assert.equal(final.completed, 1)
  assert.equal(final.history.length, 2)
  console.log(
    'Gemini agent start and finish reached a separate child seat via the real SDK and HTTP exporter.'
  )
  await sdk.shutdownTelemetry(config)
  sdk = null
  await app.close()
  app = await startServer({ home, dataDir, env: {} })
  const restored = (await call('snapshot')).agents.find((a) => a.id === id)
  assert.deepEqual(restored.history, final.history)
  assert.equal(restored.seat, final.seat)
  const remove = await call('preview', { provider: 'gemini', action: 'remove' })
  await call('apply', { id: remove.id, confirmed: true })
  assert.equal((await call('snapshot')).health.collector, false)
  console.log('History and seat survived restart. Removing temporary hooks disabled collection.')
} finally {
  if (sdk && config) await sdk.shutdownTelemetry(config)
  await app?.close()
  process.chdir(original)
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
