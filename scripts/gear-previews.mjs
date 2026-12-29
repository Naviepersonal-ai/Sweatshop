// Reproducible screenshots with in-game props and a throwaway Demo crew.
import { startServer } from '../server/index.mjs'
import { chromium } from 'playwright-core'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { W, H, desks } from '../web/studio.js'
const home = mkdtempSync(join(tmpdir(), 'sweatsop-preview-'))
let app, browser
try {
  app = await startServer({ home, env: {}, dataDir: join(home, 'app') })
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const wait = (ms) => page.waitForTimeout(ms)
  const key = (k) => page.keyboard.press(k)
  const click = (s) => page.click(s)
  mkdirSync('.local', { recursive: true })
  const shot = async (name) => {
    await page.screenshot({ path: '.local/' + name + '.png' })
    console.log(name)
  }
  const snap = async () => {
    const old = await page
      .locator('#recentShot img')
      .getAttribute('src', { timeout: 150 })
      .catch(() => null)
    await key('Space')
    await page.waitForFunction((prev) => {
      const el = document.querySelector('#recentShot img')
      return el?.complete && el.src !== prev
    }, old)
    await wait(230)
  }
  await page.goto(app.url)
  await page.waitForSelector('#stream.on')
  await click('#modes [data-mode=demo]')
  await click('#modeNotice')
  await click('[data-count="20"]')
  await page.evaluate(() => document.fonts.ready)
  await wait(3800)
  await key('1')
  const b = await page.locator('#studio').boundingBox()
  const s = Math.min(b.width / W, b.height / H)
  const desk = desks[12]
  await page.mouse.click(
    b.x + b.width / 2 + (desk.x - W / 2) * s,
    b.y + b.height / 2 + (desk.y + 17 - H / 2) * s
  )
  await page.waitForFunction(() =>
    document.querySelector('#whipStatus').textContent.startsWith('Hit · Zoe')
  )
  await shot('Inventory')
  await key('2')
  await wait(450)
  const button = await page.locator('#shutter i').boundingBox()
  assert.ok(button?.width > 38 && button.height > 38)
  await snap()
  await key('r')
  await key('p')
  await wait(420)
  await shot('Pixel-selfie')
  await snap()
  await click('[data-pose=wave]')
  await snap()
  await click('[data-view=first]')
  await page.waitForFunction(
    () => document.querySelector('#studio')?.getContext('webgl2')?.drawingBufferWidth
  )
  await wait(2200)
  await click('[data-pose=flex]')
  await wait(650)
  await snap()
  await click('[data-pose=peace]')
  await wait(2500)
  await shot('Selfie')
  await snap()
  await key('3')
  await page.waitForSelector('#album [data-photo="4"]')
  await wait(350)
  await shot('Photo-album')
  await click('#album [data-photo="0"]')
  await page.waitForFunction(() => document.querySelector('#fullShot')?.naturalWidth > 320)
  await shot('Photo-viewer')
  await key('Escape')
  await key('Escape')
  await wait(1200)
  await key('q')
  await page.waitForFunction(() => document.querySelector('#whipStatus').textContent.startsWith('Hit ·'))
  await shot('Whip')
  const reaction = page.locator('.speech-bubble[data-kind="reaction"]').filter({ hasText: 'Cleo' })
  await reaction.waitFor()
  await wait(310)
  assert.ok(await reaction.locator('span').innerText())
  await shot('Reaction')
  await key('Escape')
  await click('[data-view="2d"]')
  await wait(350)
  for (const width of [1180, 1010, 900, 755]) {
    await page.setViewportSize({ width, height: 548 })
    await wait(250)
    const layout = await page.evaluate(() =>
      ['footer', '#inventory', '#views'].map((s) => {
        const el = document.querySelector(s)
        return [s, el.clientWidth, el.scrollWidth]
      })
    )
    console.log(width, layout)
    assert.ok(layout.every(([, client, w]) => w <= client + 1))
  }
  // Exercise the smallest desktop layout, cross-room summons and a timer
  // cancelled by a view switch. Holding Space must create a single picture.
  await key('o')
  await page.waitForSelector('#visitors [data-guest]')
  await click('#visitors [data-guest^="gemini:"]')
  await page.waitForSelector('#courtStage .speech-bubble')
  const overflow = await page.evaluate(() =>
    ['#executive', '#guestPanel', '#throneWing', '.court-footer'].some((s) => {
      const e = document.querySelector(s)
      return e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1
    })
  )
  assert.equal(overflow, false)
  await click('#returnFloor')
  await key('2')
  await click('#camTimer')
  await key('Space')
  await page.waitForSelector('#countdown')
  await click('[data-view=first]')
  await page.waitForSelector('#countdown', { state: 'hidden' })
  await page.waitForSelector('#shutter:enabled')
  await click('#camTimer')
  await click('#camTimer')
  await key('r')
  await click('[data-lens="1.6"]')
  await click('[data-pose=wave]')
  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await page.waitForFunction(() => document.getElementById('photoStatus').innerText === 'Saved to album')
  await wait(3200)
  await key('3')
  await page.waitForSelector('#album [data-photo="5"]')
  assert.equal(await page.locator('#album [data-photo]').count(), 6)
  assert.equal(await page.locator('#album [data-photo="0"] strong').innerText(), 'Selfie · Wave')
  assert.deepEqual(errors, [])
  console.log(
    'Compact summons, first-person reaction, view changes, timer cancellation and burst check passed'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true })
}
