// Opt-in macOS test. Build first. Pass a packaged executable as argv[2] to
// exercise the exact app granted Screen Recording access in System Settings.
// Only our second process's uniquely named, verified window can be selected.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { sampleCrew } from './live-fixtures.mjs'

function testPattern(title) {
  const { app, BrowserWindow } = require('electron')
  app.enableSandbox()
  app.whenReady().then(() => {
    const win = (globalThis.pattern = new BrowserWindow({
      x: 10,
      y: 40,
      width: 220,
      height: 150,
      title,
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
    }))
    const html = `<!doctype html><title>${title}</title>
      <style>body { background: red; animation: pattern 1s steps(1) infinite }
      @keyframes pattern { 50% { background: lime } }</style>`
    win.loadURL('data:text/html,' + encodeURIComponent(html))
  })
}

if (process.platform !== 'darwin') {
  console.log('Skipped the macOS window video test on this platform.')
  process.exit(0)
}
const home = mkdtempSync(join(tmpdir(), 'sweatshop-share-video-'))
const electron = createRequire(import.meta.url)('electron')
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  AGENT_HQ_HOME: join(home, 'test-data'),
  SWEATSHOP_MUTE_VOICES: '1',
  GEMINI_CLI_HOME: home,
  CODEX_HOME: join(home, '.codex'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
}
delete env.ELECTRON_RUN_AS_NODE
const title = 'Pattern-' + randomUUID()
let pattern, office
try {
  sampleCrew(home)
  const entry = join(home, 'pattern.cjs')
  writeFileSync(entry, `'use strict'\n;(${testPattern})(${JSON.stringify(title)})`)
  pattern = await _electron.launch({
    executablePath: electron,
    args: ['--user-data-dir=' + join(home, 'pattern'), entry],
    env,
    timeout: 15000,
  })
  const target = await pattern.firstWindow({ timeout: 10000 })
  await target.waitForFunction((name) => document.title === name, title)
  const source = await pattern.evaluate(() => globalThis.pattern.getMediaSourceId())
  assert.match(source, /^window:[1-9]\d*:[01]$/)
  const id = 'window:' + source.split(':')[1] + ':0'
  const packaged = process.argv[2]
  office = await _electron.launch({
    executablePath: packaged ? resolve(packaged) : electron,
    args: packaged ? [] : [resolve('.')],
    env,
    timeout: 20000,
  })
  const page = await office.firstWindow({ timeout: 12000 })
  page.setDefaultTimeout(10000)
  await page.waitForSelector('#stream.on')
  await office.evaluate(
    ({ app, BrowserWindow, desktopCapturer, systemPreferences }, { id, title }) => {
      const status = systemPreferences.getMediaAccessStatus('screen')
      if (status !== 'granted') throw Error('Screen Recording status for this executable is ' + status)
      const win = BrowserWindow.getAllWindows()[0]
      app.focus()
      win.focus()
      const check = (globalThis.patternCheck = { found: false, scans: 0 })
      const enumerate = desktopCapturer.getSources.bind(desktopCapturer)
      desktopCapturer.getSources = async (options) => {
        if (
          options.types.join(',') !== 'window' ||
          options.thumbnailSize?.width !== 0 ||
          options.thumbnailSize?.height !== 0
        )
          throw Error('Unexpected request for screens or thumbnails')
        // On the first attempt, simulate macOS taking focus for its prompt.
        if (++check.scans === 1) win.blur()
        const matches = (await enumerate(options)).filter((s) => s.id === id && s.name === title)
        check.found = matches.length === 1
        // Cancel before the empty-list fallback can present a system
        // chooser if the exact test window disappeared.
        if (!check.found) win.hide()
        return check.found ? matches : []
      }
    },
    { id, title }
  )
  await page.click('#roster .crew[data-worker="claude:team:child1"]')
  await page.keyboard.press('v')
  await page.click('[data-pctab=live]')
  await page.evaluate(() => {
    const media = navigator.mediaDevices
    const capture = media.getDisplayMedia.bind(media)
    media.getDisplayMedia = async (options) => {
      delete window.patternFailure
      try {
        const stream = await capture(options)
        window.patternStream = stream
        window.patternTrack = stream.getVideoTracks()[0]
        return stream
      } catch (error) {
        window.patternFailure = error.name
        throw error
      }
    }
  })
  async function focus(view) {
    const handle = await office.browserWindow(view)
    try {
      await office.evaluate(({ app }, win) => {
        app.focus()
        win.focus()
      }, handle)
      for (let i = 0; i < 60; i++) {
        if (await handle.evaluate((win) => win.isFocused())) return
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw Error('The test window could not receive macOS focus. Run with the desktop active.')
    } finally {
      await handle.dispose()
    }
  }
  async function openPicker() {
    await page.waitForSelector('#pcPick')
    await focus(page)
    const [chooser] = await Promise.all([
      office.waitForEvent('window', { timeout: 10000 }),
      page.click('#pcPick'),
    ]).catch(async (error) => {
      const status = await office.evaluate(({ BrowserWindow, systemPreferences }) => ({
        focused: !!BrowserWindow.getFocusedWindow(),
        screen: systemPreferences.getMediaAccessStatus('screen'),
        scans: globalThis.patternCheck.scans,
      }))
      const result = await page.evaluate(async () => ({
        outcome: await window.officeShare.outcome(),
        failure: window.patternFailure,
      }))
      throw Error('Test chooser did not open ' + JSON.stringify({ status, result }), { cause: error })
    })
    chooser.setDefaultTimeout(10000)
    await chooser.waitForURL(/\/window-picker\.html(?:[?#].*)?$/)
    const item = chooser.locator('#windows button').filter({ hasText: title })
    await item.waitFor()
    await focus(chooser)
    assert.equal(await chooser.locator('#windows button').count(), 1)
    return { chooser, item }
  }
  const first = await openPicker()
  await Promise.all([first.chooser.waitForEvent('close'), first.chooser.click('#cancel')])
  await page.waitForSelector('#pcPick')
  assert.equal(await page.evaluate(() => !!window.patternTrack), false)
  const { chooser, item } = await openPicker()
  const scans = await office.evaluate(() => globalThis.patternCheck.scans)
  await chooser.click('#refresh')
  await chooser.fill('#filter', title)
  await item.waitFor()
  assert.ok((await office.evaluate(() => globalThis.patternCheck.scans)) > scans)
  // Simulate an overlapping editor at selection time. Keep the real
  // video capture restricted to the synthetic test window above.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await Promise.all([chooser.waitForEvent('close'), item.click()])
  await page.waitForFunction(() => window.patternTrack?.enabled === false)
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  try {
    await page.waitForFunction(
      () => {
        const video = document.querySelector('#pcVideo')
        if (!video?.videoWidth || video.hidden || video.paused || video.readyState < 2) return false
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const ctx = canvas.getContext('2d')
        ctx.drawImage(video, video.videoWidth >> 1, video.videoHeight >> 1, 1, 1, 0, 0, 1, 1)
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
        if (r > 170 && g < 80 && b < 80) window.sawRed = true
        if (g > 170 && r < 80 && b < 80) window.sawGreen = true
        return window.sawRed && window.sawGreen
      },
      null,
      { polling: 100 }
    )
  } catch {
    const picker = await office.evaluate(() => globalThis.patternCheck)
    const video = await page.evaluate(() => ({
      error: window.patternFailure,
      surface: window.patternTrack?.getSettings().displaySurface,
      track: window.patternTrack?.readyState,
      playing: !document.querySelector('#pcVideo')?.paused,
      sawRed: !!window.sawRed,
      sawGreen: !!window.sawGreen,
    }))
    throw Error('No moving test pattern ' + JSON.stringify({ picker, video }))
  }
  assert.equal(await page.evaluate(() => window.patternTrack.getSettings().displaySurface), 'window')
  await page.click('#pcStop')
  await page.waitForFunction(
    () => window.patternTrack.readyState === 'ended' && !document.querySelector('#pcVideo').srcObject
  )
  console.log('Live window decoded both colors from the synthetic window and stopped the video track.')

  // Exercise single-shot capture through the same ID- and title-restricted
  // picker. The previous ended track cannot satisfy the new stop check.
  await page.evaluate(() => {
    delete window.patternStream
    delete window.patternTrack
  })
  await page.click('#pcSnapshots')
  const snapshot = await openPicker()
  await Promise.all([snapshot.chooser.waitForEvent('close'), snapshot.item.click()])
  const still = await page.waitForSelector('#pcContent canvas[data-source=window]')
  await page.waitForFunction(() => {
    const video = document.querySelector('#pcVideo')
    return (
      window.patternTrack?.readyState === 'ended' &&
      window.patternStream.getTracks().every((track) => track.readyState === 'ended') &&
      !window.patternStream.active &&
      video.paused &&
      !video.srcObject
    )
  })
  assert.ok(
    await still.evaluate((canvas) => {
      const ctx = canvas.getContext('2d')
      const [r, g, b] = ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data
      return (r > 170 && g < 80 && b < 80) || (g > 170 && r < 80 && b < 80)
    }),
    'Expected a red or green snapshot from the test window'
  )
  await page.click('#pcDiscard')
  await page.waitForFunction(
    (canvas) => !canvas.isConnected && canvas.width === 0 && canvas.height === 0,
    still
  )
  await still.dispose()
  console.log('Snapshot matched the generated pattern, ended capture and cleared its canvas on discard.')
} finally {
  await office?.close().catch(() => {})
  await pattern?.close().catch(() => {})
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
