// Exercise the live monitor with throwaway recordings. No real provider or model is contacted.
import assert from 'node:assert/strict'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatsop-monitor-'))
const dataDir = join(home, 'app')
const team = join(home, '.claude', 'projects', 'studio', 'team', 'subagents', 'workflows', 'round')
const log = (id) => join(team, 'agent-' + id + '.jsonl')
const timestamp = (age) => new Date(Date.now() - age).toISOString()
const append = (path, record) => appendFileSync(path, JSON.stringify(record) + '\n')
const current = 'claude:team:child1'
const sibling = 'claude:team:child0'
const testCommand = 'npm test -- invoices.test.js'
const nextCommand = 'npm run build'
const siblingCommand = 'git diff --stat'
const target = 'src/invoices.js'
const output = 'OUTPUT_MUST_STAY_PRIVATE'
const question = 'What are you doing on the invoice tests?'
const shortcuts = [
  ['k', 'good job'],
  ['x', 'lock the fuck in'],
  ['Shift+q', 'Pick up the pace'],
]
const chatTexts = [question, ...shortcuts.map(([, text]) => text)]
const hidden = [
  testCommand,
  'invoices.test.js',
  nextCommand,
  siblingCommand,
  target,
  output,
  ...chatTexts,
]

function invoke(agentId, id, name, input, age) {
  const start = { agentId, sessionId: 'team', cwd: join(home, 'Studio') }
  append(log(agentId), {
    ...start,
    type: 'assistant',
    timestamp: timestamp(age),
    message: { content: [{ type: 'tool_use', id, name, input }] },
  })
  if (age)
    append(log(agentId), {
      ...start,
      type: 'user',
      timestamp: timestamp(age - 500),
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: output }] },
    })
}

function fixtures() {
  const { canary } = sampleCrew(home)
  hidden.push(canary)
  for (const id of ['child0', 'child1']) writeFileSync(log(id), '')
  invoke('child1', 'check', 'Bash', { command: 'git status --short' }, 33000)
  invoke('child1', 'file', 'Read', { file_path: target }, 27000)
  invoke('child1', 'edit', 'Edit', { file_path: target, old_string: canary, new_string: canary }, 19000)
  invoke('child1', 'test', 'Bash', { command: testCommand }, 12000)
  // Two siblings intentionally reuse the same local invocation ID.
  invoke('child0', 'test', 'Bash', { command: siblingCommand }, 0)
  append(join(home, '.codex', 'sessions', 'rollout-batch.jsonl'), {
    type: 'response_item',
    timestamp: timestamp(1000),
    payload: {
      type: 'function_call',
      name: 'exec_command',
      call_id: 'test',
      arguments: JSON.stringify({ cmd: 'git status' }),
    },
  })
  append(join(home, '.gemini', 'tmp', 'studio', 'chats', 'session-root.jsonl'), {
    type: 'gemini',
    id: 'm2',
    timestamp: timestamp(1000),
    content: canary,
    toolCalls: [
      {
        id: 'g2',
        name: 'run_shell_command',
        status: 'executing',
        args: { command: 'npm run check' },
        timestamp: timestamp(1000),
      },
    ],
  })
  return canary
}

function checkDatabase() {
  const names = readdirSync(dataDir).filter((name) => name.startsWith('office.sqlite'))
  assert.ok(names.includes('office.sqlite'))
  for (const name of names) {
    const bytes = readFileSync(join(dataDir, name))
    for (const text of hidden) assert.ok(!bytes.includes(text), 'Private content in ' + name)
  }
}

let app, browser
try {
  const canary = fixtures()
  app = await startServer({ home, dataDir, env: {} })
  const auth = { Authorization: 'Bearer ' + app.url.split('#')[1] }
  const request = (key, headers = auth) =>
    fetch(app.origin + '/api/monitor', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    })
  assert.equal((await request(current, {})).status, 401)
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = []
  const network = []
  let reads = 0
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('request', (req) => {
    const uri = new URL(req.url())
    if (uri.protocol !== 'data:' && uri.hostname !== '127.0.0.1')
      errors.push('Unexpected network access')
    if (uri.pathname === '/api/monitor') reads++
    if (uri.pathname === '/api/action') errors.push('Local chat attempted a provider action')
    network.push([req.url(), req.postData() ?? '', ...Object.values(req.headers())].join('\n'))
  })
  await page.goto(app.url)
  await page.waitForFunction(
    () =>
      document.querySelectorAll('#roster .crew').length === 5 &&
      document.querySelectorAll('#rooms [data-room]').length === 3
  )
  const feed = page.locator('#monitor #pcFeed')
  const contains = (text) =>
    page.waitForFunction(
      (expected) => document.querySelector('#monitor #pcFeed')?.textContent.includes(expected),
      text
    )
  const open = async (key, expected) => {
    await page.click('#roster .crew[data-worker="' + key + '"]')
    await page.keyboard.press('v')
    await feed.waitFor()
    await contains(expected)
    for (const text of [canary, output]) assert.ok(!(await feed.textContent()).includes(text))
  }
  const close = async () => {
    if (await page.locator('#message:focus').count()) await page.keyboard.press('Escape')
    if (await page.isVisible('#monitor')) await page.keyboard.press('Escape')
    await page.locator('#monitor').waitFor({ state: 'hidden' })
    if (!(await page.isVisible('#roster'))) await page.keyboard.press('Escape')
    await page.locator('#roster').waitFor()
  }
  const startChat = async () => {
    await page.click('#monitor [data-action=openChat]')
    await page.waitForSelector('#message')
    assert.equal(await page.inputValue('#message'), '')
    assert.equal(await page.locator('#chatLog .from-you').count(), 0, 'Leaked a previous worker’s chat')
    assert.ok(!(await page.locator('body').textContent()).includes(question))
  }
  async function checkReply(text, before) {
    await page.locator('#chatLog .from-you').filter({ hasText: text }).last().waitFor()
    const reply = page.locator('#chatLog .from-worker').nth(before)
    await reply.waitFor()
    const response = (await reply.innerText()).trim()
    assert.ok(response.length > 0)
    chatTexts.push(response)
    assert.equal(await page.inputValue('#message'), '')
  }
  const replies = () => page.locator('#chatLog .from-worker').count()
  async function shortcut(key, expected) {
    const before = await replies()
    await page.locator('#message').blur()
    await page.keyboard.press(key)
    // A shortcut can draft a message or post it directly in the local conversation.
    if (await page.inputValue('#message')) {
      assert.ok((await page.inputValue('#message')).includes(expected))
      await page.click('[data-action=send]')
    }
    await checkReply(expected, before)
  }
  await open(current, 'npm test')
  const agents = page.locator('#pcAgentSelect')
  assert.equal(await agents.inputValue(), current)
  assert.equal(await agents.locator('optgroup[label="Working now"] option').count(), 7)
  const screen = page.locator('#pcContent .act-console')
  for (const [key, expected] of [
    [sibling, siblingCommand],
    ['codex:batch:batch', 'git status'],
    ['gemini:root:root', 'npm run check'],
    [current, 'invoices.test.js'],
  ]) {
    await agents.selectOption(key)
    await screen.filter({ hasText: expected }).waitFor()
    assert.equal(await agents.inputValue(), key)
    assert.equal(await page.isVisible('#pcVideo'), false)
    if (key !== current) assert.ok(!(await feed.textContent()).includes('invoices.test.js'))
  }
  await contains('invoices.test.js')
  await contains('invoices.js')
  assert.ok(!(await feed.textContent()).includes(siblingCommand))
  const response = await request(current)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control') || '', /no-store/)
  const body = await response.text()
  assert.ok(body.includes('invoices.test.js'))
  for (const text of [siblingCommand, output, canary]) assert.ok(!body.includes(text))
  // The open terminal should update without a click, reload or explicit scan.
  invoke('child1', 'build', 'Bash', { command: nextCommand }, 0)
  await contains(nextCommand)
  await screen.filter({ hasText: nextCommand }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  mkdirSync('.local', { recursive: true })
  await page.screenshot({ path: '.local/pc-monitor.png' })
  await startChat()
  const initialReplies = await replies()
  await page.fill('#message', question)
  await page.press('#message', 'Enter')
  await checkReply(question, initialReplies)
  await shortcut(...shortcuts[0])
  await page.screenshot({ path: '.local/pc-chat.png' })
  for (const item of shortcuts.slice(1)) await shortcut(...item)
  await close()
  await open(sibling, siblingCommand)
  for (const text of ['invoices.test.js', nextCommand, target])
    assert.ok(!(await feed.textContent()).includes(text))
  await startChat()
  await close()
  for (const [room, key, expected] of [
    ['codex:batch', 'codex:batch:batch', 'git status'],
    ['gemini:root', 'gemini:root:root', 'npm run check'],
  ]) {
    await page.click('#rooms [data-room="' + room + '"]')
    await open(key, expected)
    assert.ok(!(await feed.textContent()).includes('invoices.test.js'))
    await close()
  }
  assert.ok(reads > 0)
  const snapshot = await fetch(app.origin + '/api/snapshot', { headers: auth })
  assert.ok(snapshot.ok)
  const data = await snapshot.text()
  for (const text of hidden) assert.ok(!data.includes(text), 'Monitor details in snapshot')
  checkDatabase()
  await page.click('#modes [data-mode=demo]')
  await page.waitForSelector('#modeNotice')
  const before = reads
  await page.locator('#roster .crew').first().click()
  await page.keyboard.press('v')
  await page.waitForSelector('#monitor')
  assert.ok(!(await page.locator('#monitor').textContent()).includes('invoices.test.js'))
  await startChat()
  await close()
  assert.equal(reads, before, 'Demo requested live monitor data')
  for (const text of chatTexts) {
    const encoded = encodeURIComponent(text)
    assert.ok(
      !network.some(
        (wire) =>
          wire.includes(text) || wire.includes(encoded) || wire.includes(encoded.replaceAll('%20', '+'))
      ),
      'Chat text sent in request'
    )
  }
  assert.deepEqual(errors, [])
  await browser.close()
  browser = null
  await app.close()
  app = null
  checkDatabase()
  console.log(
    'Monitor browser passed · commands, file targets, live refresh, three providers, local chat, K/X/Shift+Q, worker isolation, authorization, SQLite privacy and Demo'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
