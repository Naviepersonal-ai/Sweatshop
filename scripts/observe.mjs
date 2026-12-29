// Explicit, temporary read-only verification. No user configuration is changed.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startServer } from '../server/index.mjs'
const dataDir = mkdtempSync(join(tmpdir(), 'agent-hq-observe-'))
const server = await startServer({ dataDir, projectDir: process.cwd() })
const headers = {
  Authorization: 'Bearer ' + server.url.split('#')[1],
  'Content-Type': 'application/json',
}
const snap = async () => fetch(server.origin + '/api/snapshot', { headers }).then((r) => r.json())
const seconds = Math.min(900, Math.max(5, Number(process.argv[2]) || 90))
try {
  const r = await fetch(server.origin + '/api/observe', {
    method: 'POST',
    headers,
    body: JSON.stringify({ enabled: true, confirmed: true }),
  })
  if (!r.ok) throw new Error('Observer unavailable')
  const started = Date.now()
  let previous = ''
  do {
    await delay(2000)
    const s = await snap()
    const children = s.agents.filter((a) => a.parent)
    const report = JSON.stringify({
      connected: s.health.observer.connected,
      loaded: s.health.observer.loaded,
      rooms: s.rooms.length,
      children: children.length,
      discovered: children.filter((a) => a.history.some((h) => h.kind === 'ThreadDiscovered')).length,
      completed: children.filter((a) => a.completed > 0).length,
      states: children.map((a) => a.state),
      steerable: children.filter((a) => a.cap.send === 'direct').length,
    })
    if (previous !== report) console.log(new Date().toISOString(), report)
    previous = report
  } while (Date.now() - started < seconds * 1000)
} finally {
  await server.close()
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 })
}
