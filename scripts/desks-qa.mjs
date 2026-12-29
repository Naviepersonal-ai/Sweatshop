// Isolated game orders with local recordings and a silent replacement for the
// native speaker. Never sends player text to a provider or a voice service.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatshop-desks-'))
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
  page.on('pageerror', (error) => {
    console.warn(error.message)
    errors.push(error.name)
  })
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
  const staffDesk = async (owner) => {
    const { W, H, staffDesks } = await import('../web/studio.js')
    const desk = staffDesks.find((d) => d.owner === owner)
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('#studio')
        const { a, e, f } = c.getContext('2d').getTransform()
        const k = Math.min(c.width / w, c.height / h)
        return (
          Math.abs(a - k) * w < 4 &&
          Math.abs(e - (c.width - k * w) / 2) < 4 &&
          Math.abs(f - (c.height - k * h) / 2) < 4
        )
      },
      [W, H]
    )
    const rect = await page.locator('#studio').boundingBox()
    const fit = Math.min(rect.width / W, rect.height / H)
    await page.mouse.click(
      rect.x + rect.width / 2 + (desk.x - W / 2) * fit,
      rect.y + rect.height / 2 + (desk.y + 49 - H / 2) * fit
    )
  }
  const action = (verb) => '[data-ellis-action="' + verb + '"]'
  const order = (text) => send('#managerInput', text)
  const hit = () => text('#whipStatus', 'Hit · Ellis')
  const reaction = '#viewport .speech-bubble[data-kind="reaction"][data-speaker="__manager"]'
  const shot = async (name) => {
    mkdirSync('.local', { recursive: true })
    await page.screenshot({ path: '.local/' + name + '.png' })
  }
  await page.goto(app.url)
  await visible('#stream.on')
  await visible('#rooms .active[data-room="claude:team"]')
  await visible('#roster [data-worker="' + key + '"]')
  await page.evaluate(() => document.fonts.ready)
  const before = await snapshot()
  assert.equal(before.length, 7)
  await staffDesk('ellis')
  await visible('#managerView')
  await click(action('desk'))
  await text('#managerBadge', 'Desk duty')
  await staffDesk('boss')
  await visible('#bossView')
  await hidden('#managerView')
  await text('#bossManager', 'Desk duty')
  await text('#deskNumbers', '5 / 20')
  assert.equal(await page.locator('#deskCrew .deskRow').count(), 5)
  await page.waitForTimeout(3450)
  await shot('Your-desk')
  await click('#bossManager')
  await visible('#managerView')
  await hidden('#bossView')
  await click(action('cuff'))
  await visible(action('uncuff'))
  await click(action('whip'))
  await hit()
  await visible(reaction)
  await shot('Ellis-actions')
  assert.ok(await page.evaluate(() => window.heard.some((a) => a.text === 'Get back to work!')))
  await click(action('fire'))
  await visible(action('rehire'))
  await hidden(reaction)
  await hidden('#whipHud')
  assert.ok(await page.locator(action('whip')).isDisabled())
  await order('inspect desk 1')
  await visible(action('rehire'))
  await click('#closeManager')
  await press('b')
  await text('#rounds', 'Manager position open')
  await staffDesk('ellis')
  await click(action('rehire'))
  await text('#managerLog', 'Rehired')
  await visible(action('cuff'))
  await press('q')
  await hit()
  await visible(reaction)
  await press('Escape')
  await order("You're fired!")
  await visible(action('rehire'))
  await click('#modes button[data-mode="demo"]')
  await press('m')
  await visible(action('fire'))
  await order('go to your desk')
  await visible(action('resume'))
  await press('Escape')
  await press('h')
  await visible('#bossView')
  await press('h')
  await hidden('#bossView')
  await click('#modes button[data-mode="live"]')
  await press('m')
  await visible(action('rehire'))
  await order('rehire Ellis')
  await visible(action('fire'))
  await click('#closeManager')
  await click('#openDesk')
  await visible('#bossView')
  await click('[data-monitor-key="' + key + '"]')
  await visible('#monitor')
  await hidden('#bossView')
  await press('Escape')
  await press('h')
  await visible('#bossView')
  await click('[data-invite-key="' + key + '"]')
  await visible('#guestCard')
  await click('#returnFloor')
  assert.deepEqual(await snapshot(), before)
  assert.ok(!(await page.evaluate(() => JSON.stringify(window.heard))).includes(canary))
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const value of orders) assert.ok(!storage.includes(value))
  for (const file of readdirSync(dataDir).filter((n) => n.startsWith('office.sqlite'))) {
    const data = readFileSync(join(dataDir, file))
    for (const value of orders) assert.ok(!data.includes(value))
  }
  assert.deepEqual(errors, [])
  console.log(
    'Desk checks passed · click both desks, sit, manager contact, cuff, fire, rehire, Demo isolation, monitors, invitations, provider activity unchanged'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
