// Playwright uses a throwaway browser origin and local fixture recordings.
// This check never opens Finder, modifies an installed profile or runs a worker.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatsop-gear-'))
const dataDir = join(home, 'app')
const workerKey = 'claude:team:child0'
const prefix = 'data:image/jpeg;base64,'
let app, browser

// Require a decoded full-size frame. The album displays the thumbnail first.
async function photo(page, index, title) {
  const tile = page.locator('#album [data-photo="' + index + '"]')
  await tile.waitFor()
  assert.equal(await tile.locator('strong').textContent(), title)
  await tile.click()
  await page.waitForFunction(() => {
    const image = document.getElementById('fullShot')
    return image?.complete && image.naturalWidth > 320
  })
  assert.equal(await page.textContent('#album h2'), title)
  const shot = await page.locator('#fullShot').evaluate((img) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const c = canvas.getContext('2d')
    c.drawImage(img, 0, 0, 64, 64)
    const data = c.getImageData(0, 0, 64, 64).data
    const colors = new Set()
    for (let i = 0; i < data.length; i += 4)
      colors.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4))
    return { width: img.naturalWidth, height: img.naturalHeight, colors: colors.size, image: img.src }
  })
  assert.ok(shot.image.startsWith(prefix))
  assert.ok(shot.height > 180 && Math.max(shot.width, shot.height) <= 2560)
  assert.ok(shot.colors > 24, 'The camera saved a blank frame')
  return shot.image
}

async function collectionSizes(page) {
  return page.evaluate(async () => {
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open('sweatsop-camera')
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
    try {
      const names = ['album', 'frames']
      const transaction = db.transaction(names)
      return await Promise.all(
        names.map(
          (name) =>
            new Promise((ok, fail) => {
              const req = transaction.objectStore(name).count()
              req.onsuccess = () => ok(req.result)
              req.onerror = () => fail(req.error)
            })
        )
      )
    } finally {
      db.close()
    }
  })
}

try {
  const { canary } = sampleCrew(home)
  app = await startServer({ home, dataDir, env: {} })
  async function evidence() {
    const response = await fetch(app.origin + '/api/snapshot', {
      headers: { Authorization: 'Bearer ' + app.url.split('#')[1] },
    })
    assert.ok(response.ok)
    const { agents } = await response.json()
    assert.ok(!JSON.stringify(agents).includes(canary))
    return agents
      .map(
        ({ key, name, seat, state, lastAt, kind, tool, completed, history, calls, rank, crowned }) => ({
          key,
          name,
          seat,
          state,
          lastAt,
          kind,
          tool,
          completed,
          history,
          calls,
          rank,
          crowned,
        })
      )
      .sort((a, b) => a.key.localeCompare(b.key))
  }

  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(16000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.name))
  await page.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === app.origin))
      return route.continue()
    // The only expected POST is the periodic empty-object discovery check.
    // Reject controls, relay traffic and any attempt to transmit image bytes.
    const discovery =
      url.pathname === '/api/discover' && request.method() === 'POST' && request.postData() === '{}'
    const read =
      request.method() === 'GET' &&
      (!url.pathname.startsWith('/api/') ||
        ['/api/events', '/api/snapshot', '/api/speech'].includes(url.pathname))
    const headers = Object.values(request.headers()).join(' ')
    if (
      url.origin !== app.origin ||
      (!read && !discovery) ||
      url.search ||
      /image\/jpeg;base64|\/9j\//.test(headers)
    ) {
      errors.push('Unexpected request, photo upload or agent control')
      return route.abort()
    }
    return route.continue()
  })
  const click = (selector) => page.click(selector)
  const press = (code) => page.keyboard.press(code)
  const visible = (selector) => page.locator(selector).waitFor()
  const hidden = (selector) => page.locator(selector).waitFor({ state: 'hidden' })
  const count = (selector, n) =>
    page.waitForFunction(([sel, size]) => document.querySelectorAll(sel).length === size, [selector, n])
  const text = (selector, value) => page.locator(selector).filter({ hasText: value }).waitFor()
  const albumTiles = '#album [data-photo]'
  const closeAlbum = async () => {
    await press('Escape')
    await hidden('#album')
  }
  const closeCamera = async () => {
    await press('Escape')
    await hidden('#viewfinder')
  }

  await page.goto(app.url)
  await visible('#stream.on')
  await visible('#rooms .active[data-room="claude:team"]')
  await count('#roster .crew', 5)
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.evaluate(() => typeof window.officePhotos), 'undefined')
  const before = await evidence()
  assert.equal(before.length, 7)
  const target = before.find((a) => a.key === workerKey)
  assert.ok(target)
  assert.deepEqual(
    await page.locator('#inventory .slot').evaluateAll((buttons) => buttons.map((b) => b.id)),
    ['slot-whip', 'slot-camera', 'slot-album']
  )
  for (const id of ['whip', 'camera', 'album']) await visible('#slot-' + id)
  await press('1')
  await visible('#whipHud')
  assert.equal(await page.getAttribute('#slot-whip', 'aria-pressed'), 'true')
  await press('Escape')
  await hidden('#whipHud')
  await click('#roster [data-worker="' + workerKey + '"]')
  await text('#facts h2', target.name)
  await press('q')
  await text('#whipStatus', 'Walking to ' + target.name)
  await text('#whipStatus', 'Hit · ' + target.name)
  assert.deepEqual(await evidence(), before, 'An animated hit changed provider evidence or ranking')
  await press('Escape')
  await hidden('#whipHud')
  assert.equal(await page.getAttribute('#slot-whip', 'aria-pressed'), 'false')

  await click('#slot-camera')
  await visible('#viewfinder')
  await hidden('#thirds')
  await click('[data-kit="grid"]')
  await visible('#thirds')
  await click('#flipLens')
  await text('#lensLabel', 'SELFIE')
  await count('#poses [data-pose]', 4)
  await press('p')
  await visible('[data-pose="peace"][aria-pressed="true"]')
  await click('[data-pose="flex"]')
  await visible('[data-pose="flex"][aria-pressed="true"]')
  await click('[data-lens="1.3"]')
  await visible('[data-lens="1.3"][aria-pressed="true"]')

  // Escape first cancels the pending timer and leaves the camera equipped.
  await click('#camTimer')
  await text('#camTimer', '3s')
  await click('#shutter')
  await visible('#countdown')
  await press('Escape')
  await hidden('#countdown')
  await visible('#viewfinder')
  await count('#recentShot img', 0)
  await press('Space')
  await visible('#countdown')
  await text('#photoStatus', 'Saved to album')
  await hidden('#countdown')
  await visible('#recentShot img')
  await click('#camTimer')
  await text('#camTimer', '10s')
  await click('#camTimer')
  await text('#camTimer', 'Off')
  await click('#recentShot')
  await visible('#album')
  await count(albumTiles, 1)
  const selfie = await photo(page, 0, 'Selfie · Flex')
  await closeAlbum()
  await closeCamera()
  assert.deepEqual(await collectionSizes(page), [1, 1])

  // Render one real WebGL frame and require a different full-size photograph.
  const oldLayer = await page.waitForSelector('.office-speech', { state: 'attached' })
  await click('#views [data-view="iso"]')
  await oldLayer.waitForElementState('hidden')
  await page.waitForFunction(
    () =>
      document.querySelector('#views [data-view="iso"].active') &&
      document.querySelector('.office-speech') &&
      document.querySelector('#studio').getContext('webgl2')?.drawingBufferWidth
  )
  await press('2')
  await visible('#viewfinder')
  await text('#lensLabel', 'OFFICE')
  await click('#shutter')
  await text('#photoStatus', 'Saved to album')
  await closeCamera()
  await press('3')
  await visible('#album')
  await count(albumTiles, 2)
  const office = await photo(page, 0, 'Office · 3D')
  assert.ok(office !== selfie, '3D capture reused the 2D frame')
  await closeAlbum()
  assert.deepEqual(await collectionSizes(page), [2, 2])

  // A fresh renderer at the same origin must restore the gallery. Exercise
  // cancellation and explicit deletion against the isolated browser store.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await visible('#stream.on')
  await click('#slot-album')
  await visible('#album')
  await count(albumTiles, 2)
  assert.ok((await photo(page, 0, 'Office · 3D')) === office, '3D photo changed after reload')
  await click('#album [data-album="remove"]')
  await visible('#confirmTrash')
  await click('#album [data-album="cancel"]')
  await hidden('#confirmTrash')
  assert.deepEqual(await collectionSizes(page), [2, 2])
  const remove = async () => {
    await click('#album [data-album="remove"]')
    await click('#album [data-album="trash"]')
  }
  await remove()
  await count(albumTiles, 1)
  assert.ok(
    (await photo(page, 0, 'Selfie · Flex')) === selfie,
    'Wrong selfie after deleting another picture'
  )
  await remove()
  await visible('#album .album-empty')
  assert.deepEqual(await collectionSizes(page), [0, 0])
  await closeAlbum()
  assert.ok(
    !(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes(prefix)
  )
  assert.deepEqual(await evidence(), before)
  assert.deepEqual(errors, [])
  console.log(
    'Gear browser passed · three slots, walk-up hit, unchanged scores, timer and grid, posed selfie, 3D photo, reload, deletion and local isolation'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
