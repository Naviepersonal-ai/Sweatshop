// Native integration check using a disposable App Server and a loopback-only
// Responses fixture. The test controller creates two local root threads. Only
// their returned IDs are eligible for UI actions. No real user profile is used.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { strict as assert } from 'node:assert'
import WebSocket from 'ws'
import { _electron } from 'playwright-core'
import { executable } from '../server/files.mjs'
import { listen } from '../server/collector.mjs'

const codex = executable('codex')
assert.ok(
  codex && process.platform !== 'win32',
  'A local Codex CLI with Unix socket support is required.'
)
const home = realpathSync(mkdtempSync('/tmp/agent-hq-cdx-'))
const env = {
  HOME: home,
  CODEX_HOME: home,
  USERPROFILE: home,
  AGENT_HQ_HOME: join(home, 'office'),
  PATH: process.env.PATH,
  HTTPS_PROXY: 'http://127.0.0.1:1',
  HTTP_PROXY: 'http://127.0.0.1:1',
  NO_PROXY: 'localhost,127.0.0.1',
}
const socket = join(home, 'app-server-control', 'app-server-control.sock')
const pending = new Map()
const seen = []
let controller,
  daemon,
  app,
  seq = 0
const text = 'HQ visible progress marker'
const marker = 'hq-disposable-original-input'
const fixture = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) if (body.length < 2 ** 22) body += chunk
  if (!req.url.includes('/responses')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end('{}')
  }
  const n = seen.length + 1
  const rid = 'resp_hq' + n
  const msg = {
    id: 'msg_hq' + n,
    type: 'message',
    role: 'assistant',
    phase: 'commentary',
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }],
  }
  const emit = (type, fields) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  emit('response.created', { response: { id: rid, status: 'in_progress', output: [] } })
  let published = false
  const publish = () => {
    if (published || res.destroyed || res.writableEnded) return
    published = true
    emit('response.output_item.added', {
      output_index: 0,
      item: { ...msg, content: [], status: 'in_progress' },
    })
    emit('response.output_text.delta', {
      output_index: 0,
      item_id: msg.id,
      content_index: 0,
      delta: text,
    })
    emit('response.output_item.done', { output_index: 0, item: msg })
  }
  const finish = () => {
    if (res.destroyed || res.writableEnded) return
    publish()
    emit('response.completed', { response: { id: rid, status: 'completed', output: [msg] } })
    res.end()
  }
  const messages = (JSON.parse(body).input || [])
    .filter((item) => item.role === 'user')
    .flatMap((item) => item.content || [])
    .map((part) => part.text)
  seen.push({
    finish,
    publish,
    praise: messages.includes('good job'),
    original: messages.includes(marker),
  })
})
async function wait(label, condition, ms = 12000) {
  const end = Date.now() + ms
  do {
    const value = await condition()
    if (value) return value
    await delay(60)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}
function rpc(method, params) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('No response to ' + method)), 10000)
    pending.set(id, (msg) => {
      clearTimeout(timeout)
      pending.delete(id)
      if (msg.error) reject(new Error(method + ' rejected with status ' + msg.error.code))
      else resolve(msg.result)
    })
    controller.send(JSON.stringify({ id, method, params }))
  })
}
async function desktop() {
  const packaged = process.argv[2]
  app = await _electron.launch({
    executablePath: packaged ? resolve(packaged) : createRequire(import.meta.url)('electron'),
    args: packaged ? [] : [resolve('.')],
    env,
    timeout: 18000,
  })
  const page = await app.firstWindow({ timeout: 12000 })
  page.setDefaultTimeout(10000)
  await page.waitForSelector('#stream.on')
  if (await page.locator('#sidebar').isHidden()) await page.keyboard.press('Tab')
  return page
}
try {
  const port = await listen(fixture)
  writeFileSync(
    join(home, 'config.toml'),
    [
      'model_provider = "hqcheck"',
      'model = "local-check"',
      '[model_providers.hqcheck]',
      'name = "HQ local check"',
      'base_url = "http://127.0.0.1:' + port + '/v1"',
      'wire_api = "responses"',
      'request_max_retries = 0',
      'stream_max_retries = 0',
      '[analytics]',
      'enabled = false',
    ].join('\n')
  )
  daemon = spawn(codex, ['app-server', '--listen', 'unix://'], { cwd: home, env, stdio: 'ignore' })
  await wait('temporary socket', () => existsSync(socket))
  controller = new WebSocket('ws+unix://' + socket + ':/', { handshakeTimeout: 4000 })
  controller.on('message', (data) => {
    const msg = JSON.parse(data)
    if (!msg.method && msg.id != null) pending.get(msg.id)?.(msg)
  })
  await once(controller, 'open')
  const init = await rpc('initialize', {
    clientInfo: { name: 'agent_hq_verifier', title: 'Agent HQ test', version: '1.0.0' },
    capabilities: { experimentalApi: true },
  })
  controller.send(JSON.stringify({ method: 'initialized' }))
  console.log('Isolated Codex server', init.userAgent?.match(/\d+\.\d+\.\d+/)?.[0])
  const start = async () => (await rpc('thread/start', { cwd: home, sandbox: 'read-only' })).thread.id
  const first = await start()
  const second = await start()
  assert.notEqual(first, second)
  const run = async (threadId) =>
    rpc('turn/start', { threadId, input: [{ type: 'text', text: marker }] })
  const { turn } = await run(first)
  await wait('local provider', () => seen[0]?.original)
  let page = await desktop()
  const toggleObserver = async (status) => {
    await page.click('header [data-action=setup]')
    await page.click('[data-config=observe]')
    await page.click('#confirm')
    await page.locator('dialog [role=status]').filter({ hasText: status }).waitFor()
    await page.keyboard.press('Escape')
  }
  const snap = () =>
    page.evaluate(async () =>
      (
        await fetch('/api/snapshot', {
          headers: { Authorization: 'Bearer ' + sessionStorage.getItem('hq-session') },
        })
      ).json()
    )
  const worker = async (id) => (await snap()).agents.find((x) => x.id === id)
  const select = async (id) => {
    await page.click('[data-room="codex:' + id + '"]')
    await page.click('.crew[data-worker="codex:' + id + ':' + id + '"]')
  }
  await toggleObserver('Observer enabled')
  const firstReady = await wait('active Codex turn', async () => {
    const a = await worker(first)
    return a?.cap?.send === 'direct' && a
  })
  assert.equal(firstReady.state, 'working')
  assert.equal(firstReady.cap.interrupt, true)
  await select(first)
  console.log('Active Codex turn detected by the desktop observer.')
  seen[0].publish()
  await wait('public commentary from the local fixture', async () => {
    const sample = await rpc('thread/items/list', {
      threadId: first,
      turnId: turn.id,
      limit: 24,
      sortDirection: 'desc',
      deferImages: true,
      deferOutput: { commandExecution: true, mcpToolCall: true },
    })
    return sample.data.some(
      (x) => x.turnId === turn.id && x.item?.phase === 'commentary' && x.item?.text === text
    )
  })
  await page.keyboard.press('k')
  assert.equal(await page.inputValue('#message'), 'good job')
  await page.click('[data-action=send]')
  await page.waitForSelector('#chatLog .from-worker')
  assert.equal(await page.innerText('#chatLog .from-you p'), 'good job')
  assert.ok(!seen.some((x) => x.praise))
  assert.ok(!(await worker(first)).cap.receipt)
  console.log('K and local character chat left the active fixture turn untouched.')
  await page.keyboard.press('v')
  await page.click('[data-pctab=updates]')
  await page.click('[data-action=updates]')
  await page.locator('#updates').filter({ hasText: text }).waitFor()
  assert.ok(!(await page.innerText('#monitor')).includes(marker))
  await page.keyboard.press('Escape')
  console.log('Public commentary visible in the monitor, prompt excluded.')
  seen[0].finish()
  await wait(
    'end of the original unmodified turn',
    async () => (await worker(first))?.state === 'completed'
  )
  assert.ok(!seen.some((x) => x.praise))
  const previous = seen.length
  await run(second)
  await wait('second provider request', () => seen[previous]?.original)
  await wait('second active worker', async () => (await worker(second))?.cap?.send === 'direct')
  await select(second)
  assert.equal((await snap()).rooms.length, 2)
  assert.equal(await page.locator('#rooms [data-room]').count(), 2)
  seen[previous].finish()
  await wait('completion of second thread', async () => (await worker(second))?.state === 'completed')
  const before = await snap()
  assert.equal(before.agents.length, 2)
  assert.ok(before.agents.every((a) => a.seat === 0))
  assert.ok(!JSON.stringify(before).includes(marker) && !JSON.stringify(before).includes(text))
  console.log('Two Codex root sessions in one project had independent tabs and seats.')
  await toggleObserver('Disconnected.')
  await app.close()
  app = null
  page = await desktop()
  assert.equal((await snap()).health.observe, false)
  assert.equal((await snap()).health.observer.connected, false)
  for (const old of before.agents) {
    const a = await worker(old.id)
    assert.ok(a)
    assert.equal(a.key, old.key)
    assert.equal(a.state, old.state)
    assert.equal(a.completed, old.completed)
    assert.equal(a.seat, old.seat)
    assert.ok(old.history.every((h) => a.history.some((e) => e.kind === h.kind && e.at === h.at)))
  }
  console.log('Offline desktop restart preserved both workers and their distinct outcomes.')
  await toggleObserver('Observer enabled')
  await wait('reconnected observer', async () => (await snap()).health.observer.connected)
  if (/\b0\.179\.0\b/.test(init.userAgent || '')) {
    assert.equal((await worker(second)).cap.send, 'codexQueue')
    await select(second)
    await page.keyboard.press('x')
    await page.click('[data-action=send]')
    await page.waitForSelector('#chatLog .from-worker')
    assert.equal(await page.innerText('#chatLog .from-you p'), 'lock the fuck in')
    assert.ok(!(await worker(second)).cap.receipt)
    console.log('X stays in local chat even when the provider offers a real queue.')
  }
} finally {
  await app?.close().catch(() => {})
  controller?.terminate()
  fixture.closeAllConnections()
  fixture.close()
  if (daemon && daemon.exitCode == null && daemon.signalCode == null) {
    const ended = once(daemon, 'exit')
    daemon.kill()
    await Promise.race([ended, delay(1600)])
    if (daemon.exitCode == null && daemon.signalCode == null) daemon.kill('SIGKILL')
  }
  rmSync(home, { force: true, recursive: true, maxRetries: 3 })
}
