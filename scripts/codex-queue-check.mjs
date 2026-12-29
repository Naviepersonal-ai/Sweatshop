// API compatibility check only. No existing profile, model service, or agent is used.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { executable } from '../server/files.mjs'
import { Setup } from '../server/setup.mjs'
import { HOOK_NAMES } from '../server/events.mjs'
import assert from 'node:assert/strict'

const codex = executable('codex')
assert.ok(codex, 'Codex CLI is required for this optional compatibility check.')
const home = mkdtempSync(join(tmpdir(), 'agent-hq-protocol-'))
const setup = new Setup({ home, dataDir: join(home, 'hq'), env: { CODEX_HOME: home } })
setup.publish({ port: 1, token: 'unused' })
setup.apply(setup.preview('codex', 'install').id)
writeFileSync(
  join(home, 'config.toml'),
  [
    'model_provider = "hqcheck"',
    'model = "local-check"',
    '[model_providers.hqcheck]',
    'name = "Local check"',
    'base_url = "http://127.0.0.1:1/v1"',
    'wire_api = "responses"',
    'request_max_retries = 0',
    'stream_max_retries = 0',
    '[analytics]',
    'enabled = false',
  ].join('\n')
)
const proc = spawn(codex, ['app-server', '--stdio'], {
  cwd: home,
  env: { HOME: home, CODEX_HOME: home, PATH: process.env.PATH },
  stdio: ['pipe', 'pipe', 'pipe'],
})
const pending = new Map()
let i = 0
proc.stderr.resume()
const messages = createInterface({ input: proc.stdout })
messages.on('line', (line) => {
  const msg = JSON.parse(line)
  if (!msg.method && msg.id != null) pending.get(msg.id)?.(msg)
})
const write = (obj) => proc.stdin.write(JSON.stringify(obj) + '\n')
function request(method, params) {
  return new Promise((ok, fail) => {
    const id = ++i
    const timeout = setTimeout(() => fail(new Error('No response for ' + method)), 12000)
    pending.set(id, (msg) => {
      pending.delete(id)
      clearTimeout(timeout)
      if (msg.error)
        fail(
          new Error(
            method +
              ' rejected ' +
              String(msg.error.message).replaceAll(home, '[test folder]').slice(0, 175)
          )
        )
      else ok(msg.result)
    })
    write({ method, id, params })
  })
}
try {
  const init = await request('initialize', {
    clientInfo: { name: 'agent_hq', title: 'Agent HQ', version: '1.0.0' },
    capabilities: { experimentalApi: true },
  })
  console.log('Protocol initialized', init.userAgent?.match(/\d+\.\d+\.\d+/)?.[0])
  write({ method: 'initialized' })
  const hooks = await request('hooks/list', { cwds: [home] })
  const recognized = hooks.data[0].hooks
  assert.equal(hooks.data[0].errors.length, 0)
  assert.equal(recognized.length, HOOK_NAMES.codex.length)
  console.log(
    'Generated hooks recognized',
    recognized.length,
    'Trust statuses',
    Array.from(new Set(recognized.map((h) => h.trustStatus)))
  )
  const { thread } = await request('thread/start', { cwd: home, sandbox: 'read-only' })
  const id = randomUUID()
  const result = await request('thread/queue/add', {
    threadId: thread.id,
    clientUserMessageId: id,
    input: [{ type: 'text', text: 'Local protocol check' }],
  })
  assert.equal(result.queuedSubmission.clientUserMessageId, id)
  assert.ok(result.queuedSubmission.id)
  console.log('Disposable queue accepted and returned matching submission ID.')
} finally {
  messages.close()
  proc.stdin.end()
  if (proc.exitCode == null && proc.signalCode == null) {
    const ended = once(proc, 'exit')
    proc.kill()
    await ended
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
