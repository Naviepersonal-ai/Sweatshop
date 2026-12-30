// All recordings are synthetic, including the isolated canvas video. No
// actual desktop source, screen prompt or agent client is used by this test.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'
import { sampleCrew } from './live-fixtures.mjs'
import { startServer } from '../server/index.mjs'
const home = mkdtempSync(join(tmpdir(), 'sweatshop-workview-'))
const dataDir = join(home, 'app')
const worker = 'claude:team:child1'
const directory = join(home, '.claude', 'projects', 'studio', 'team', 'subagents', 'workflows', 'round')
const write = (type, content) =>
  appendFileSync(
    join(directory, 'agent-child1.jsonl'),
    JSON.stringify({
      type,
      sessionId: 'team',
      agentId: 'child1',
      timestamp: new Date().toISOString(),
      cwd: join(home, 'Studio'),
      message: { content },
    }) + '\n'
  )
const start = (id, name, input) => write('assistant', [{ type: 'tool_use', id, name, input }])
const end = (id, content) => write('user', [{ type: 'tool_result', tool_use_id: id, content }])
const commands = [],
  errors = []
let app, browser
try {
  const crew = sampleCrew(home)
  app = await startServer({ home, dataDir, env: {} })
  browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.tracks = []
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      value: async (opts) => {
        if (opts.audio !== false) throw new Error('Unexpected audio request')
        const c = document.createElement('canvas')
        c.width = 640
        c.height = 360
        const ctx = c.getContext('2d')
        const stream = c.captureStream(15),
          track = stream.getVideoTracks()[0]
        Object.defineProperty(track, 'getSettings', { value: () => ({ displaySurface: 'window' }) })
        window.tracks.push(track)
        let count = 0
        const timer = setInterval(() => {
          if (track.readyState === 'ended') return clearInterval(timer)
          ctx.fillStyle = count % 2 ? 'teal' : 'orange'
          ctx.fillRect(0, 0, 640, 360)
          ctx.fillStyle = 'white'
          ctx.font = 'bold 48px sans-serif'
          ctx.fillText('Window check ' + count++, 40, 100)
        }, 55)
        return stream
      },
    })
  })
  await page.route('**/*', (route) => {
    const r = route.request(),
      url = new URL(r.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
    if (
      url.origin !== app.origin ||
      (r.method() !== 'GET' && !['/api/discover', '/api/monitor'].includes(url.pathname))
    ) {
      errors.push('Unexpected network request')
      return route.abort()
    }
    if (url.pathname === '/api/monitor') commands.push(r.postDataJSON())
    return route.continue()
  })
  const press = (k) => page.keyboard.press(k)
  const wait = (s) => page.locator(s).first().waitFor()
  const click = (s) => page.locator(s).first().click()
  const shot = async (name) => {
    if (!process.env.SWEATSHOP_PREVIEWS) return
    mkdirSync('.local', { recursive: true })
    await page.screenshot({ path: '.local/' + name + '.png' })
  }
  await page.goto(app.url)
  const selected = '#roster [data-worker="' + worker + '"]'
  await wait(selected)
  await page.evaluate(() => document.fonts.ready)
  const png = (await page.locator('#studio').screenshot()).toString('base64')
  await click(selected)
  await press('v')
  await wait('#pcFeed .pc-line')
  await shot('Worker-activity')
  const old_string = 'function followPlayer(elapsed) {\n  const speed = 3\n  return speed * elapsed\n}'
  const new_string =
    'function followPlayer(elapsed) {\n  const cruiseSpeed = 4.5\n  const distance = cruiseSpeed * elapsed\n  return Math.min(distance, 8)\n}'
  start('movement', 'Edit', { file_path: 'src/office/movement.ts', old_string, new_string })
  end('movement', 'PRIVATE_TEST_PAYLOAD')
  await wait('#pcContent .diff-add')
  assert.match(await page.locator('#pcContent').textContent(), /cruiseSpeed/)
  await shot('Worker-edit')
  start('image', 'Read', { file_path: 'artifacts/office.png' })
  end('image', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }])
  await page.waitForFunction(() => document.querySelector('#pcContent img')?.naturalWidth > 300)
  assert.equal(await page.locator('#pcContent img').getAttribute('src'), 'data:image/png;base64,' + png)
  await shot('Worker-image')
  const req = commands.findLast((x) => x.frame)
  assert.ok(req)
  const get = async (key, frame) =>
    (
      await fetch(app.origin + '/api/monitor', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + app.url.split('#')[1],
          'content-type': 'application/json',
        },
        body: JSON.stringify({ key, frame }),
      })
    ).json()
  assert.equal((await get('claude:team:child0', req.frame)).frame, null)
  const meta = JSON.stringify(await get(worker))
  for (const text of [png, 'cruiseSpeed', 'PRIVATE_TEST_PAYLOAD']) assert.ok(!meta.includes(text))
  // New text-only reports must leave the last actual tool image on screen.
  await click('#pcSnapshots')
  await wait('#pcExpires')
  await page.waitForFunction(() => document.querySelector('#pcContent img')?.naturalWidth > 300)
  start('after-image', 'Bash', { command: 'git diff --stat' })
  end('after-image', 'PRIVATE_TEST_PAYLOAD')
  await page.locator('#pcFeed').filter({ hasText: 'git diff --stat' }).waitFor()
  assert.equal(await page.locator('#pcContent img').getAttribute('src'), 'data:image/png;base64,' + png)
  assert.equal(await page.evaluate(() => window.tracks.length), 0)
  await shot('Worker-snapshots')
  await click('[data-pctab=live]')
  await click('#pcFeed [data-record="' + req.frame + '"]')
  await wait('#pcContent img')
  await click('#pcEarlier')
  await wait('.diff-add')
  assert.match(await page.locator('#pcStamp').textContent(), /Pinned/)
  start('another', 'Edit', {
    file_path: 'src/office/velocity.js',
    old_string: 'let delta = 2',
    new_string: 'let delta = 5',
  })
  await page.waitForFunction(() => document.querySelector('#pcCount')?.textContent === '1 / 3')
  assert.match(await page.locator('#pcContent').textContent(), /cruiseSpeed/)
  await click('#pcLatest')
  await page.locator('#pcContent').filter({ hasText: 'delta = 5' }).waitFor()
  end('another', 'PRIVATE_TEST_PAYLOAD')
  start('build', 'Bash', { command: 'npm run build' })
  const latest = page.locator('#pcContent .act-console').filter({ hasText: 'npm run build' })
  await latest.waitFor()
  assert.equal(await page.locator('#pcContent .diff-add').count(), 0)
  await click('#pcActivity')
  await page.locator('#pcContent').filter({ hasText: 'delta = 5' }).waitFor()
  await click('#pcLatest')
  await latest.waitFor()
  assert.equal(await page.evaluate(() => window.tracks.length), 0)
  await shot('Worker-follow')
  await click('#pcPick')
  await page.waitForFunction(() => document.querySelector('#pcVideo')?.currentTime > 0.25)
  await click('#pcExpand')
  await page.locator('#pcFeed').waitFor({ state: 'hidden' })
  await click('[data-pctab=terminal]')
  await wait('#pcFeed')
  assert.equal(await page.evaluate(() => window.tracks[0].readyState), 'ended')
  await click('[data-pctab=live]')
  await click('#pcPick')
  await wait('#pcVideo')
  await click('[data-action=pcNext]')
  assert.equal(await page.evaluate(() => window.tracks.at(-1).readyState), 'ended')
  assert.equal(await page.locator('#pcContent img').count(), 0)
  await click('#pcPick')
  await wait('#pcVideo')
  await press('Escape')
  assert.ok(
    await page.evaluate(
      () => window.tracks.length === 3 && window.tracks.every((t) => t.readyState === 'ended')
    )
  )
  // A worker can finish while its monitor is open. Preserve history,
  // provide a live alternative and never move the old video to a new desk.
  // Closing a monitor leaves its worker selected. Return to Crew first.
  await click('#detail [data-action=back]')
  await click(selected)
  await press('v')
  await wait('#pcPick')
  await page.evaluate(() => {
    window.officeShare = { isShown: async () => true, cancel() {} }
    window.setCovered = (hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    document.getElementById('pcPick').addEventListener(
      'click',
      () => {
        window.setCovered(true)
      },
      { once: true }
    )
  })
  await click('#pcPick')
  await page.waitForFunction(() => window.tracks.length === 4 && window.tracks.at(-1).enabled === false)
  await page.evaluate(() => window.setCovered(false))
  await page.waitForFunction(() => document.querySelector('#pcVideo')?.currentTime > 0.25)
  crew.finish('child1')
  await wait('#pcWatchActive')
  assert.equal(
    await page
      .locator('#pcAgentSelect optgroup[label="History"] option[value="' + worker + '"]')
      .count(),
    1
  )
  assert.equal(await page.locator('#pcHistoryNote').textContent(), 'This run has ended.')
  assert.equal(await page.evaluate(() => window.tracks.at(-1).readyState), 'live')
  await shot('Worker-history')
  const target = await page.locator('#pcWatchActive').getAttribute('title')
  await click('#pcWatchActive')
  await page.locator('#pcHistory').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.tracks.at(-1).readyState), 'ended')
  assert.equal('View monitor for ' + (await page.locator('#monitor h2').textContent()), target)
  await wait('#pcContent .act-console')
  await wait('#pcFeed .pc-line')
  await shot('Worker-current')
  // The new worker has reports but no images. Never borrow a sibling's frame.
  await click('#pcSnapshots')
  const report = '#pcContent canvas[data-source=report]'
  await wait(report)
  assert.equal(await page.locator('#pcContent img').count(), 0)
  assert.equal(await page.evaluate(() => window.tracks.length), 4)
  await shot('Worker-report')
  // A single chosen window frame must release the track before it is shown.
  const takeStill = async () => {
    const before = await page.evaluate(() => window.tracks.length)
    await click('#pcPick')
    await page.waitForFunction(
      (n) => window.tracks.length === n + 1 && window.tracks.at(-1).readyState === 'ended',
      before
    )
    const still = page.locator('#pcContent canvas[data-source=window]')
    await still.waitFor()
    await wait('#pcExpires')
    assert.equal(await page.evaluate(() => window.tracks.at(-1).readyState), 'ended')
    assert.ok(await page.evaluate(() => !document.getElementById('pcVideo').srcObject))
    assert.deepEqual(await still.evaluate((c) => [c.width, c.height]), [640, 360])
    return still.elementHandle()
  }
  const assertDiscarded = async (canvas) => {
    assert.deepEqual(await canvas.evaluate((c) => [c.isConnected, c.width, c.height]), [false, 0, 0])
    await canvas.dispose()
  }
  const first = await takeStill()
  await shot('Worker-window-still')
  await click('#pcDiscard')
  await wait(report)
  await assertDiscarded(first)
  const second = await takeStill()
  const replacement = await takeStill()
  await assertDiscarded(second)
  await page.locator('#pcAgentSelect').selectOption(worker)
  await wait('#pcContent img')
  await assertDiscarded(replacement)
  assert.equal(await page.locator('#pcContent canvas[data-source=window]').count(), 0)
  assert.ok(
    await page.evaluate(
      () => window.tracks.length === 7 && window.tracks.every((t) => t.readyState === 'ended')
    )
  )
  await click('[data-pctab=live]')
  await click('#pcPick')
  await wait('#pcSnap')
  await click('#pcSnap')
  const frozen = await page.waitForSelector('#pcContent canvas[data-source=window]')
  assert.equal(await page.evaluate(() => window.tracks.at(-1).readyState), 'ended')
  await click('[data-pctab=terminal]')
  await assertDiscarded(frozen)
  await press('Escape')
  assert.ok(
    !(await page
      .evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))
      .then((t) => t.includes('cruiseSpeed') || t.includes('base64,')))
  )
  for (const f of readdirSync(dataDir).filter((f) => f.startsWith('office.sqlite'))) {
    const bytes = readFileSync(join(dataDir, f))
    for (const marker of [png.slice(0, 128), 'cruiseSpeed', 'PRIVATE_TEST_PAYLOAD'])
      assert.ok(!bytes.includes(marker))
  }
  assert.deepEqual(errors, [])
  console.log(
    'Work view passed · automatic code and tool image refresh, pin and follow, worker isolation, snapshots across commands, report fallback, window still capture and disposal, canvas video, Mac occlusion, history to active worker, stop on tab/worker/close, local-only previews'
  )
} finally {
  await browser?.close()
  await app?.close()
  rmSync(home, { recursive: true, force: true })
}
