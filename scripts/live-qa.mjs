// Browser acceptance using only temporary local records. Run after npm run build.
import assert from 'node:assert/strict'
import { sampleCrew } from './live-fixtures.mjs'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatsop-live-'))

let browser, app
try {
  const { call, canary, finish } = sampleCrew(home)
  app = await startServer({ home, dataDir: join(home, 'app'), env: {} })
  const snapshot = async () => {
    const response = await fetch(app.origin + '/api/snapshot', {
      headers: { Authorization: 'Bearer ' + app.url.split('#')[1] },
    })
    const data = await response.text()
    assert.ok(response.ok && !data.includes(canary) && !data.includes(home), 'Unsafe snapshot')
    return JSON.parse(data)
  }
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.name))
  page.on('request', (req) => {
    const uri = new URL(req.url())
    if (uri.protocol !== 'data:' && uri.hostname !== '127.0.0.1')
      errors.push('Unexpected browser request')
  })
  const count = (sel, n) =>
    page.waitForFunction(([s, expected]) => document.querySelectorAll(s).length === expected, [sel, n])
  const first = '#leaderboard .board-lead'
  const winner = (i) => page.waitForSelector(first + '[data-worker="claude:team:child' + i + '"]')
  await page.goto(app.url)
  await count('#rooms [data-room]', 3)
  await count('#roster .crew', 5)
  await count('#leaderboard .board-line', 3)
  await winner(4)
  const scores = async () => (await snapshot()).agents.map((a) => a.calls).sort((a, b) => a - b)
  assert.deepEqual(await scores(), [1, 1, 1, 2, 3, 4, 5])
  const scan = page.waitForResponse((r) => r.url().endsWith('/api/discover'))
  await page.click('#modes [data-mode=live]')
  await scan
  assert.deepEqual(await scores(), [1, 1, 1, 2, 3, 4, 5])
  await page.evaluate(() => document.fonts.ready)
  mkdirSync('.local', { recursive: true })
  await page.waitForTimeout(3900)
  await page.screenshot({ path: '.local/live-floor.png' })
  await page.click('#liveBoard')
  await count('#fullBoard .board-line', 7)
  await page.screenshot({ path: '.local/live-board.png' })
  await page.click('#fullBoard [data-worker="codex:batch:batch"]')
  await page.waitForSelector('#rooms .active[data-room="codex:batch"]')
  await page.waitForSelector('#facts')
  assert.match(await page.innerText('#facts'), /apply_patch/)
  await page.keyboard.press('Escape')
  await page.click('#rooms [data-room="claude:team"]')
  // No UI action after the write. The regular scan must pick this up.
  for (let n = 0; n < 5; n++) call('child0', 'new' + n)
  await winner(0)
  assert.deepEqual(await scores(), [1, 1, 2, 3, 4, 5, 6])
  finish('child0')
  await winner(4)
  const finished = (await snapshot()).agents.find((a) => a.id === 'child0')
  assert.equal(finished.state, 'completed')
  assert.equal(finished.crowned, false)
  await page.click('#modes [data-mode=demo]')
  assert.equal(await page.isVisible('#leaderboard'), false)
  assert.equal(await page.isVisible('#liveBoard'), false)
  call('child3', 'tie', 'Edit')
  await page.click('#modes [data-mode=live]')
  await count(first, 2)
  assert.deepEqual(
    (await snapshot()).agents
      .filter((a) => a.crowned)
      .map((a) => a.id)
      .sort(),
    ['child3', 'child4']
  )
  assert.deepEqual(errors, [])
  console.log(
    'Live browser passed · 5 Claude workflow workers, Codex, Gemini CLI, auto-scan, cross-room selection, counts, crown transfers and ties'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
