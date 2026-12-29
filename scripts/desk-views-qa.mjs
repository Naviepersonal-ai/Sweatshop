// Use an empty local profile and the built-in demo in both WebGL views.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
const home = mkdtempSync(join(tmpdir(), 'sweatshop-desk-views-'))
let app, browser
try {
  app = await startServer({ home, dataDir: join(home, 'app'), env: {} })
  browser = await chromium.launch({
    channel: process.env.HQ_BROWSER || 'chrome',
    headless: true,
    args: ['--mute-audio'],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(14000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (
      url.protocol === 'data:' ||
      (url.origin === app.origin && (req.method() === 'GET' || url.pathname === '/api/discover'))
    )
      return route.continue()
    errors.push('Unexpected HTTP request')
    return route.abort()
  })
  const click = (selector) => page.locator(selector).click()
  const action = (verb) => '[data-ellis-action="' + verb + '"]'
  const visible = (selector) => page.locator(selector).waitFor()
  const hidden = (selector) => page.locator(selector).waitFor({ state: 'hidden' })
  const press = (key) => page.keyboard.press(key)
  const hit = async () => {
    await click(action('whip'))
    await page.locator('#whipStatus').filter({ hasText: 'Hit · Ellis' }).waitFor()
    await page.locator('#managerLog .ellis-line').last().waitFor()
    await press('Escape')
    await hidden('#whipHud')
  }
  await page.goto(app.url)
  await visible('#stream.on')
  await click('#modes [data-mode=demo]')
  await click('[data-view=iso]')
  await visible('#roster .crew:first-child .portrait-3d')
  // Projected staff desk monitors at the default overview and crew width.
  const studio = page.locator('#studio')
  const rect = await studio.boundingBox()
  const desk = (x, y) => studio.click({ position: { x: rect.width * x, y: rect.height * y } })
  await desk(0.281, 0.687)
  await visible('#managerView')
  await click(action('desk'))
  await visible(action('resume'))
  await click('#closeManager')
  await desk(0.592, 0.783)
  await visible('#bossView')
  await page.locator('#bossManager').filter({ hasText: 'Desk duty' }).waitFor()
  assert.equal(await page.locator('#deskCrew .deskRow').count(), 16)
  // Let the character physically cross the south aisle before taking the preview.
  await page.waitForTimeout(4200)
  mkdirSync('.local', { recursive: true })
  await page.screenshot({ path: '.local/Desks-3D.png' })
  await click('#bossManager')
  await hidden('#bossView')
  await hit()
  await click(action('fire'))
  await visible(action('rehire'))
  assert.equal(await page.locator(action('whip')).isDisabled(), true)
  await click(action('rehire'))
  await visible(action('fire'))
  await click('#closeManager')
  await click('[data-view=first]')
  await visible('[data-view=first].active')
  await press('h')
  await visible('#bossView')
  await visible('#deskCrew .deskRow:first-child')
  await page.waitForTimeout(700)
  await click('#bossView .secondary[data-action=stand]')
  await hidden('#bossView')
  await press('m')
  await click(action('desk'))
  await visible(action('resume'))
  await hit()
  await click(action('fire'))
  await visible(action('rehire'))
  await click(action('rehire'))
  await click('#closeManager')
  await click('[data-view="2d"]')
  await visible('#roster .crew:first-child')
  assert.equal(await page.locator('#roster .crew').count(), 16)
  assert.deepEqual(errors, [])
  console.log(
    'WebGL desk checks passed · both desk picks, seating, Ellis impacts, dismissal, rehire and floor return'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
