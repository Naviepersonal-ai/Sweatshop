// Exercise Electron's actual macOS permission flow without querying or capturing the desktop.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

// Runs in the temporary Electron app, with the production preload and picker.
function fixture({ origin, preload, picker }) {
  const { app, BrowserWindow, ipcMain } = require('electron')
  const { bindWindowPicker } = require(picker)
  app.enableSandbox()
  app.whenReady().then(() => {
    const win = new BrowserWindow({
      width: 420,
      height: 240,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    const contents = win.webContents
    const { session } = contents
    const results = (globalThis.results = { permissions: [], displays: [], sources: [] })
    const register = session.setDisplayMediaRequestHandler.bind(session)
    let displayHandler
    session.setDisplayMediaRequestHandler = (handler) => {
      displayHandler = handler
    }
    const pick = bindWindowPicker({
      win,
      BrowserWindow,
      origin,
      ipcMain,
      desktopCapturer: {
        async getSources(options) {
          results.sources.push(options)
          return [{ id: 'window:999999999:0', name: 'Synthetic editor' }]
        },
      },
    })
    if (!displayHandler) throw Error('Missing window picker')
    register((request, done) => {
      const { frame, securityOrigin, userGesture, videoRequested, audioRequested } = request
      displayHandler(request, (grant) => {
        results.displays.push({
          main: frame === contents.mainFrame,
          securityOrigin,
          userGesture,
          videoRequested,
          audioRequested,
          grant,
        })
        // Never forward a grant to Chromium, even if the app would approve.
        done(null)
      })
    })
    session.setPermissionCheckHandler(() => false)
    session.setPermissionRequestHandler((source, permission, decide, details) => {
      if (permission !== 'display-capture') return decide(false)
      pick(source, details, (allow) => {
        const { isMainFrame, securityOrigin, requestingUrl, mediaTypes } = details
        results.permissions.push({ isMainFrame, securityOrigin, requestingUrl, mediaTypes, allow })
        decide(allow)
      })
    })
    win.loadURL(origin + '/')
  })
}

if (process.platform !== 'darwin') {
  console.log('Skipped the macOS window picker on this platform.')
  process.exit(0)
}
const fresh = mkdtempSync(join(tmpdir(), 'sweatshop-share-'))
const server = createServer((req, res) => {
  if (req.url === '/share.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' })
    return res.end(readFileSync(new URL('../web/share.js', import.meta.url)))
  }
  res.writeHead(200, { 'Content-Type': 'text/html' })
  res.end(`<!doctype html><button id="other">Other</button>
    <button id="share" data-share-window>Share window</button>
    <button id="audio" data-share-window>Request audio</button><video></video>
    <script type="module">
      import { createWindowShare } from '/share.js'
      const share = createWindowShare({
        video: document.querySelector('video'),
        changed: ({state}) => document.body.dataset.state = state
      })
      document.querySelector('#other').onclick = document.querySelector('#share').onclick = share.start
      document.querySelector('#audio').onclick = async () => {
        document.body.dataset.state = 'picking'
        try {
          await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
        } catch {
          document.body.dataset.state = 'error'
        }
      }
    </script>`)
})
let app
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const paths = { origin, preload: resolve('desktop/preload.cjs'), picker: resolve('desktop/share.cjs') }
  const entry = join(fresh, 'fixture.cjs')
  writeFileSync(entry, `'use strict'\n;(${fixture})(${JSON.stringify(paths)})`)
  const env = { ...process.env, HOME: fresh, USERPROFILE: fresh }
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: ['--user-data-dir=' + fresh, entry],
    env,
    timeout: 15000,
  })
  const page = await app.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(5000)
  await page.waitForFunction(() => window.officeShare?.supported)
  // Playwright's emulated document focus can precede native window focus.
  await app.evaluate(async ({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win.isFocused()) return
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Test window did not receive focus')), 3000)
      win.once('focus', () => {
        clearTimeout(timeout)
        resolve()
      })
      app.focus()
      win.focus()
    })
  })
  const click = async (selector) => {
    await page.click(selector)
    await page.waitForSelector('body[data-state="error"]')
    return app.evaluate(() => globalThis.results)
  }
  const video = {
    isMainFrame: true,
    securityOrigin: origin + '/',
    requestingUrl: origin + '/',
    mediaTypes: ['video'],
  }
  const other = await click('#other')
  assert.deepEqual(other, { permissions: [{ ...video, allow: false }], sources: [], displays: [] })
  const audio = await click('#audio')
  assert.deepEqual(audio.sources, [])
  assert.deepEqual(audio.displays, [])
  assert.deepEqual(audio.permissions[1], { ...video, mediaTypes: ['audio', 'video'], allow: false })
  const [sheet] = await Promise.all([
    app.waitForEvent('window', { timeout: 6000 }),
    page.click('#share'),
  ])
  sheet.setDefaultTimeout(5000)
  await sheet.waitForURL(/window-picker\.html$/)
  const choice = sheet.getByRole('button', { name: 'Synthetic editor' })
  await choice.waitFor()
  assert.equal(await sheet.evaluate(() => typeof window.officeShare), 'undefined')
  await choice.evaluate((button) => button.click())
  assert.deepEqual(await app.evaluate(() => globalThis.results.displays), [])
  await choice.click()
  await page.waitForSelector('body[data-state="error"]')
  const { permissions, displays, sources } = await app.evaluate(() => globalThis.results)
  assert.deepEqual(permissions[2], { ...video, allow: true })
  assert.deepEqual(
    sources.map((s) => s.types),
    [['window']]
  )
  assert.deepEqual(displays, [
    {
      main: true,
      securityOrigin: origin + '/',
      userGesture: true,
      videoRequested: true,
      audioRequested: false,
      grant: { video: { id: 'window:999999999:0', name: 'Selected window' } },
    },
  ])
  console.log('Electron window sharing passed with synthetic windows and capture disabled.')
} finally {
  if (app) await app.close()
  server.close()
  rmSync(fresh, { recursive: true, force: true, maxRetries: 3 })
}
