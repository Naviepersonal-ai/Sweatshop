// Explicit, read-only acceptance test against the current project's real
// Codex session metadata. Never sends instructions or opens public message text.
// Use a separate IDE to start two read-only workers while this test is open.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright-core'
import { desks, W, H } from '../web/studio.js'
import { createHash } from 'node:crypto'

const project = process.cwd()
const fingerprint = createHash('sha256').update(project).digest('hex')
const temp = mkdtempSync(join(tmpdir(), 'agent-hq-desktop-observe-'))
const packaged = process.argv[2]
const seconds = Math.min(900, Math.max(15, Number(process.argv[3]) || 180))
let app, page
async function open() {
  const env = { ...process.env, AGENT_HQ_HOME: temp, AGENT_HQ_OBSERVER_PROJECT: project }
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({
    args: packaged ? [] : [project],
    executablePath: packaged ? resolve(packaged) : createRequire(import.meta.url)('electron'),
    env,
    timeout: 18000,
  })
  page = await app.firstWindow({ timeout: 12000 })
  page.setDefaultTimeout(15000)
  await page.waitForSelector('#stream.on')
  if (await page.locator('#sidebar').isHidden()) await page.keyboard.press('Tab')
}
const snap = () =>
  page.evaluate(async () =>
    (
      await fetch('/api/snapshot', {
        headers: { Authorization: 'Bearer ' + sessionStorage.getItem('hq-session') },
      })
    ).json()
  )
const observe = (enabled) =>
  page.evaluate(async (enabled) => {
    const res = await fetch('/api/observe', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + sessionStorage.getItem('hq-session'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ enabled, confirmed: true }),
    })
    if (!res.ok) throw new Error('Check that Codex is installed.')
  }, enabled)
async function inspect(a) {
  await page.click('[data-room="' + a.room + '"]')
  for (let i = 0; i < Math.floor(a.seat / 20); i++) await page.click('#floor [data-action=next]')
  await page.waitForSelector('.crew[data-worker="' + a.key + '"]')
  const d = desks[a.seat % 20]
  const b = await page.locator('#studio').boundingBox()
  const scale = Math.min(b.width / W, b.height / H)
  await page.mouse.click(
    b.x + b.width / 2 + (d.x - W / 2) * scale,
    b.y + b.height / 2 + (d.y + 72 - H / 2) * scale
  )
  await page.waitForFunction((name) => {
    const hint = document.getElementById('hint')
    return !hint.hidden && hint.textContent.includes(name)
  }, a.name)
  await page.keyboard.press('e')
  await page.waitForFunction((id) => document.querySelector('#facts code')?.textContent === id, a.id)
  await page.keyboard.press('v')
  await page.click('#monitor [data-pctab=events]')
  await page.waitForSelector('#monitor .event')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
}
try {
  await open()
  const empty = await snap()
  assert.equal(empty.health.scopedObserver, true, 'Needs a build with project-scoped observation')
  assert.equal(empty.agents.length, 0)
  assert.equal(await page.locator('#modes [data-mode=live].active').count(), 1)
  await observe(true)
  const since = Math.floor(Date.now() / 1000) * 1000
  const end = Date.now() + seconds * 1000
  let last = '',
    selected
  const inspected = new Set()
  console.log('Read-only desktop check ready. Start two project subagents in the original Codex client.')
  do {
    await delay(850)
    const data = await snap()
    assert.ok(data.rooms.every((r) => r.projectKey === fingerprint))
    const startOf = (a) => a.history.find((e) => e.kind === 'TurnStarted' && e.at >= since)?.at
    const children = data.agents.filter((a) => a.parent && startOf(a))
    const done = (a) =>
      a.state === 'completed' &&
      a.history.some((e) => e.kind === 'TurnCompleted' && e.state === 'completed' && e.at >= startOf(a))
    const endings = children.filter(done)
    const counts = JSON.stringify({
      connected: data.health.observer.connected,
      loaded: data.health.observer.loaded,
      children: children.length,
      endings: endings.length,
      states: children.map((a) => a.state),
    })
    if (counts !== last) console.log(counts)
    last = counts
    const groups = Map.groupBy(children, (a) => a.room + ':' + a.parent)
    for (const peers of groups.values()) {
      if (peers.length < 2) continue
      assert.equal(new Set(peers.map((a) => a.seat)).size, peers.length)
      const finished = peers.filter(done)
      for (const worker of (finished.length >= 2 ? finished : peers).slice(0, 2)) {
        if (inspected.has(worker.key)) continue
        await inspect(worker)
        inspected.add(worker.key)
        console.log(
          'Verified worker at desk with click-to-walk, E and V. Total inspected',
          inspected.size
        )
      }
      if (finished.length >= 2) {
        selected = finished.slice(0, 2)
        break
      }
    }
    if (selected) break
  } while (Date.now() < end)
  if (!selected)
    throw new Error('Two sibling workers with confirmed endings were not reported during the check.')
  await observe(false)
  await app.close()
  app = null
  await open()
  const reloaded = await snap()
  assert.equal(reloaded.health.observe, false)
  assert.equal(reloaded.health.observer.connected, false)
  for (const worker of selected) {
    assert.ok(inspected.has(worker.key))
    const restored = reloaded.agents.find((a) => a.key === worker.key)
    assert.equal(restored.seat, worker.seat)
    assert.equal(restored.state, worker.state)
    assert.equal(restored.completed, worker.completed)
    assert.equal(restored.parent, worker.parent)
    assert.ok(
      worker.history.every((h) => restored.history.some((e) => e.at === h.at && e.kind === h.kind))
    )
  }
  await page.click('[data-room="' + selected[0].room + '"]')
  for (const worker of selected) await page.waitForSelector('.crew[data-worker="' + worker.key + '"]')
  console.log(
    'Offline restart verified parent, original seats, roster and retained histories for both real workers.'
  )
} finally {
  await app?.close().catch(() => {})
  rmSync(temp, { force: true, recursive: true, maxRetries: 3 })
}
