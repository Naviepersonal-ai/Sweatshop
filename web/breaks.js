import { resting } from './format.js'
import { offPatrol } from './patrol.js'
import { preferenceId } from './preferences.js'

// The break sheet is independent of a view, project, room or 20-seat floor.
// A provider can report both completion and session stop for one task.
// startedAt survives those duplicate terminal reports, unlike lastAt.
export function breakBook(saved = [], save = () => {}) {
  const seen = new Set(saved)
  let sheet = new Map()
  const pending = new Map()
  let hold = ''
  function persist() {
    while (seen.size > 8192) seen.delete(seen.values().next().value)
    save([...seen])
  }
  function observe(agents, order) {
    hold = offPatrol(order) ? 'Off duty' : order.paused ? 'Paused' : !order.auto ? 'Auto off' : ''
    const next = new Map()
    let changed = false
    for (const worker of agents) {
      const { key, state, startedAt } = worker
      const prev = sheet.get(key)
      if (!resting(state)) {
        if (prev?.done && seen.delete(prev.id)) changed = true
        continue
      }
      const same = prev && prev.worker.startedAt === startedAt
      const id = same ? prev.id : preferenceId(JSON.stringify([key, startedAt]))
      const done = same ? prev.done : seen.has(id)
      next.set(key, { worker, id, done })
    }
    sheet = next
    if (changed) persist()
    // Revoke a wind-up on a new task, a manager order or a worker leaving.
    for (const [key, { id }] of pending) {
      const row = sheet.get(key)
      if (!row || row.id !== id || row.worker.dismissed || hold) pending.delete(key)
    }
    if (hold) return []
    const targets = []
    for (const { worker, id, done } of sheet.values()) {
      if (done || worker.dismissed || pending.has(worker.key)) continue
      const target = { key: worker.key, id }
      pending.set(worker.key, target)
      targets.push(target)
    }
    return targets
  }
  function contact(targets) {
    const hit = []
    for (const target of targets) {
      const { key, id } = target
      const row = sheet.get(key)
      if (!row || row.id !== id || pending.get(key) !== target || row.done) continue
      pending.delete(key)
      row.done = true
      seen.add(id)
      hit.push(row.worker)
    }
    if (hit.length) persist()
    return hit
  }
  function status(key) {
    const row = sheet.get(key)
    if (!row) return 'Left break'
    if (row.done) return '1 / 1'
    if (row.worker.dismissed) return 'Off floor'
    return hold || 'Swinging'
  }
  return {
    observe,
    contact,
    status,
    cancel: () => pending.clear(),
    get: (key) => sheet.get(key),
    pending: (key) => pending.has(key),
  }
}
