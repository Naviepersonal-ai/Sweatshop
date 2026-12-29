// Browser acceptance checks. This uses throwaway broker and provider directories,
// native relay subprocesses, isolated synthetic events and no signed-in agents.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { normalizeHook } from '../server/events.mjs'
import { desks, areas, W, H } from '../web/studio.js'
import { passable, route } from '../web/office2d.js'

assert.ok(
  existsSync('dist/index.html'),
  'Build the app with npm run build before running the browser checks.'
)
const home = mkdtempSync(join(tmpdir(), 'agent-hq-qa-'))
const dataDir = join(home, 'app')
const canary = 'QA_PRIVATE_DO_NOT_STORE'
const sandbox = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  AGENT_HQ_HOME: dataDir,
  CODEX_HOME: join(home, '.codex'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
}
const codexPath = join(home, '.codex', 'hooks.json')
const geminiPath = join(home, '.gemini', 'settings.json')
const claudePath = join(home, '.claude', 'settings.json')
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const failures = []
const writes = []
const stage = (name) => console.log('  ✓ ' + name)
const error = (...parts) => failures.push(parts.join(' '))
class NoProvider {
  start() {
    throw new Error('The QA runner must not attach to Codex.')
  }
  stop() {}
  capability() {
    return { send: false, interrupt: false }
  }
}
let app, browser, page
const start = () => startServer({ home, dataDir, env: {}, Observer: NoProvider })
const snapshot = async () => {
  const response = await fetch(app.origin + '/api/snapshot', {
    headers: { Authorization: 'Bearer ' + app.url.split('#')[1] },
  })
  assert.ok(response.ok)
  const text = await response.text()
  assert.ok(!text.includes(canary), 'The public snapshot included raw hook content.')
  return JSON.parse(text)
}
const root = { session_id: 'qa-root', cwd: join(home, 'fixture', 'Office'), prompt: canary }
const child = { ...root, agent_id: 'qa-worker', agent_type: 'Reviewer' }
async function relay(provider, data, kind) {
  const processHandle = spawn(process.execPath, [join(dataDir, 'bridge', 'relay.mjs'), provider], {
    env: sandbox,
    stdio: 'pipe',
    shell: false,
    timeout: 6000,
  })
  let output = ''
  processHandle.stdout.on('data', (chunk) => {
    output += chunk
  })
  processHandle.stdin.end(JSON.stringify({ ...data, hook_event_name: kind }))
  const [code] = await once(processHandle, 'close')
  assert.equal(code, 0, 'Hook relay failed for ' + provider)
  return JSON.parse(output)
}
async function burst(from, total) {
  const begin = performance.now()
  const { token } = read(join(dataDir, 'bridge', 'endpoint.json'))
  const emit = async (i) => {
    const event = normalizeHook('codex', {
      ...root,
      session_id: 'qa-batch',
      agent_id: 'worker-' + i,
      agent_type: 'Engineer',
      hook_event_name: 'SubagentStart',
      turn_id: 'turn-' + i,
    })
    const res = await fetch(app.origin + '/bridge', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
    })
    assert.ok(res.ok)
    await res.json()
  }
  // No provider processes here. All 10/25/50 worker checks use event metadata.
  for (let i = from; i < total; i += 4) {
    await Promise.all(Array.from({ length: Math.min(4, total - i) }, (_, j) => emit(i + j)))
  }
  if (from === 0) await click('#rooms [data-room="codex:qa-batch"]')
  await count('.crew', total)
  const elapsed = Math.round(performance.now() - begin)
  const batch = (await snapshot()).agents.filter((a) => a.room === 'codex:qa-batch')
  assert.equal(batch.length, total)
  assert.equal(new Set(batch.map((a) => a.seat)).size, total)
  assert.ok(batch.every((a) => a.parent === 'qa-batch'))
  assert.equal(await loc('#summary .meter i').count(), 20)
  let i = 0
  do {
    if (i > 0) await click('#floor [data-action=next]')
    await contains('#summary b', Math.min(20, total - 20 * i) + ' / 20')
  } while (++i < Math.ceil(total / 20))
  while (--i > 0) await click('#floor [data-action=prev]')
  stage(
    total +
      ' workers across ' +
      Math.ceil(total / 20) +
      ' floor(s), ' +
      (total - from) +
      ' new events to visible roster in ' +
      elapsed +
      ' ms'
  )
}
const loc = (selector) => page.locator(selector)
const click = (selector) => loc(selector).first().click()
const press = (key) => page.keyboard.press(key)
const visible = (selector) => loc(selector).first().waitFor({ state: 'visible' })
const hidden = (selector) => loc(selector).first().waitFor({ state: 'hidden' })
const count = (selector, n) =>
  page.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [selector, n])
const contains = (selector, part) =>
  page.waitForFunction(([s, p]) => document.querySelector(s)?.textContent.includes(p), [selector, part])
const body = async () => loc('body').innerText()
// Hold a reply after its operation has completed, then exercise a different
// UI state before the original reply returns.
async function holdReply(path) {
  const ready = Promise.withResolvers(),
    resume = Promise.withResolvers(),
    complete = Promise.withResolvers()
  await page.route(
    '**/api/' + path,
    async (route) => {
      const reply = await route.fetch()
      ready.resolve()
      await resume.promise
      await route.fulfill({ response: reply })
      complete.resolve()
    },
    { times: 1 }
  )
  return {
    ready: ready.promise,
    async release() {
      resume.resolve()
      await complete.promise
      await page.waitForTimeout(120)
    },
  }
}
async function officeClick({ x, y }) {
  // The camera eases back from a worker's monitor. Wait for the transform
  // used below instead of racing that animation after a sidebar resize.
  await page.waitForFunction(
    ([w, h]) => {
      const canvas = document.querySelector('#studio')
      // A resize observer may not yet have applied the new sidebar width.
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      if (
        canvas.width !== Math.round(canvas.clientWidth * dpr) ||
        canvas.height !== Math.round(canvas.clientHeight * dpr)
      )
        return false
      const { a, e, f } = canvas.getContext('2d').getTransform()
      const fit = Math.min(canvas.width / w, canvas.height / h)
      return (
        Math.abs(a - fit) * w < 5 &&
        Math.abs(e - (canvas.width - fit * w) / 2) < 5 &&
        Math.abs(f - (canvas.height - fit * h) / 2) < 5
      )
    },
    [W, H]
  )
  const bounds = await loc('#studio').boundingBox()
  const scale = Math.min(bounds.width / W, bounds.height / H)
  await page.mouse.click(
    bounds.x + bounds.width / 2 + (x - W / 2) * scale,
    bounds.y + bounds.height / 2 + (y - H / 2) * scale
  )
}
async function load() {
  await page.goto(app.url, { waitUntil: 'domcontentloaded' })
  await visible('#stream.on')
  assert.equal(page.url(), app.origin + '/')
}
async function routing() {
  assert.equal(desks.length, 20)
  const spawn = { x: 596, y: 681 }
  for (const d of desks) {
    assert.equal(passable(d.x, d.y), false)
    const path = route(spawn, { x: d.x, y: d.y + 72 })
    assert.ok(path.every((p) => passable(p.x, p.y)))
    // The lobby spawn already stands within range of the south middle desk.
    const last = path.at(-1) || spawn
    assert.ok(Math.hypot(last.x - d.x, last.y - d.y) < 92)
  }
  stage('All 20 2D desks reachable with collision-free paths')
}
async function demoChecks() {
  await visible('#welcome')
  await count('.crew', 0)
  assert.equal((await snapshot()).agents.length, 0)
  await click('#modes [data-mode=demo]')
  await visible('#modeNotice')
  await count('#rooms [data-room]', 5)
  await loc('#projects').selectOption({ label: 'Orbital' })
  await count('#rooms [data-room]', 2)
  await click('#rooms [data-room="claude:a1"]')
  await count('#rooms [data-room]', 2)
  assert.equal(await loc('#projects').inputValue(), 'Orbital')
  await loc('#projects').selectOption('')
  await click('#rooms [data-room="codex:c1"]')
  await loc('#search').fill('Luna')
  await count('.crew', 1)
  await loc('#search').fill('no such person')
  await count('.crew', 0)
  await click('[data-action=clear]')
  await loc('#filter').selectOption('approval')
  await count('.crew', 2)
  await loc('#filter').selectOption('')
  await count('.crew', 16)
  await press('Tab')
  await hidden('#sidebar')
  await press('Tab')
  await visible('#sidebar')
  await click('#theme')
  assert.ok(await loc('html').evaluate((el) => el.classList.contains('light')))
  await click('#theme')
  for (const area of areas) {
    await officeClick(area)
    await visible('#modal .modal-head')
    await press('Escape')
    await hidden('#modal')
  }
  stage('Demo labels, project filter, session tabs, roster, theme and four office rooms')
  await officeClick({ x: desks[2].x, y: desks[2].y - 30 })
  await contains('#monitor h2', 'Felix')
  await click('#monitor [data-action=pcNext]')
  await contains('#monitor h2', 'Rae')
  await click('#monitor [data-pctab=events]')
  await visible('#pcEvents .event')
  await click('#monitor [data-action=pcSize]')
  await visible('#monitor.pc-big')
  await press('Escape')
  await press('Escape')
  await page.waitForTimeout(650)
  stage('Direct screen clicks, neighboring desks, monitor size and event history')
  await officeClick({ x: desks[12].x, y: desks[12].y + 72 })
  await contains('#hint', 'Zoe')
  await visible('#hint')
  await press('e')
  await contains('#facts h2', 'Zoe')
  await press('Escape')
  await page.keyboard.down('Shift')
  await page.keyboard.down('a')
  try {
    await contains('#hint', 'Tara')
  } finally {
    await page.keyboard.up('a')
    await page.keyboard.up('Shift')
  }
  await press('e')
  await contains('#facts h2', 'Tara')
  await press('Escape')
  await officeClick(desks[0])
  await contains('#facts h2', 'Atlas')
  await press('Tab')
  await hidden('#sidebar')
  await contains('#hint', 'Tara')
  await press('v')
  await contains('#monitor h2', 'Tara')
  await press('Escape')
  await press('x')
  await visible('#sidebar')
  await contains('#facts h2', 'Tara')
  await officeClick(desks[0])
  await contains('#facts h2', 'Atlas')
  stage('Hidden crew panel targets the nearby worker and the visible panel targets its selection')
  await press('k')
  assert.equal(await loc('#message').inputValue(), 'good job')
  await press('x')
  assert.equal(await loc('#message').inputValue(), 'lock the fuck in')
  await press('Shift+q')
  assert.ok((await loc('#message').inputValue()).length > 20)
  await loc('#message').fill('')
  const typed = 'wasd kxq fev'
  await loc('#message').pressSequentially(typed)
  assert.equal(await loc('#message').inputValue(), typed)
  await hidden('#monitor')
  await visible('[data-view="2d"].active')
  await click('[data-action=send]')
  await click('#modes [data-mode=live]')
  assert.ok(!(await body()).includes(typed), 'Demo toast appeared over the live office')
  await click('#modes [data-mode=demo]')
  await click('.crew')
  await press('v')
  await contains('#monitor h2', 'Atlas')
  await visible('#monitor')
  await press('Escape')
  await hidden('#monitor')
  await click('[data-action=interrupt]')
  await click('#confirm')
  await contains('#facts .state', 'Stopped')
  await press('Escape')
  assert.equal((await snapshot()).agents.length, 0)
  assert.equal(writes.length, 0, 'A demo action wrote to the live service')
  stage('Click-to-walk, sprint, E/V/K/X/Shift+Q, input focus, monitor, interrupt and demo isolation')
  await click('[data-view=iso]')
  await page.waitForFunction(() => Boolean(document.querySelector('#studio').getContext('webgl2')))
  await visible('[data-view=iso].active')
  await page.mouse.move(580, 330)
  await page.mouse.wheel(0, -80)
  await click('[data-action=reset]')
  await press('f')
  await visible('[data-view=first].active')
  await page.mouse.move(480, 440)
  await page.mouse.down()
  await page.mouse.move(580, 460, { steps: 4 })
  await page.mouse.up()
  await press('f')
  await visible('[data-view=iso].active')
  await click('[data-view="2d"]')
  await visible('[data-view="2d"].active')
  await page.setViewportSize({ width: 1024, height: 700 })
  assert.ok(await loc('body').evaluate((el) => el.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1440, height: 900 })
  await click('#modes [data-mode=live]')
  await hidden('#modeNotice')
  await visible('#welcome')
  await count('.crew', 0)
  assert.ok(!(await body()).includes('Atlas'))
  stage('WebGL, overview, first person, mouse drag, zoom, resize and 2D return')
}

async function wizardChecks() {
  mkdirSync(join(home, '.claude'))
  const existing = {
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'do-not-touch' }] }] },
    env: { private: canary },
  }
  writeFileSync(claudePath, JSON.stringify(existing))
  await click('header [data-action=setup]')
  const preview = await holdReply('preview')
  await click('[data-config=install]')
  await preview.ready
  await click('[data-provider=claude]')
  await visible('[data-provider=claude].active')
  await preview.release()
  await count('#apply', 0)
  await contains('#dialogBody', claudePath)
  const probe = await holdReply('probe')
  await click('[data-config=probe]')
  await probe.ready
  await click('[data-provider=gemini]')
  await visible('[data-provider=gemini].active')
  await probe.release()
  await contains('#dialogBody', geminiPath)
  await count('#dialogBody [role=status]', 0)
  stage('Late configuration previews and probe results stay with their original provider')
  for (const [provider, path] of [
    ['codex', codexPath],
    ['claude', claudePath],
    ['gemini', geminiPath],
  ]) {
    await click('[data-provider=' + provider + ']')
    await visible('[data-provider=' + provider + '].active')
    await click('[data-config=install]')
    await visible('#apply')
    assert.ok((await loc('#dialogBody').innerText()).includes(path))
    assert.ok(!(await loc('#dialogBody').innerText()).includes(canary))
    if (provider === 'claude') assert.deepEqual(read(path), existing)
    else assert.equal(existsSync(path), false)
    await click('#apply')
    await visible('[data-config=remove]')
    assert.ok(
      read(path).hooks.SessionStart.some((g) => g.hooks.some((h) => h.command.includes('relay.mjs')))
    )
    await click('[data-config=probe]')
    await contains('#dialogBody', 'Relay reached')
  }
  await click('[data-config=telemetry]')
  await visible('#apply')
  await click('#apply')
  await visible('[data-config=unmonitor]')
  const { telemetry } = read(geminiPath)
  assert.equal(telemetry.logPrompts, false)
  assert.equal(new URL(telemetry.otlpEndpoint).hostname, '127.0.0.1')
  await press('Escape')
  await count('.crew', 0)
  stage('Setup previews, preservation, approval and actual relay probes for three providers')
}
async function checkLocalReply(provider, data, kind) {
  const message = canary + '-' + provider
  await loc('#message').fill(message)
  await click('[data-action=send]')
  await contains('#chatLog .from-you', message)
  await visible('#chatLog .from-worker')
  await hidden('dialog[open]')
  assert.deepEqual(await relay(provider, data, kind), {}, 'Local chat must not attach context to a hook')
  await click('[data-action=chatSize]')
}
async function geminiAgent(kind) {
  const attributes = (fields) =>
    Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }))
  const record = {
    body: { stringValue: canary },
    timeUnixNano: String(Date.now()) + '000000',
    attributes: attributes({
      'event.name': 'gemini_cli.agent.' + kind,
      agent_id: 'qa-otlp',
      agent_name: 'generalist',
      terminate_reason: 'GOAL',
    }),
  }
  const service = 'gemini-cli'
  const resourceLogs = [
    {
      resource: { attributes: attributes({ 'service.name': service, 'session.id': root.session_id }) },
      scopeLogs: [{ scope: { name: service }, logRecords: [record] }],
    },
  ]
  const { telemetry } = read(geminiPath)
  const response = await fetch(telemetry.otlpEndpoint + '/v1/logs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resourceLogs }),
  })
  assert.ok(response.ok)
  await response.json()
}
async function liveChecks() {
  for (const provider of ['codex', 'claude', 'gemini']) {
    await relay(provider, root, 'SessionStart')
    if (provider === 'gemini') await geminiAgent('start')
    else await relay(provider, child, 'SubagentStart')
  }
  for (const provider of ['codex', 'claude'])
    await relay(provider, { ...root, session_id: 'other' }, 'SessionStart')
  await count('#rooms [data-room]', 5)
  assert.equal((await snapshot()).agents.length, 8)
  await hidden('#welcome')
  await click('[data-room="gemini:qa-root"]')
  await count('.crew', 2)
  await click('#roster [data-worker="gemini:qa-root:qa-otlp"]')
  await contains('#facts .state', 'Working')
  await contains('.chat-note', 'Never sent to agents')
  await geminiAgent('finish')
  await contains('#facts .state', 'Completed')
  await press('Escape')
  await click('#roster [data-worker="gemini:qa-root:qa-root"]')
  await checkLocalReply('gemini', root, 'BeforeAgent')
  await press('Escape')
  await click('[data-room="claude:qa-root"]')
  await click('#roster [data-worker="claude:qa-root:qa-worker"]')
  await relay('claude', { ...child, tool_name: 'Write' }, 'PreToolUse')
  await contains('#facts .state', 'Editing files')
  await press('v')
  await relay('claude', { ...child, tool_name: 'Bash' }, 'PermissionRequest')
  await contains('#monitor .state', 'Waiting for approval')
  await press('Escape')
  await checkLocalReply('claude', { ...child, tool_name: 'Bash' }, 'PostToolUse')
  await press('Escape')
  await click('[data-room="codex:qa-root"]')
  await click('#roster [data-worker="codex:qa-root:qa-root"]')
  await click('#facts details summary')
  await relay('codex', root, 'UserPromptSubmit')
  await contains('#facts .state', 'Working')
  assert.ok(
    await loc('#facts details').evaluate((el) => el.open),
    'Live update collapsed the child list'
  )
  await press('Escape')
  await click('#roster [data-worker="codex:qa-root:qa-worker"]')
  const tool = {
    ...child,
    tool_name: 'Bash',
    tool_input: { command: 'npm test ' + canary },
    tool_use_id: 'qa-tool',
  }
  await relay('codex', tool, 'PreToolUse')
  await contains('#facts .state', 'Testing')
  stage('Distinct same-provider sessions, Claude tool states, Gemini agent runs and Codex tool activity')
  await press('k')
  await click('[data-action=send]')
  await contains('#chatLog .from-you', 'good job')
  await visible('#chatLog .from-worker')
  await press('x')
  await click('[data-action=send]')
  await count('#chatLog .from-worker', 2)
  await loc('#message').fill('New draft')
  for (const provider of ['claude', 'codex'])
    assert.deepEqual(await relay(provider, tool, 'PostToolUse'), {})
  assert.deepEqual(await relay('codex', { ...tool, session_id: 'other' }, 'PostToolUse'), {})
  await contains('#facts .state', 'Working')
  assert.equal(await loc('#message').inputValue(), 'New draft')
  assert.equal(writes.filter((p) => p === '/api/action').length, 0)
  await click('[data-action=clearChat]')
  await count('#chatLog .from-worker', 0)
  await click('[data-action=chatSize]')
  stage('Local chat stays isolated from live hooks, clipboard and agent controls')
  await relay('codex', child, 'SubagentStop')
  await contains('#facts .state', 'Completed')
  await contains('.chat-note', 'Never sent to agents')
  await click('[data-action=edit]')
  await loc('input[name=name]').fill('QA Finch')
  await loc('input[name=department]').fill('QA Studio')
  await loc('select[name=look]').selectOption('5')
  await loc('select[name=seat]').selectOption('0')
  await click('#saveWorker')
  await contains('#facts h2', 'QA Finch')
  await press('Escape')
  await contains('.crew[data-worker="codex:qa-root:qa-worker"] b', 'QA Finch')
  await click('#modes [data-mode=demo]')
  await visible('#modeNotice')
  assert.ok(!(await body()).includes('QA Finch'))
  await click('#modes [data-mode=live]')
  await click('#rooms [data-room="codex:qa-root"]')
  await contains('.crew[data-worker="codex:qa-root:qa-worker"] b', 'QA Finch')
  assert.ok(!(await body()).includes('Atlas'))
  stage('Local chat, exact worker targeting, edit and seat swap')
}
async function restartChecks() {
  const before = await snapshot()
  await app.close()
  await visible('#stream.off')
  assert.deepEqual(await relay('claude', root, 'SessionStart'), {})
  for (const name of readdirSync(dataDir).filter((name) => name.startsWith('office.sqlite'))) {
    assert.ok(!readFileSync(join(dataDir, name)).includes(canary), 'Raw content in SQLite')
  }
  app = await start()
  await load()
  await visible('#rooms [data-room="codex:qa-batch"]')
  await click('#rooms [data-room="codex:qa-root"]')
  await contains('.crew[data-worker="codex:qa-root:qa-worker"] b', 'QA Finch')
  const after = await snapshot()
  assert.equal(after.agents.length, before.agents.length)
  assert.equal(after.rooms.length, before.rooms.length)
  const worker = after.agents.find((a) => a.name === 'QA Finch')
  assert.deepEqual(
    [worker.look, worker.seat, worker.department, worker.completed],
    [5, 0, 'QA Studio', 1]
  )
  assert.ok(worker.history.some((item) => item.state === 'testing'))
  assert.ok(after.agents.every((a) => a.cap.send === 'copy'))
  await click('header [data-action=setup]')
  for (const provider of ['gemini', 'claude', 'codex']) {
    await click('[data-provider=' + provider + ']')
    await visible('[data-provider=' + provider + '].active')
    await click('[data-config=remove]')
    await click('#apply')
    await contains('#dialogBody', 'Removed.')
  }
  assert.equal(existsSync(codexPath), false)
  assert.equal(existsSync(geminiPath), false)
  assert.equal(read(claudePath).hooks.SessionStart[0].hooks[0].command, 'do-not-touch')
  assert.equal(read(claudePath).hooks.SessionStart.length, 1)
  assert.ok(readdirSync(join(home, '.claude')).some((name) => name.endsWith('.bak')))
  stage('Disconnected relay, cold restart with original assignments and history, safe uninstall')
}
try {
  await routing()
  app = await start()
  browser = await chromium.launch({
    channel: process.env.HQ_BROWSER || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => error('Uncaught browser error', e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/ERR_CONNECTION_REFUSED/.test(msg.text()))
      error('Console', msg.text().slice(0, 120))
  })
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (req.method() === 'POST' && url.pathname !== '/api/discover') writes.push(url.pathname)
    if (url.protocol !== 'data:' && url.hostname !== '127.0.0.1')
      error('Unexpected network request', url.hostname)
  })
  await load()
  await demoChecks()
  await wizardChecks()
  await liveChecks()
  await burst(0, 10)
  await burst(10, 25)
  await burst(25, 50)
  await restartChecks()
  assert.deepEqual(failures, [])
  stage('No unexpected browser errors or external browser requests')
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true })
}
