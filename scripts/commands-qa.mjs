// Isolated game orders with local recordings and a silent replacement for the
// native speaker. Never sends player text to a provider or a voice service.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatshop-orders-'))
const dataDir = join(home, 'app')
const key = 'claude:team:child0'
const orders = []
let browser, app

try {
  const { canary } = sampleCrew(home)
  app = await startServer({ home, dataDir, env: {} })
  const snapshot = async () => {
    const response = await fetch(app.origin + '/api/snapshot', {
      headers: { authorization: 'Bearer ' + app.url.split('#')[1] },
    })
    assert.ok(response.ok)
    const { agents } = await response.json()
    assert.ok(!JSON.stringify(agents).includes(canary))
    return agents.sort((a, b) => a.key.localeCompare(b.key))
  }
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'no-preference',
  })
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.name))
  await page.addInitScript(() => {
    let on = true
    window.heard = []
    window.officeVoice = {
      enabled: () => on,
      toggle: (value) => {
        on = value
      },
      stop() {},
      async speak(seed, text, language) {
        window.heard.push({ seed, text, language })
        return 'played'
      },
    }
  })
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === app.origin))
      return route.continue()
    const scan = url.pathname === '/api/discover' && req.postData() === '{}'
    const monitor = url.pathname === '/api/monitor' && /^\{"key":"[\w:.-]+"\}$/.test(req.postData())
    const read =
      !url.pathname.startsWith('/api/') ||
      ['/api/events', '/api/snapshot', '/api/speech'].includes(url.pathname)
    if (
      url.origin !== app.origin ||
      url.search ||
      !((req.method() === 'GET' && read) || (req.method() === 'POST' && (scan || monitor)))
    ) {
      errors.push('Unexpected network request or provider action')
      return route.abort()
    }
    return route.continue()
  })

  const visible = (selector) => page.locator(selector).waitFor()
  const hidden = (selector) => page.locator(selector).waitFor({ state: 'hidden' })
  const click = (selector) => page.locator(selector).click()
  const press = (key) => page.keyboard.press(key)
  const text = (selector, value) => page.locator(selector).filter({ hasText: value }).waitFor()
  const send = async (selector, content) => {
    orders.push(content)
    const input = page.locator(selector)
    await input.fill(content)
    await input.press('Enter')
  }
  const roster = '#roster .crew[data-worker="' + key + '"]'
  const invite = '#visitors [data-guest="' + key + '"]'
  const guest = '#courtStage .speech-bubble[data-speaker="' + key + '"]'

  await page.goto(app.url)
  await visible('#stream.on')
  await visible('#rooms .active[data-room="claude:team"]')
  await visible(roster)
  await page.evaluate(() => document.fonts.ready)
  const before = await snapshot()
  assert.equal(before.length, 7)
  const worker = before.find((a) => a.key === key)
  assert.equal(worker.seat, 0)

  // A summons on the floor has a walking phase before the office is shown.
  await click(roster)
  await text('#facts h2', worker.name)
  const departure = Date.now()
  await press('i')
  await visible('#palace')
  assert.ok(Date.now() - departure > 400, 'The summon skipped the walk to the office')
  await text('#guestCard h2', worker.name)
  await visible(guest)
  await press('c')
  await text('#guestCuff', /uncuff/i)
  await send('#guestText', 'get out')
  await hidden('#guestChat')
  await visible(invite)
  await click(invite)
  await text('#guestCard h2', worker.name)
  await visible(guest)
  await send('#guestText', 'ur getting fired')
  await hidden('#guestChat')
  await click('#returnFloor')
  await hidden('#executive')
  await click(roster)
  await click('#detail [data-action="rehire"]')
  await hidden('#detail [data-action="rehire"]')
  if (await page.isVisible(roster)) await click(roster)
  await text('#facts h2', worker.name)
  await visible('#detail [data-action="summon"]')

  // Verify the spoken line without invoking any native or browser audio.
  const heardBefore = await page.evaluate(() => window.heard.length)
  await press('q')
  await text('#whipStatus', 'Hit · ' + worker.name)
  await page.waitForFunction(
    (start) =>
      window.heard
        .slice(start)
        .some((row) => Number.isInteger(row.seed) && row.text.includes('Get back to work!')),
    heardBefore
  )
  await press('Escape')
  await click('#voiceToggle')
  assert.equal(await page.evaluate(() => window.officeVoice.enabled()), false)
  const atMute = await page.evaluate(() => window.heard.length)

  await press('m')
  await visible('#managerView')
  const order = async (value, reply) => {
    await send('#managerInput', value)
    await text('#managerLog .asked', value)
    await text('#managerLog .ellis-line', reply)
  }
  await order('pause patrol', 'Holding position')
  await order('cuff desk 1', worker.name + ' is cuffed.')
  await order('inspect desk 1', 'Heading to desk 1')
  // Wait for Ellis to arrive before issuing the next order. The report
  // must reflect the cuffs even though routine patrol is currently paused.
  await text('#managerLog .ellis-line', 'Cuffs on.')
  await order('let desk 1 sleep', worker.name + ' is dozing.')
  await order('resume patrol', 'back on patrol')
  await text('#managerLog .ellis-line', worker.name + ' is awake at desk 1.')
  assert.ok(!(await page.textContent('#managerLog')).includes(canary))
  mkdirSync('.local', { recursive: true })
  await page.screenshot({ path: '.local/Manager.png' })

  await send('#managerInput', 'summon desk 1')
  await text('#guestCard h2', worker.name)
  await visible(guest)
  await click('#returnFloor')
  await hidden('#executive')
  await click('[data-view=iso]')
  await visible('[data-view=iso].active')
  await visible(roster + ' img.portrait-3d')
  await click(roster)
  await press('i')
  await text('#tripStatus', worker.name)
  await press('Escape')
  await hidden('#tripStatus')
  await hidden('#executive')
  // Clear old reports so the checks below require a new, animated visit.
  await press('m')
  await visible('#managerView')
  await click('#clearManager')
  await order('pause patrol', 'Holding position')
  await order('inspect desk 1', 'to inspect ' + worker.name)
  await text('#managerLog .ellis-line', 'Cuffs on.')
  await hidden('#executive')
  await order('let desk 1 sleep', worker.name + ' is dozing.')
  await order('whip desk 1', 'to whip ' + worker.name)
  await text('#managerLog .ellis-line', worker.name + ' is awake at desk 1.')
  await send('#managerInput', 'summon desk 1')
  await text('#tripStatus', worker.name)
  await text('#guestCard h2', worker.name)
  await visible(guest)
  await click('#returnFloor')
  await hidden('#executive')
  await click('[data-view=first]')
  await visible('[data-view=first].active')
  await press('o')
  await visible('#tripStatus')
  await visible('#palace')
  await visible(invite)
  await click('#returnFloor')
  await hidden('#executive')
  await visible('[data-view=first].active')
  await visible('#studio')
  assert.equal(await page.evaluate(() => window.heard.length), atMute, 'Muted voices kept playing')
  assert.ok(!(await page.evaluate(() => JSON.stringify(window.heard))).includes(canary))

  assert.deepEqual(await snapshot(), before, 'A game order changed live work evidence or rank')
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const value of orders) assert.ok(!storage.includes(value))
  for (const file of readdirSync(dataDir).filter((name) => name.startsWith('office.sqlite'))) {
    const bytes = readFileSync(join(dataDir, file))
    for (const value of orders) assert.ok(!bytes.includes(value), 'Game orders were stored in SQLite')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Commands browser passed · summons in three views, cancellation, return, cuffs, departure, firing and rehire, spoken reactions, mute, inspection, explicit whip, automatic wake-up and unchanged provider data'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
