// Exercise Live speech and the private office using a temporary local profile.
// The browser cannot contact a provider and no personal recordings are read.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatshop-office-'))
const dataDir = join(home, 'app')
const team = join(home, '.claude', 'projects', 'studio', 'team', 'subagents', 'workflows', 'round')
const key = (n) => 'claude:team:child' + n
const request = 'Can you check the new sidebar?'
const answer = 'Checked it. The icons line up.'
const question = 'What are you doing at the lilac desk?'
const privateText = [request, answer, question]
let app, browser

function teammate(from, to, text, age, canary) {
  const agentId = 'child' + from
  const row = {
    type: 'assistant',
    timestamp: new Date(Date.now() - age).toISOString(),
    sessionId: 'team',
    agentId,
    cwd: join(home, 'Studio'),
    message: {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: canary },
        {
          type: 'tool_use',
          name: 'SendMessage',
          id: 'send-' + from,
          input: { type: 'message', recipient: 'child' + to, content: text, summary: canary },
        },
      ],
    },
  }
  appendFileSync(join(team, 'agent-' + agentId + '.jsonl'), JSON.stringify(row) + '\n')
}

try {
  const { canary } = sampleCrew(home)
  app = await startServer({ home, dataDir, env: {} })
  const snapshot = async () => {
    const response = await fetch(app.origin + '/api/snapshot', {
      headers: { authorization: 'Bearer ' + app.url.split('#')[1] },
    })
    assert.ok(response.ok)
    const { agents } = await response.json()
    for (const text of [canary, ...privateText]) assert.ok(!JSON.stringify(agents).includes(text))
    return agents.sort((a, b) => a.key.localeCompare(b.key))
  }

  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(16000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === app.origin))
      return route.continue()
    const reads = ['/api/events', '/api/discover', '/api/snapshot', '/api/speech', '/api/monitor']
    const scan = url.pathname === '/api/discover' && req.postData() === '{}'
    const monitor = url.pathname === '/api/monitor' && /^\{"key":"[\w:.-]+"\}$/.test(req.postData())
    if (
      url.origin !== app.origin ||
      url.search ||
      (url.pathname.startsWith('/api/') && !reads.includes(url.pathname)) ||
      !(req.method() === 'GET' || (req.method() === 'POST' && (scan || monitor)))
    ) {
      errors.push('Unexpected network request or provider action')
      return route.abort()
    }
    return route.continue()
  })
  const visible = (selector) => page.locator(selector).waitFor()
  const hidden = (selector) => page.locator(selector).waitFor({ state: 'hidden' })
  const click = (selector) => page.locator(selector).click()
  const press = (value) => page.keyboard.press(value)
  const roster = (n) => page.locator('#roster .crew[data-worker="' + key(n) + '"]')
  const bubble = (n, parent = '#viewport') =>
    page.locator(parent + ' .speech-bubble[data-speaker="' + key(n) + '"]')
  const shot = async (name) => {
    if (!process.env.SWEATSHOP_PREVIEWS) return
    mkdirSync('.local', { recursive: true })
    await page.screenshot({ path: '.local/' + name + '.png' })
  }

  await page.goto(app.url)
  await visible('#stream.on')
  await visible('#rooms .active[data-room="claude:team"]')
  await roster(4).waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.title(), 'Sweatshop')
  assert.equal((await page.textContent('.brand')).trim(), 'Sweatshop')

  // New records must be picked up by the regular Live scan without a click.
  teammate(0, 1, request, 1200, canary)
  teammate(1, 0, answer, 600, canary)
  await bubble(0).filter({ hasText: request }).waitFor()
  const before = await snapshot()
  assert.equal(before.length, 7)
  const names = []
  const portraits = []
  for (const n of [0, 1, 2]) {
    names[n] = await roster(n).locator('b').first().textContent()
    assert.equal(names[n], before.find((a) => a.key === key(n)).name)
    portraits[n] = await roster(n).locator('img.avatar').getAttribute('src')
    assert.ok(!!portraits[n])
  }
  const portrait = async (node, n) => {
    const img = node.locator('img.avatar').first()
    await img.waitFor()
    assert.ok((await img.getAttribute('src')) === portraits[n], 'Mismatched character portrait')
    await img.evaluate((el) => el.decode())
  }
  await bubble(1).filter({ hasText: answer }).waitFor()
  await click('#openVoices')
  await visible('#voiceLog')
  const line = (text) => page.locator('#voiceLog button[data-voice]').filter({ hasText: text })
  for (const [i, text] of [request, answer].entries()) {
    await line(text).waitFor()
    assert.equal(await line(text).locator('strong').textContent(), names[i])
    assert.equal(await line(text).locator('p').textContent(), text)
    assert.ok((await line(text).locator('small').textContent()).includes(names[1 - i]))
    await portrait(line(text), i)
  }
  assert.ok(!(await page.textContent('#voiceLog')).includes(canary))
  await shot('Agent-talk')
  // Disable ambient speech first to prove replay creates a new visible bubble.
  await click('#toggleSpeech')
  await bubble(0).waitFor({ state: 'hidden' })
  await line(request).click()
  await bubble(0).filter({ hasText: request }).waitFor()
  if (await page.isVisible('#toggleSpeech')) await click('#toggleSpeech')

  await click('#myOffice')
  await visible('#palace')
  await visible('#royalRounds')
  assert.match(await page.textContent('#royalRounds'), /Ellis/)
  const seat = '#visitors [data-guest="' + key(2) + '"]'
  await portrait(page.locator(seat), 2)
  await click(seat)
  const guestCard = page.locator('#guestCard')
  await portrait(guestCard, 2)
  assert.equal(await guestCard.locator('h2').textContent(), names[2])
  const greeting = bubble(2, '#courtStage')
  await greeting.waitFor()
  assert.ok((await greeting.textContent()).includes(names[2]))
  await shot('Throne-room')
  await page.fill('#guestText', question)
  await page.press('#guestText', 'Enter')
  const reply = page.locator('#guestMessages [data-guest-replay]').last()
  await reply.waitFor()
  assert.equal(await page.inputValue('#guestText'), '')
  assert.equal(await page.textContent('#guestMessages .asked'), question)
  assert.equal((await reply.locator('b').textContent()).trim(), names[2])
  await portrait(reply, 2)
  const response = await reply.locator('span').evaluate((el) => el.lastChild.textContent.trim())
  assert.ok(response && response !== question)
  privateText.push(response)
  await greeting.filter({ hasText: response }).waitFor()
  for (const text of [request, answer, canary])
    assert.ok(!(await page.textContent('#guestMessages')).includes(text))

  await click('#royalPhoto')
  await visible('#royalPhoto:enabled')
  await click('#royalAlbum')
  const tile = page.locator('#album [data-photo="0"]')
  await tile.waitFor()
  assert.equal(await tile.locator('strong').textContent(), 'Office · Throne room')
  await tile.click()
  await page.waitForFunction(() => {
    const img = document.querySelector('#fullShot')
    return img?.complete && img.naturalWidth > 320 && img.naturalHeight > 180
  })
  const decoded = await page.locator('#fullShot').evaluate((img) => {
    if (!img.src.startsWith('data:image/jpeg;base64,')) return false
    const sample = document.createElement('canvas')
    sample.width = sample.height = 64
    const ctx = sample.getContext('2d')
    ctx.drawImage(img, 0, 0, 64, 64)
    const pixels = ctx.getImageData(0, 0, 64, 64)
    return new Set(new Uint32Array(pixels.data.buffer)).size > 100
  })
  assert.ok(decoded, 'The saved throne room frame was blank')
  await press('Escape')
  await hidden('#album')
  await visible('#guestChat')
  await click('#endAudience')
  await visible(seat)
  await hidden('#guestChat')
  await hidden('#courtStage .speech-bubble')
  await click('#returnFloor')
  await hidden('#executive')
  if (await page.isVisible('#voicesView')) await click('[data-action="leaveVoices"]')
  await roster(1).click()
  await click('#detail [data-action="summon"]')
  await portrait(guestCard, 1)
  assert.equal(await guestCard.locator('h2').textContent(), names[1])
  await bubble(1, '#courtStage').waitFor()
  assert.ok(!(await page.textContent('#guestMessages')).includes(question))
  await click('#returnFloor')
  await hidden('#executive')
  if (await roster(1).isVisible()) await roster(1).click()
  await visible('#detail #facts')

  // Each local impact must belong to this worker and leave the actual ranking unchanged.
  for (let i = 0; i < 2; i++) {
    await press('q')
    await page
      .locator('#whipStatus')
      .filter({ hasText: 'Hit · ' + names[1] })
      .waitFor()
    await bubble(1).waitFor()
    await page.locator('#whipStatus').filter({ hasText: 'Hit · ' }).waitFor({ state: 'hidden' })
  }
  await press('Escape')
  await click('#openVoices')
  const reactions = page.locator('#voiceLog [data-voice]').filter({ hasText: 'Reaction · in game' })
  await reactions.nth(1).waitFor()
  assert.deepEqual(await reactions.locator('strong').allTextContents(), [names[1], names[1]])
  const texts = await reactions.locator('p').allTextContents()
  assert.notEqual(texts[0], texts[1])
  assert.ok(!(await page.textContent('#voiceLog')).includes(question))
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const text of privateText) assert.ok(!storage.includes(text))
  assert.deepEqual(await snapshot(), before, 'Office actions changed the recorded work')
  for (const name of readdirSync(dataDir).filter((n) => n.startsWith('office.sqlite'))) {
    const bytes = readFileSync(join(dataDir, name))
    for (const text of privateText) assert.ok(!bytes.includes(text), 'Dialogue persisted in SQLite')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Office browser passed · recorded Claude messages, replay, matching portraits, summons, private speech, throne photo, varied reactions and unchanged work'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
