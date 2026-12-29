// Browser acceptance using throwaway recordings only. Run after npm run build.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'
import { sampleCrew } from './live-fixtures.mjs'

const home = mkdtempSync(join(tmpdir(), 'sweatsop-public-'))
const dataDir = join(home, 'app')
const announcement = 'Pizza for the whole office! What toppings do you want?'
const roomMessage = 'Codex crew, what are you working on?'
const privateMessage = 'Good job on the lilac project!'
const demoMessage = 'Welcome to the practice office!'
const pendingMessage = 'Meet at desk <b>nine</b>'
const privateKey = 'claude:team:child2'
const codexKey = 'codex:batch:batch'
const messages = [announcement, roomMessage, privateMessage, demoMessage, pendingMessage]

let app, browser
try {
  const { canary } = sampleCrew(home)
  app = await startServer({ home, dataDir, env: {} })
  const snapshot = async () => {
    const response = await fetch(app.origin + '/api/snapshot', {
      headers: { Authorization: 'Bearer ' + app.url.split('#')[1] },
    })
    assert.ok(response.ok)
    return response.json()
  }
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(14000)
  const errors = []
  const requests = []
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.protocol === 'data:') return route.continue()
    if (url.origin !== app.origin || url.pathname === '/api/action') {
      errors.push('Unexpected network request or provider action')
      return route.abort()
    }
    requests.push([req.url(), req.postData() || '', ...Object.values(req.headers())].join('\n'))
    return route.continue()
  })
  const count = (selector, n) =>
    page.waitForFunction(
      ([s, expected]) => document.querySelectorAll(s).length === expected,
      [selector, n]
    )
  const replies = '#publicLog .public-reply'
  const posts = '#publicLog .public-post'
  const bubbles = '.office-speech .speech-bubble'
  const speakers = () => page.locator(bubbles).evaluateAll((all) => all.map((b) => b.dataset.speaker))
  const openPublic = async () => {
    await page.click('#openPublic')
    await page.waitForSelector('#publicInput')
  }
  const clearPublic = async () => {
    await page.click('#clearPublic')
    if (await page.isVisible('#confirm')) await page.click('#confirm')
    await count(posts, 0)
    await count(replies, 0)
    await count(bubbles, 0)
  }
  const send = async (text) => {
    await page.fill('#publicInput', text)
    await page.press('#publicInput', 'Enter')
    await page.locator(posts).filter({ hasText: text }).last().waitFor()
    assert.equal(await page.inputValue('#publicInput'), '')
  }

  await page.goto(app.url)
  await count('#rooms [data-room]', 3)
  await count('#roster .crew', 5)
  const before = await snapshot()
  const crew = new Map(before.agents.map((a) => [a.key, a.name]))
  assert.equal(crew.size, 7)
  const checkPortrait = async (message, identity, is3D) => {
    const image = message.locator('img.avatar' + (is3D ? '.portrait-3d' : ':not(.portrait-3d)'))
    await image.waitFor()
    const expected = await identity.locator('img.avatar').getAttribute('src')
    assert.ok(expected && (await image.getAttribute('src')) === expected, 'Wrong chat portrait')
    await image.evaluate((img) => img.decode())
  }
  const checkPublicPortraits = async (keys, is3D) => {
    for (const key of keys) {
      const speaker = page.getByRole('button', { name: crew.get(key), exact: true })
      const message = page.locator(replies).filter({ has: speaker })
      await checkPortrait(message, page.locator('#roster .crew[data-worker="' + key + '"]'), is3D)
    }
  }
  await page.evaluate(() => document.fonts.ready)
  await page.keyboard.press('g')
  await page.waitForSelector('#publicView')
  await page.waitForSelector('#publicInput:focus')
  assert.equal(await page.getAttribute('#allRooms', 'aria-pressed'), 'true')
  assert.match(await page.textContent('#audience'), /7 characters/)
  await page.fill('#publicInput', 'New line')
  await page.press('#publicInput', 'Shift+Enter')
  assert.equal(await page.inputValue('#publicInput'), 'New line\n')
  assert.equal(await page.locator(posts).count(), 0)
  await page.waitForTimeout(3200) // Let the last worker walk to their desk for the screenshot.
  await send(announcement)
  await count(replies, 3)
  await count(bubbles, 3)
  await page.waitForTimeout(240)
  const first = await speakers()
  assert.equal(new Set(first).size, 3)
  const log = await page.textContent('#publicLog')
  for (const key of first) {
    assert.ok(key.startsWith('claude:team:child'), 'A bubble belongs to the wrong office')
    assert.ok(log.includes(crew.get(key)), 'Missing speaker in public chat')
  }
  await checkPublicPortraits(first, false)
  assert.ok(!log.includes(canary))
  messages.push(...(await page.locator(replies + ' p').allTextContents()))
  const rectangles = await page
    .locator(bubbles)
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()))
  for (const [i, a] of rectangles.entries()) {
    assert.ok(a.width > 0 && a.height > 0)
    for (const b of rectangles.slice(i + 1))
      assert.ok(
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        'Speech bubbles overlap'
      )
  }
  mkdirSync('.local', { recursive: true })
  await page.screenshot({ path: '.local/public.png' })
  const overlay = await page.waitForSelector('.office-speech')
  await page.click('#views [data-view="iso"]')
  await overlay.waitForElementState('hidden')
  await count(bubbles, 3)
  assert.deepEqual(new Set(await speakers()), new Set(first))
  await checkPublicPortraits(first, true)
  await page.click('#views [data-view="first"]')
  await page.waitForTimeout(1000)
  await count(bubbles, 3)
  assert.deepEqual(new Set(await speakers()), new Set(first))
  await checkPublicPortraits(first, true)
  await page.click('#views [data-view="2d"]')
  await checkPublicPortraits(first, false)
  await clearPublic()
  await page.click('#leavePublic')
  await page.waitForSelector('#roster')

  // Private conversation history and its speech bubble belong to the selected desk.
  await page.click('#roster .crew[data-worker="' + privateKey + '"]')
  await page.keyboard.press('t')
  await page.fill('#message', privateMessage)
  await page.press('#message', 'Enter')
  const reply = page.locator('#chatLog .from-worker p').last()
  await reply.waitFor()
  await checkPortrait(
    page.locator('#chatLog .from-worker').last(),
    page.locator('#facts .identity'),
    false
  )
  await count(bubbles, 1)
  assert.deepEqual(await speakers(), [privateKey])
  assert.equal(await page.textContent(bubbles + ' b'), crew.get(privateKey))
  assert.ok((await page.textContent(bubbles)).includes(await reply.textContent()))
  assert.ok(!(await page.textContent('#chatLog')).includes(announcement))
  const previousReply = await reply.textContent()
  messages.push(previousReply)
  await page.click('#views [data-view="iso"]')
  await checkPortrait(
    page.locator('#chatLog .from-worker').last(),
    page.locator('#facts .identity'),
    true
  )
  assert.equal(await reply.textContent(), previousReply)
  await page.click('#views [data-view="2d"]')
  await checkPortrait(
    page.locator('#chatLog .from-worker').last(),
    page.locator('#facts .identity'),
    false
  )
  await page.click('#detail [data-action="back"]')
  await page.click('#rooms [data-room="codex:batch"]')
  await count(bubbles, 0)

  // One worker in this room allows us to distinguish private room delivery
  // from the default office-wide audience even if the same worker responds.
  await openPublic()
  assert.ok(!(await page.textContent('#publicLog')).includes(privateMessage))
  await page.click('#roomOnly')
  assert.equal(await page.getAttribute('#roomOnly', 'aria-pressed'), 'true')
  assert.match(await page.textContent('#audience'), /1 character$/)
  await send(roomMessage)
  await count(replies, 1)
  await count(bubbles, 1)
  assert.deepEqual(await speakers(), [codexKey])
  await page.waitForTimeout(2400)
  assert.equal(await page.locator(replies).count(), 1)
  await page.click('#rooms [data-room="gemini:root"]')
  await count(posts, 0)
  await count(replies, 0)
  await count(bubbles, 0)
  await page.click('#allRooms')
  await count(replies, 1)
  await page.click(replies + ' [data-replay]')
  await page.waitForSelector('#rooms [data-room="codex:batch"].active')
  await count(bubbles, 1)
  assert.deepEqual(await speakers(), [codexKey])
  await send(announcement)
  await count(replies, 4)
  await clearPublic()

  // Clearing while replies are pending must also cancel the queued bubbles.
  await send(pendingMessage)
  assert.equal(
    await page
      .locator(posts + ' b')
      .filter({ hasText: 'nine' })
      .count(),
    0
  )
  await clearPublic()
  await page.waitForTimeout(2700)
  assert.equal(await page.locator(replies).count(), 0)
  assert.equal(await page.locator(bubbles).count(), 0)
  await send(roomMessage)
  await page.click('#modes [data-mode=demo]')
  assert.ok(!(await page.isVisible('#publicView')))
  await openPublic()
  assert.ok(!(await page.textContent('#publicLog')).includes(roomMessage))
  await send(demoMessage)
  await count(replies, 3)
  await count(bubbles, 3)
  assert.ok((await speakers()).every((key) => key.startsWith('codex:c1:')))
  await page.click('#modes [data-mode=live]')
  assert.ok(!(await page.isVisible('#publicView')))
  await openPublic()
  assert.ok(!(await page.textContent('#publicLog')).includes(demoMessage))

  const after = await snapshot()
  assert.deepEqual(
    after.agents.map((a) => [a.key, a.calls, a.lastAt]),
    before.agents.map((a) => [a.key, a.calls, a.lastAt])
  )
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const text of messages) {
    assert.ok(!storage.includes(text) && !JSON.stringify(after).includes(text))
    const encoded = encodeURIComponent(text)
    assert.ok(
      !requests.some(
        (wire) =>
          wire.includes(text) || wire.includes(encoded) || wire.includes(encoded.replaceAll('%20', '+'))
      ),
      'Chat text sent in a request'
    )
  }
  assert.deepEqual(errors, [])
  await browser.close()
  browser = null
  await app.close()
  app = null
  const databases = readdirSync(dataDir).filter((name) => name.startsWith('office.sqlite'))
  assert.ok(databases.length)
  for (const name of databases) {
    const bytes = readFileSync(join(dataDir, name))
    for (const text of messages) assert.ok(!bytes.includes(text), 'Chat text persisted to SQLite')
  }
  console.log(
    'Office chat passed · all rooms, single room, private desk, speech bubbles, draft and delivery isolation, clearing, Demo and local privacy'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
