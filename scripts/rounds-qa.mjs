// Browser coverage with synthetic room snapshots and an isolated local server.
// Mutating the fixture represents background events, never an agent command.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { demoOffice } from '../web/demo.js'

const home = mkdtempSync(join(tmpdir(), 'sweatshop-rounds-'))
const data = demoOffice(27)
for (const id of ['g2', 'g3']) {
  const room = { ...data.rooms[2], id: 'gemini:' + id, session: id }
  data.rooms.push(room)
  data.agents.push({
    ...data.agents[0],
    key: room.id + ':' + id,
    id,
    session: id,
    provider: room.provider,
    project: room.project,
    room: room.id,
    state: 'stopped',
  })
}
for (const a of data.agents) {
  a.cap = {}
  a.live = !['completed', 'stopped'].includes(a.state)
}
const breaks = () => data.agents.filter((a) => ['completed', 'stopped'].includes(a.state))
const first = breaks().length
const extra = data.agents.at(-1)
const later = data.agents.find((a) => a.seat === 24)
const id = extra.room
let browser, app
try {
  app = await startServer({ home, dataDir: join(home, 'app'), env: {} })
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.warn(error.message)
  })
  await page.route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue()
    if (
      url.origin !== app.origin ||
      (req.method() !== 'GET' && (url.pathname !== '/api/discover' || req.postData() !== '{}'))
    ) {
      errors.push('Unexpected network or provider action')
      return route.abort()
    }
    if (url.pathname === '/api/snapshot') return route.fulfill({ json: data })
    return route.continue()
  })
  const press = (k) => page.keyboard.press(k)
  const click = (s) => page.locator(s).click()
  const wait = (s) => page.locator(s).waitFor()
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('hq:game') || '{}'))
  const shot = async (name) => {
    if (!process.env.SWEATSHOP_PREVIEWS) return
    mkdirSync('.local', { recursive: true })
    await page.screenshot({ path: '.local/' + name + '.png' })
  }
  const total = async (n) =>
    page.waitForFunction(
      (n) => document.querySelector('#breakStage strong')?.textContent === n + ' / ' + n,
      n
    )
  await page.goto(app.url)
  await wait('#stream.on')
  await wait('#rooms [data-close-room="' + id + '"]')
  await wait('#breakCutaway')
  await click('#rooms [data-close-room="' + id + '"]')
  await wait('#summonRooms')
  await click('nav [data-area=break]')
  await total(first)
  const before = await saved()
  assert.equal(before.breaks.length, first)
  assert.ok(!JSON.stringify(before).includes(id))
  assert.equal(await page.locator('.breakReplay:enabled').count(), first)
  await click('.breakReplay[data-break-key="' + extra.key + '"]')
  await page.waitForTimeout(365)
  await shot('Break-patrol')
  await click('#modal [data-area=break]')
  await total(first)
  assert.deepEqual((await saved()).breaks, before.breaks)
  extra.state = 'working'
  extra.live = true
  await total(first - 1)
  extra.startedAt += 100
  extra.state = 'completed'
  extra.live = false
  later.state = 'stopped'
  later.live = false
  await total(first + 1)
  assert.equal((await saved()).breaks.length, first + 1)
  await press('Escape')
  await click('#summonRooms')
  await shot('Summon-tabs')
  await click('[data-summon-room="' + id + '"]')
  await wait('#rooms .active[data-room="' + id + '"]')
  await click('[data-close-room="' + id + '"]')
  await click('[data-close-room="gemini:g2"]')
  // Simulate an upgrade with two closed tabs and an existing break history.
  const previous = await saved()
  await page.evaluate(
    (settings) => localStorage.setItem('hq:game', JSON.stringify({ ...settings, companion: true })),
    previous
  )
  await page.reload()
  await wait('#summonRooms')
  assert.equal(await page.locator('#rooms [data-room]').count(), 5)
  assert.equal((await saved()).breaks.length, first + 1)
  await click('#summonRooms')
  await click('[data-action=summonAll]')
  assert.equal(await page.locator('#rooms [data-room]').count(), 7)
  assert.deepEqual(await saved(), { ...previous, closedLive: [] })
  const roomIds = () =>
    page.locator('#rooms [data-room]').evaluateAll((tabs) => tabs.map((tab) => tab.dataset.room))
  const rooms = await roomIds()
  await wait('#rooms .active:focus')
  await press('Escape')
  assert.equal(await page.locator('#rooms :focus').count(), 0)
  await press('Alt+KeyR') // Option+R on macOS
  await wait('#rooms .active:focus')
  await press('End')
  await wait('#rooms [data-room="' + rooms.at(-1) + '"]:focus')
  await press('Home')
  await wait('#rooms [data-room="' + rooms[0] + '"]:focus')
  await press('End')
  await press('Backspace')
  assert.deepEqual(await roomIds(), rooms.slice(0, -1))
  await wait('#rooms [data-room="' + rooms.at(-2) + '"]:focus')
  await press('Delete')
  assert.deepEqual(await roomIds(), rooms.slice(0, -2))
  await click('#summonRooms')
  await click('[data-action=summonAll]')
  assert.deepEqual(await roomIds(), rooms)
  await wait('#rooms .active:focus')
  await press('h')
  await wait('#bossManager')
  assert.equal(await page.locator('#bossView kbd').filter({ hasText: /^J$/ }).count(), 0)
  await press('Escape')
  await page.locator('#bossView').waitFor({ state: 'hidden' })
  await press('o')
  await wait('#inviteList')
  assert.equal(await page.locator('#executive kbd').filter({ hasText: /^J$/ }).count(), 0)
  await click('#visitors [data-guest="' + later.key + '"]')
  await wait('#guestText')
  assert.equal(await page.locator('#guestCard h2').textContent(), later.name)
  await click('#endAudience')
  await wait('#inviteList')
  await press('Escape')
  await page.locator('#executive').waitFor({ state: 'hidden' })
  await press('m')
  await click('#roundControls [data-order="auto whip off"]')
  const worker = data.agents.find((a) => a.seat === 1)
  worker.state = 'completed'
  await click('nav [data-area=break]')
  await wait('.breakReplay[data-status="Auto off"]')
  assert.equal((await saved()).breaks.length, first + 1)
  await press('Escape')
  await click('#roundControls [data-order="auto whip on"]')
  await click('nav [data-area=break]')
  await total(first + 2)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('Break-compact')
  assert.equal(await page.locator('#modal').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
  // A backlog longer than the window should leave the replay visible even
  // when the selected worker is at the very bottom of the sheet.
  for (const a of data.agents) Object.assign(a, { state: 'completed', live: false })
  await total(data.agents.length)
  const contacts = (await saved()).breaks
  assert.equal(new Set(contacts).size, data.agents.length)
  await page.locator('.breakReplay').last().click()
  assert.match(await page.locator('#breakStage small').textContent(), /^Replay/)
  const stage = await page.locator('#breakStage').boundingBox()
  const header = await page.locator('#modal .modal-head').boundingBox()
  assert.ok(stage.y >= header.y + header.height - 1 && stage.y + stage.height < 844)
  await shot('Break-long')
  await click('#modal [data-area=break]')
  await total(data.agents.length)
  assert.deepEqual((await saved()).breaks, contacts)
  assert.deepEqual(errors, [])
  console.log(
    'Rounds passed · 7 sessions, 51-worker backlog, closed and summoned tabs, live breaks on hidden and upper floors, refresh, replay, pause, new episodes, desk and office guests, no provider writes'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true })
}
