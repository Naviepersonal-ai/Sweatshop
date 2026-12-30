// Exercise real macOS picker presentation with an unavailable persistent
// grant. There is no source selection or screen recording in this check.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, release } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron } from 'playwright-core'
import { sampleCrew } from './live-fixtures.mjs'

if (process.platform !== 'darwin' || Number(release().split('.')[0]) < 24) {
  console.log('System window picker requires macOS 15 or newer.')
  process.exit(0)
}
const home = mkdtempSync(join(tmpdir(), 'sweatshop-system-share-'))
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  AGENT_HQ_HOME: join(home, 'hq'),
  SWEATSHOP_MUTE_VOICES: '1',
  GEMINI_CLI_HOME: home,
  CODEX_HOME: join(home, '.codex'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
}
delete env.ELECTRON_RUN_AS_NODE
let office
try {
  sampleCrew(home)
  const packaged = process.argv[2]
  office = await _electron.launch({
    executablePath: packaged ? resolve(packaged) : createRequire(import.meta.url)('electron'),
    args: packaged ? [] : [resolve('.')],
    env,
    timeout: 20000,
  })
  const page = await office.firstWindow({ timeout: 12000 })
  page.setDefaultTimeout(7500)
  await page.waitForSelector('#stream.on')
  await office.evaluate(({ app, BrowserWindow, desktopCapturer, systemPreferences }, devModule) => {
    const path = process.getBuiltinModule('node:path')
    const modulePath = app.isPackaged
      ? path.join(process.resourcesPath, 'window-picker.node')
      : devModule
    const addon = process.getBuiltinModule('node:module').createRequire(modulePath)(modulePath)
    const check = (globalThis.pickerTest = { count: 0, active: () => addon.isActive() })
    if (check.active()) throw Error('Unexpected picker on startup')
    // Only the test process sees this stub. Never mutate real permissions.
    systemPreferences.getMediaAccessStatus = () => 'denied'
    desktopCapturer.getSources = async () => {
      check.count++
      throw new Error('Unexpected enumeration')
    }
    app.focus()
    BrowserWindow.getAllWindows()[0].focus()
  }, resolve('.local/native/window-picker.node'))
  await page.click('#roster .crew[data-worker="claude:team:child1"]')
  await page.keyboard.press('v')
  await page.click('[data-pctab=live]')
  await page.waitForSelector('#pcContent .pc-activity')
  await page.click('#pcPick')
  let active = false
  for (let i = 0; i < 80; i++) {
    active = await office.evaluate(() => globalThis.pickerTest.active())
    if (active) break
    if (await page.isVisible('#pcPick')) break
    await wait(75)
  }
  assert.equal(
    await office.evaluate(() => globalThis.pickerTest.count),
    0,
    'Attempted source enumeration while denied'
  )
  assert.ok(active, 'ScreenCaptureKit did not activate the constrained picker')
  assert.equal(await page.isVisible('#pcContent .pc-activity'), true)
  assert.equal(await page.evaluate(() => document.querySelector('#pcVideo').srcObject === null), true)
  console.log(
    'macOS single-window picker active with simulated denial, no enumeration or video selection. Worker activity is visible.'
  )
} finally {
  await office?.close().catch(() => {})
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
