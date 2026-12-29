// Optional developer tool. Record the actual demo interactions in an isolated
// Chrome window. Requires a recent ffmpeg with libx264, supplied via FFMPEG.
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { desks, W, H } from '../web/studio.js'
const temp = mkdtempSync(join(tmpdir(), 'hq-tour-'))
const app = await startServer({ dataDir: join(temp, 'data'), home: temp, env: {} })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
mkdirSync('release', { recursive: true })
const snaps = []
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (err) => errors.push(err.message))
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    const t = metadata.timestamp
    if (snaps.length && t - snaps.at(-1).t < 0.038) return
    const file = 'frame-' + snaps.length + '.jpg'
    writeFileSync(join(temp, file), Buffer.from(data, 'base64'))
    snaps.push({ file, t })
  })
  const wait = (ms) => page.waitForTimeout(ms)
  const click = (selector) => page.locator(selector).first().click()
  const press = (k) => page.keyboard.press(k)
  const shot = (name) => page.screenshot({ path: 'release/' + name + '.png' })
  await page.goto(app.url)
  await page.waitForSelector('#stream.on')
  await click('#modes [data-mode="demo"]')
  await click('#modeNotice')
  await click('[data-count="20"]')
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 93,
    maxWidth: 1440,
    maxHeight: 900,
    everyNthFrame: 1,
  })
  await wait(3700)
  const box = await page.locator('#studio').boundingBox()
  const sc = Math.min(box.width / W, box.height / H)
  const point = (x, y) =>
    page.mouse.click(box.x + box.width / 2 + (x - W / 2) * sc, box.y + box.height / 2 + (y - H / 2) * sc)
  await shot('Office')
  await point(desks[11].x + 51, desks[11].y + 72)
  await wait(2150)
  await press('e')
  await wait(1000)
  await press('k')
  await wait(1500)
  await press('x')
  await wait(1500)
  await press('q')
  await wait(1500)
  await press('v')
  await wait(2400)
  await press('Escape')
  await press('Escape')
  await wait(650)
  await click('[data-room="claude:a1"]')
  await wait(2200)
  await click('[data-room="codex:c1"]')
  await click('[data-view="iso"]')
  await wait(4700)
  await shot('Overview')
  await press('f')
  await wait(1100)
  await page.mouse.move(500, 420)
  await page.mouse.down()
  await page.mouse.move(684, 460, { steps: 18 })
  await page.mouse.up()
  await wait(850)
  await page.keyboard.down('a')
  await wait(740)
  await page.keyboard.up('a')
  await wait(900)
  await shot('Walkthrough')
  await click('[data-view="2d"]')
  await wait(3000)
  await cdp.send('Page.stopScreencast')
  if (errors.length) throw Error(errors.join(' '))
  console.log('Recorded frames', snaps.length, 'duration', snaps.at(-1).t - snaps[0].t)
} finally {
  await browser.close()
  await app.close()
}
writeFileSync(
  join(temp, 'frames.txt'),
  snaps
    .map(({ file, t }, i) => {
      const dt = i === snaps.length - 1 ? 0.5 : Math.min(0.8, snaps[i + 1].t - t)
      return 'file ' + file + '\nduration ' + dt.toFixed(4)
    })
    .join('\n')
)
execFileSync(
  process.env.FFMPEG || 'ffmpeg',
  [
    '-v',
    'error',
    '-threads',
    '2',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    join(temp, 'frames.txt'),
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '17',
    '-threads',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '24',
    '-movflags',
    '+faststart',
    '-y',
    'release/Office-tour.mp4',
  ],
  { stdio: 'inherit' }
)
rmSync(temp, { recursive: true, force: true })
