// Run after npm run build. Optionally pass a packaged binary path as argv[2].
import { sampleCrew } from './live-fixtures.mjs'
import { preferenceId } from '../web/preferences.js'
import { _electron } from 'playwright-core'
import { mkdtempSync, existsSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { strict as assert } from 'node:assert'

const fresh = mkdtempSync(join(tmpdir(), 'agent-hq-electron-'))
const data = join(fresh, 'test-data')
const packaged = !!process.argv[2]
const executablePath = packaged ? resolve(process.argv[2]) : createRequire(import.meta.url)('electron')
const env = {
  ...process.env,
  HOME: fresh,
  SWEATSHOP_MUTE_VOICES: '1',
  GEMINI_CLI_HOME: fresh,
  USERPROFILE: fresh,
  AGENT_HQ_HOME: data,
  CODEX_HOME: join(fresh, '.codex'),
  CLAUDE_CONFIG_DIR: join(fresh, '.claude'),
}
delete env.ELECTRON_RUN_AS_NODE
// Only the temporary desktop profile receives a photo. Check the actual
// saved JPEG after the viewer has replaced its low-resolution preview.
async function inspectSelfie(page, expectedID) {
  const first = '#album [data-photo="0"]'
  await page.locator(first).waitFor()
  assert.equal(await page.locator(first + ' strong').innerText(), 'Selfie · Wave')
  const { photos, next } = await page.evaluate(() => window.officePhotos.list())
  assert.equal(photos.length, 1)
  assert.equal(next, null)
  const { id, width, height, pose, view, selfie, thumbnail } = photos[0]
  assert.match(id, /^[0-9a-z-]+$/)
  if (expectedID) assert.equal(id, expectedID)
  assert.deepEqual([pose, view, selfie], ['wave', '2d', true])
  assert.ok(width > 320 && height > 180 && Math.max(width, height) <= 2560)
  assert.ok(thumbnail.startsWith('data:image/jpeg;base64,'))
  const jpeg = readFileSync(join(data, 'Photos', id + '.jpg'))
  assert.equal(jpeg.readUInt16BE(0), 0xffd8)
  assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9)
  await page.click(first)
  await page.waitForFunction(
    ([w, h]) => {
      const image = document.getElementById('fullShot')
      return image?.complete && image.naturalWidth === w && image.naturalHeight === h
    },
    [width, height]
  )
  const full = page.locator('#fullShot')
  assert.equal(await page.locator('#album h2').innerText(), 'Selfie · Wave')
  assert.ok(
    (await full.getAttribute('src')) === 'data:image/jpeg;base64,' + jpeg.toString('base64'),
    'Viewer did not load the saved JPEG'
  )
  const colors = await full.evaluate((image) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0, 64, 64)
    const samples = ctx.getImageData(0, 0, 64, 64).data
    const palette = new Set()
    for (let i = 0; i < samples.length; i += 4)
      palette.add(((samples[i] >> 4) << 8) | ((samples[i + 1] >> 4) << 4) | (samples[i + 2] >> 4))
    return palette.size
  })
  assert.ok(colors > 24, 'The camera saved a blank frame')
  await page.locator('#album [data-album="reveal"]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#album').waitFor({ state: 'hidden' })
  return id
}

let app
try {
  const { call, finish } = sampleCrew(fresh)
  const launch = () =>
    _electron.launch({
      executablePath,
      args: packaged ? [] : [resolve('.')],
      env,
      timeout: 20000,
    })
  app = await launch()
  const page = await app.firstWindow({ timeout: 12000 })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.name))
  page.setDefaultTimeout(7000)
  page.on('request', (req) => {
    if (
      req.url().endsWith('/api/action') ||
      /desk-chat-qa-marker|office mascot|pizza party/i.test(req.postData() || '')
    )
      errors.push('Unexpected remote chat action')
  })
  await page.waitForSelector('#stream.on')
  assert.equal(await page.title(), 'Sweatshop')
  assert.equal((await page.locator('.brand').textContent()).trim(), 'Sweatshop')
  assert.equal(await app.evaluate(({ app }) => app.getName()), 'Sweatshop')
  await page.waitForFunction(() => document.querySelectorAll('#roster .crew').length === 5)
  await page.waitForSelector('#leaderboard .board-lead[data-worker="claude:team:child4"]')
  assert.equal(await page.locator('#rooms [data-room]').count(), 3)
  await page.click('#liveBoard')
  assert.equal(await page.locator('#fullBoard .board-line').count(), 7)
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })

  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  assert.equal(await page.evaluate(() => typeof window.process), 'undefined')
  assert.equal(await page.evaluate(() => window.open('about:blank') === null), true)
  const facts = await app.evaluate(({ app, BrowserWindow, Menu, screen }) => {
    const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return {
      packaged: app.isPackaged,
      userData: app.getPath('userData'),
      sandbox: prefs.sandbox,
      isolated: prefs.contextIsolation,
      node: prefs.nodeIntegration,
      displays: screen.getAllDisplays().length,
      menu: Menu.getApplicationMenu().items.map((x) => x.label),
    }
  })
  assert.equal(facts.packaged, packaged)
  assert.equal(facts.userData, join(data, 'desktop'))
  assert.ok(facts.sandbox && facts.isolated && !facts.node)
  assert.ok(facts.displays > 0 && facts.menu.includes('Office') && facts.menu.includes('View'))
  await page.evaluate(() => {
    window.captureRequests = 0
    navigator.mediaDevices.getDisplayMedia = async () => {
      window.captureRequests++
      throw new DOMException('No screen access', 'NotAllowedError')
    }
  })
  await page.click('#roster .crew[data-worker="claude:team:child1"]')
  await page.keyboard.press('v')
  await page.locator('#pcFeed').filter({ hasText: 'npm test' }).waitFor()
  const agentMenu = page.locator('#pcAgentSelect')
  assert.equal(await agentMenu.locator('option').count(), 7)
  assert.ok(
    await agentMenu.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el
    })
  )
  await agentMenu.selectOption('claude:team:child0')
  await page.locator('#pcContent .act-console').filter({ hasText: 'Write' }).waitFor()
  assert.ok(!(await page.innerText('#pcContent')).includes('npm test'))
  call('child0', 'active-child', 'Bash')
  await page.locator('#pcContent .act-console').filter({ hasText: 'npm test' }).waitFor()
  await agentMenu.selectOption('claude:team:child1')
  await page.locator('#pcContent .act-console').filter({ hasText: 'npm test' }).waitFor()
  // These workers have no tool images or desktop access. Their snapshots
  // should contain only their own filtered reports, even after switching.
  await page.click('#pcSnapshots')
  const report = page.locator('#pcContent canvas[data-source="report"]')
  await report.waitFor()
  assert.match(await report.getAttribute('aria-label'), /Report snapshot.*Bash.*npm test/)
  assert.doesNotMatch(await report.getAttribute('aria-label'), /PRIVATE_TEST_PAYLOAD/)
  assert.ok(await report.evaluate((canvas) => canvas.width > 0 && canvas.height > 0))
  const previous = await report.elementHandle()
  await agentMenu.selectOption('claude:team:child2')
  await report.waitFor()
  assert.match(await report.getAttribute('aria-label'), /Report snapshot.*Read/)
  assert.doesNotMatch(await report.getAttribute('aria-label'), /npm test|PRIVATE_TEST_PAYLOAD/)
  assert.ok(await previous.evaluate((canvas) => !canvas.isConnected && !canvas.width && !canvas.height))
  await previous.dispose()
  await agentMenu.selectOption('claude:team:child1')
  await report.waitFor()
  assert.match(await report.getAttribute('aria-label'), /npm test/)
  await page.click('[data-pctab=live]')
  await page.locator('#pcContent .act-console').filter({ hasText: 'npm test' }).waitFor()
  assert.equal(await page.evaluate(() => window.captureRequests), 0)
  await page.click('[data-pctab=events]')
  await page.waitForSelector('#pcEvents .event')
  await page.click('[data-pctab=terminal]')
  await page.click('#monitor [data-action=openChat]')
  await page.fill('#message', 'What are you doing? desk-chat-qa-marker')
  await page.press('#message', 'Enter')
  await page.waitForSelector('#chatLog .from-worker')
  assert.ok((await page.innerText('#chatLog')).includes('Bash'))
  await page.click('[data-action=pcNext]')
  await page.waitForFunction(
    () => !document.querySelector('#chatLog').textContent.includes('desk-chat-qa-marker')
  )
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const callMenu = (label) =>
    app.evaluate(({ Menu }, text) => {
      const item = Menu.getApplicationMenu()
        .items.flatMap((x) => x.submenu?.items || [])
        .find((i) => i.label === text)
      if (!item) throw new Error('Missing menu item ' + text)
      item.click()
    }, label)
  const modelState = await page.evaluate(() => window.characterChat.status())
  if (process.env.SWEATSHOP_CHECK_MODEL || process.env.SWEATSOP_CHECK_MODEL)
    assert.equal(modelState.engine, 'Qwen 2.5')
  if (modelState.available) {
    await page.click('#roster .crew[data-worker="claude:team:child3"]')
    await page.keyboard.press('t')
    await page.fill('#message', 'What animal should be our office mascot? Give it a funny name.')
    await page.press('#message', 'Enter')
    await page.waitForSelector('#chatLog .from-worker .reply-mark', { timeout: 24000 })
    await page.waitForSelector('.speech-bubble[data-speaker="claude:team:child3"]')
    const words = await page.innerText('#chatLog .from-worker p')
    assert.ok(words.length > 2 && !words.includes('[end of text]'))
    await page.waitForTimeout(250)
    await page.screenshot({ path: '.local/native-private.png', scale: 'css' })
    await page.click('#openPublic')
    await page.fill('#publicInput', 'Office pizza party! Pick your favorite topping and tell us why.')
    await page.press('#publicInput', 'Enter')
    await page.waitForFunction(() => document.querySelectorAll('.public-reply').length === 3, null, {
      timeout: 66000,
    })
    assert.ok((await page.locator('#publicLog .reply-mark').count()) >= 1)
    assert.ok(!(await page.innerText('#publicLog')).includes('office mascot'))
    await page.waitForSelector('.speech-bubble')
    await page.waitForTimeout(250)
    await page.screenshot({ path: '.local/native-public.png', scale: 'css' })
    console.log(
      'Local AI passed with ' +
        modelState.engine +
        ' · private reply and 3 public replies, ' +
        (await page.locator('#publicLog .reply-mark').count()) +
        ' generated'
    )
    await page.click('#clearPublic')
    await page.click('#leavePublic')
  }
  // These orders are handled locally even when the packaged model is active.
  assert.equal(await page.evaluate(() => typeof window.officeVoice.speak), 'function')
  assert.equal(await page.evaluate(() => window.officeVoice.enabled()), false)
  await page.click('#roster .crew[data-worker="claude:team:child1"]')
  await page.keyboard.press('i')
  await page.waitForSelector('#guestText', { timeout: 14000 })
  await page.fill('#guestText', 'get out')
  await page.press('#guestText', 'Enter')
  await page.locator('#guestMessages [data-guest-replay]').filter({ hasText: 'heading out' }).waitFor()
  await page.waitForSelector('#inviteList')
  await page.click('#returnFloor')
  await page.keyboard.press('m')
  await page.fill('#managerInput', 'pause patrol')
  await page.press('#managerInput', 'Enter')
  await page.locator('#managerLog .ellis-line').filter({ hasText: 'Holding position' }).waitFor()
  await page.click('[data-ellis-action="desk"]')
  await page.locator('#managerBadge').filter({ hasText: 'Desk duty' }).waitFor()
  await page.keyboard.press('h')
  await page.locator('#bossManager').filter({ hasText: 'Desk duty' }).waitFor()
  assert.equal(await page.locator('#deskCrew .deskRow').count(), 5)
  assert.match(await page.innerText('#deskNumbers'), /5 \/ 20/)
  await page.keyboard.press('h')
  await page.locator('#bossView').waitFor({ state: 'hidden' })
  await page.keyboard.press('m')
  await page.click('[data-ellis-action="fire"]')
  await page.locator('#managerBadge').filter({ hasText: 'Fired' }).waitFor()
  assert.ok(await page.locator('[data-ellis-action="whip"]').isDisabled())
  await page.click('[data-ellis-action="rehire"]')
  await page.locator('#managerLog .ellis-line').filter({ hasText: 'Rehired' }).waitFor()
  await page.click('#closeManager')
  console.log(
    'Desktop game orders passed · local voice bridge, escorted entry, dismissal, patrol pause, both desks, firing and rehiring Ellis'
  )
  await callMenu('Keyboard controls')
  const controls = page.locator('dialog[open] kbd')
  await controls.filter({ hasText: /^H$/ }).waitFor()
  assert.equal(await controls.filter({ hasText: /^J$/ }).count(), 0)
  await page.keyboard.press('Escape')
  // The native bridge ignores menu requests while a modal is still open.
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await callMenu('Connections…')
  await page.locator('dialog[open] [data-config=probe]').click()
  await page.locator('dialog [role=status]').filter({ hasText: 'Relay reached' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  for (const provider of ['codex', 'claude', 'gemini']) {
    const ok = await page.evaluate(
      async (p) =>
        (
          await fetch('/api/probe', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + sessionStorage.getItem('hq-session'),
            },
            body: JSON.stringify({ provider: p }),
          })
        ).json(),
      provider
    )
    assert.equal(ok.ok, true, provider + ' relay probe failed')
  }
  await page.locator('#modes [data-mode=demo]').click()
  await page.waitForSelector('#modeNotice')
  // Demo is local. Camera controls, saving and inspecting the photo must
  // all work over the desktop bridge with no HTTP requests.
  let photoRequests = 0
  const countPhotoRequests = (req) => {
    if (/^https?:/.test(req.url())) photoRequests++
  }
  page.on('request', countPhotoRequests)
  await page.keyboard.press('2')
  await page.waitForSelector('#viewfinder')
  await page.click('#flipLens')
  await page.click('[data-pose="wave"]')
  await page.click('#shutter')
  await page.waitForSelector('#recentShot img')
  await page.click('#recentShot')
  const selfieID = await inspectSelfie(page)
  await page.keyboard.press('Escape')
  await page.locator('#viewfinder').waitFor({ state: 'hidden' })
  page.off('request', countPhotoRequests)
  assert.equal(photoRequests, 0, 'Unexpected network request during camera use')
  if (!(await page.locator('#sidebar').isVisible())) await page.click('#toggleCrew')
  await page.locator('.crew').first().click()
  await page.keyboard.press('k')
  assert.equal(await page.inputValue('#message'), 'good job')
  await page.keyboard.press('x')
  assert.equal(await page.inputValue('#message'), 'lock the fuck in')
  await page.locator('#message').fill('demo keyboard')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
  assert.equal(await page.inputValue('#message'), '')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await callMenu('3D overview')
  await page.waitForFunction(
    () =>
      document.querySelector('[data-view=iso].active') &&
      !!document.querySelector('canvas')?.getContext('webgl2')?.drawingBufferWidth
  )
  await callMenu('First person')
  await page.waitForSelector('[data-view=first].active')
  await callMenu('2D floor')
  await page.waitForSelector('[data-view="2d"].active')
  const visible = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())
  await callMenu('Move to next display')
  await page.waitForTimeout(450)
  const supportsTray = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.close()
    return !window.isDestroyed()
  })
  assert.ok(supportsTray, 'Tray was unavailable')
  assert.equal(await visible(), false)
  await callMenu('Show office')
  assert.equal(await visible(), true)
  // This three-room fixture is below the six-room threshold for close buttons.
  const closedID = preferenceId('codex:batch')
  await page.evaluate((id) => window.officeGame.save('closedLive', [id]), closedID)
  await page.waitForFunction((id) => window.officeGame.read().closedLive?.[0] === id, closedID)
  await app.close()
  app = null
  assert.ok(!existsSync(join(data, 'bridge', 'endpoint.json')))
  const bounds = JSON.parse(readFileSync(join(data, 'window.json'), 'utf8'))
  assert.ok(bounds.width >= 750 && bounds.height >= 530)
  const game = readFileSync(join(data, 'game.json'), 'utf8')
  assert.deepEqual(JSON.parse(game).closedLive, [closedID])
  assert.ok(
    !/PRIVATE_TEST_PAYLOAD|desk-chat-qa-marker|office mascot|pizza party|demo keyboard|codex:|claude:|gemini:/i.test(
      game
    )
  )
  assert.deepEqual(errors, [])
  finish('child4')
  app = await launch()
  const again = await app.firstWindow({ timeout: 12000 })
  await again.waitForSelector('#leaderboard .board-lead[data-worker="claude:team:child3"]', {
    timeout: 10000,
  })
  assert.equal(await again.locator('#leaderboard .board-lead').count(), 1)
  assert.equal(await again.locator('#leaderboard .board-lead .board-calls').textContent(), '4')
  await again.keyboard.press('3')
  await inspectSelfie(again, selfieID)
  assert.deepEqual(await again.evaluate(() => window.officeGame.read().closedLive), [closedID])
  assert.equal(await again.locator('#rooms [data-room="codex:batch"]').count(), 0)
  await again.click('#summonRooms')
  await again.click('[data-summon-room="codex:batch"]')
  await again.waitForSelector('#rooms .active[data-room="codex:batch"]')
  await app.close()
  app = null

  console.log(
    'Desktop smoke passed · ' +
      (packaged ? 'packaged' : 'development') +
      ' · ' +
      facts.displays +
      ' display(s) · auto-discovery, leaderboard, offline finish and closed tabs across restart, isolated renderer, native menus, relay probes, cameras, persisted JPEG selfie, live monitor, local chat, tray and shutdown'
  )
} catch (error) {
  console.error(
    String(error.stack || error)
      .replace(/[0-9a-f]{64}/g, '[private token]')
      .slice(0, 1800)
  )
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
  rmSync(fresh, { recursive: true, force: true, maxRetries: 3 })
}
