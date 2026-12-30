// A synthetic tool image expires while pinned, even if the monitor can
// no longer read fresh reports. Never capture any real screen or session.
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { icon } from '../desktop/icon.cjs'
import { frameTTL } from '../server/frames.mjs'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatshop-expiry-'))
const key = 'claude:team:child1'
let app, browser
try {
  sampleCrew(home)
  app = await startServer({ home, dataDir: join(home, 'app'), env: {} })
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  await page.addInitScript(() => {
    window.captureAttempts = 0
    navigator.mediaDevices.getDisplayMedia = async () => {
      window.captureAttempts++
      throw new Error('Unexpected display capture')
    }
  })
  await page.goto(app.url)
  await page.click('#roster [data-worker="' + key + '"]')
  await page.keyboard.press('v')
  await page.waitForSelector('#pcFeed .pc-line')

  const path = join(home, '.claude/projects/studio/team/subagents/workflows/round/agent-child1.jsonl')
  const data = icon(24).toString('base64')
  const at = Date.now() - frameTTL + 8000
  const common = { sessionId: 'team', agentId: 'child1', cwd: join(home, 'Studio') }
  const write = (type, when, block) =>
    appendFileSync(
      path,
      JSON.stringify({
        ...common,
        type,
        timestamp: new Date(when).toISOString(),
        message: { content: [block] },
      }) + '\n'
    )
  write('assistant', at - 100, {
    type: 'tool_use',
    id: 'expiry',
    name: 'Read',
    input: { file_path: 'example.png' },
  })
  write('user', at, {
    type: 'tool_result',
    tool_use_id: 'expiry',
    content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }],
  })
  const original = readFileSync(path)
  const button = page.locator('#pcFeed [data-record]').first()
  await button.click()
  const frame = Number(await button.getAttribute('data-record'))
  const image = await page.waitForSelector('#pcContent img')
  assert.equal(await image.getAttribute('src'), 'data:image/png;base64,' + data)
  assert.match(await page.innerText('#pcStamp'), /Pinned/)
  assert.ok(await page.isVisible('#pcExpires'))
  await page.route('**/api/monitor', (route) => route.abort())
  await page.locator('#pcContent img').waitFor({ state: 'detached' })
  assert.ok(Date.now() >= at + frameTTL, 'Pinned image disappeared before expiry')
  assert.equal(await image.getAttribute('src'), null)
  assert.equal(await page.isVisible('#pcImageCount'), false)
  assert.equal(await page.evaluate(() => window.captureAttempts), 0)
  const response = await fetch(app.origin + '/api/monitor', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + app.url.split('#')[1], 'content-type': 'application/json' },
    body: JSON.stringify({ key, frame }),
  })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).frame, null)
  assert.deepEqual(readFileSync(path), original)
  console.log('Pinned image expired offline, service copy cleared, synthetic transcript unchanged.')
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true })
}
