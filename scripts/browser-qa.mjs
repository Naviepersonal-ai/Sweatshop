// Use fresh profiles. External responses use a local test protocol unless
// the optional public connectivity check is explicitly enabled.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, _electron } from 'playwright-core'
import { startServer } from '../server/index.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatshop-browser-'))
const errors = []
let server, app, browser
async function testDesk(page, desktop) {
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  const press = (k) => page.keyboard.press(k),
    click = (s) => page.locator(s).first().click()
  const show = (s) => page.locator(s).first().waitFor()
  const hide = (s) => page.locator(s).first().waitFor({ state: 'hidden' })
  const shot = async (name) => {
    if (process.env.SWEATSHOP_PREVIEWS && !desktop) {
      mkdirSync('.local', { recursive: true })
      await page.screenshot({ path: '.local/' + name + '.png' })
    }
  }
  await show('#stream.on')
  await click('[data-mode=demo]')
  await show('#roster .crew')
  await press('h')
  await show('#browseDesk')
  await press('u')
  await show('#dbStart')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'dbAddress')
  await shot('Executive-browser')
  const input = page.locator('#dbAddress')
  await input.fill('file:///no')
  await press('Enter')
  await show('#dbNote')
  await click('[data-db="0"]')
  await show('.dash-play')
  await click('.dash-play')
  await hide('.dash-screen')
  await page.keyboard.down('a')
  await page.waitForTimeout(260)
  await page.keyboard.up('a')
  await page.waitForFunction(() => document.querySelector('.dash-time span').textContent !== '45s')
  await shot('Inbox-Dash')
  await press('Space')
  await show('.dash-screen')
  await press('r')
  await hide('.dash-screen')
  await press('Escape')
  await show('#dbStart')
  assert.equal(await page.locator('.desk-arcade').count(), 0)
  await press('Escape')
  await hide('#deskBrowser')
  await show('#bossView')
  await click('#browseDesk')
  await show('#dbStart')
  if (!desktop) {
    await page.evaluate(() => {
      window.open = (...args) => {
        window.opened = args
      }
    })
    await input.fill('stars and planets')
    await press('Enter')
    assert.deepEqual(await page.evaluate(() => window.opened), [
      'https://www.google.com/search?q=stars%20and%20planets',
      '_blank',
      'noopener,noreferrer',
    ])
    await click('#dbExit')
    await press('h')
    await hide('#bossView')
    await click('[data-view=first]')
    await show('[data-view=first].active')
    await show('#roster .crew:first-child .portrait-3d')
    await press('h')
    await show('#bossView')
    await page.waitForTimeout(1100)
    await shot('Executive-desk')
    await click('#studio')
    await show('#dbStart')
    await click('#dbExit')
    await show('#bossView')
    await page.setViewportSize({ width: 750, height: 530 })
    await click('#browseDesk')
    await show('#dbStart')
    assert.ok(
      await page
        .locator('#dbStart')
        .evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1)
    )
    await click('#dbSize')
    await click('[data-db="0"]')
    await show('.dash-play')
    await shot('Small-arcade')
    await click('#dbExit')
    console.log(
      'Browser client passed · H and U, 2D, clickable first-person screen, search, small screen, arcade and keyboard isolation'
    )
    return
  }
  await input.fill('example.com')
  await press('Enter')
  const title = async (text) => page.locator('#dbTab').filter({ hasText: text }).waitFor()
  try {
    await title('One')
  } catch (e) {
    console.error(
      'Expected local test page. Browser state',
      await page.locator('#deskBrowser').innerText()
    )
    throw e
  }
  const guest = (fn) =>
    app.evaluate(({ BrowserWindow }, fn) => {
      const win = BrowserWindow.getAllWindows()[0]
      const view = win.contentView.children.find(
        (v) => v.webContents && v.webContents !== win.webContents
      )
      if (fn === 'exists') return !!view
      if (fn === 'bounds') return view.getBounds()
      if (fn === 'isolate') return view.webContents.session !== win.webContents.session
      if (fn === 'escape') {
        view.webContents.focus()
        view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
        return
      }
      return view.webContents.executeJavaScript(fn)
    }, fn)
  assert.equal(await guest('isolate'), true)
  assert.equal(
    await guest(
      '[typeof window.deskBrowser,typeof window.characterChat,typeof window.officePhotos,typeof require,typeof process].every(x=>x==="undefined")'
    ),
    true
  )
  await guest('document.querySelector("button").click()')
  assert.equal(await guest('document.querySelector("button").textContent'), 'Played')
  const bounds = await guest('bounds')
  await click('#dbSize')
  await page.waitForTimeout(300)
  assert.ok((await guest('bounds')).width > bounds.width)
  await input.fill('example.com/second')
  await click('#dbGo')
  await title('Two')
  await click('#dbBack')
  await title('One')
  await click('#dbNext')
  await title('Two')
  await click('#dbRefresh')
  await title('Two')
  await click('#dbHome')
  await show('#dbStart')
  await page.waitForTimeout(100)
  assert.equal(await guest('exists'), false)
  await click('[data-db="1"]')
  await title('Games')
  await guest('escape')
  await show('#dbStart')
  await input.fill('stars and planets')
  await press('Enter')
  await title('Search')
  assert.equal(await guest('new URL(location.href).searchParams.get("q")'), 'stars and planets')
  await click('#dbExit')
  await hide('#deskBrowser')
  await page.waitForTimeout(100)
  assert.equal(await guest('exists'), false)
  await show('#bossView')
  await press('h')
  await hide('#bossView')
  console.log(
    'Native desk passed · isolated HTTPS fixture, interactive content, history, sizing, toolbar, navigation, shortcuts, disposal and no office bridge'
  )
}

try {
  if (!process.argv[2] && !process.env.SWEATSHOP_DESKTOP_ONLY) {
    server = await startServer({ home, dataDir: join(home, 'app'), env: {} })
    browser = await chromium.launch({
      channel: process.env.HQ_BROWSER || 'chrome',
      headless: true,
      args: ['--mute-audio'],
    })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === server.origin || ['blob:', 'data:'].includes(url.protocol))
        return route.continue()
      errors.push('Unexpected network request')
      return route.abort()
    })
    await page.goto(server.url)
    await testDesk(page, false)
    await browser.close()
    browser = null
    await server.close()
    server = null
  }
  if (!process.env.SWEATSHOP_WEB_ONLY) {
    const env = {
      ...process.env,
      HOME: home,
      AGENT_HQ_HOME: join(home, 'native'),
      SWEATSHOP_MUTE_VOICES: '1',
      USERPROFILE: home,
      GEMINI_CLI_HOME: home,
      CODEX_HOME: join(home, '.codex'),
      CLAUDE_CONFIG_DIR: join(home, '.claude'),
    }
    delete env.ELECTRON_RUN_AS_NODE
    app = await _electron.launch({
      ...(process.argv[2]
        ? { executablePath: resolve(process.argv[2]), args: [] }
        : { args: [resolve('.')] }),
      env,
      timeout: 20000,
    })
    const page = await app.firstWindow()
    if (process.env.SWEATSHOP_CHECK_HTTPS === '1') {
      await page.locator('#stream.on').waitFor()
      await page.keyboard.press('h')
      await page.locator('#browseDesk').click()
      await page.locator('#dbAddress').fill('example.com')
      await page.keyboard.press('Enter')
      await page.waitForFunction(
        () =>
          document.querySelector('#dbTab').textContent === 'Example Domain' ||
          !document.querySelector('#dbNote').hidden,
        null,
        { timeout: 20000 }
      )
      assert.equal(
        await page.locator('#dbTab').textContent(),
        'Example Domain',
        await page.locator('#dbNote').textContent()
      )
      console.log('Public HTTPS page loaded normally in the desk browser')
      await page.locator('#dbExit').click()
      await page.keyboard.press('h')
    }
    await app.evaluate(({ session }) => {
      const ses = session.fromPartition('desk-browser')
      ses.resolveHost = async () => ({ endpoints: [{ address: '93.184.216.34' }] })
      ses.protocol.handle('https', (request) => {
        const url = new URL(request.url)
        const title =
          url.host === 'scratch.mit.edu'
            ? 'Games'
            : url.host === 'www.google.com'
              ? 'Search'
              : url.pathname === '/second'
                ? 'Two'
                : 'One'
        return new Response(
          '<title>' + title + '</title><button onclick="this.textContent=\'Played\'">Play</button>',
          { headers: { 'Content-Type': 'text/html' } }
        )
      })
    })
    await testDesk(page, true)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true })
}
