// Local tool images and redacted source edits must never be serialized with
// event annotations or a snapshot. Keep one small staging pool for scanners
// and a separate, bounded collection per office.
const ttl = 600_000
class Pool {
  bytes = 0
  entries = new Map()
  constructor(maxBytes) {
    this.maxBytes = maxBytes
  }
  drop(id) {
    const old = this.entries.get(id)
    if (!old) return
    this.entries.delete(id)
    this.bytes -= old.bytes
    return old
  }
  put(id, entry) {
    this.drop(id)
    this.entries.set(id, entry)
    this.bytes += entry.bytes
    while (this.bytes > this.maxBytes || this.entries.size > 256)
      this.drop(this.entries.keys().next().value)
  }
  prune(now) {
    for (const [id, entry] of this.entries) if (entry.at <= now - ttl) this.drop(id)
  }
}
const pending = new Pool(16 * 1024 * 1024)
const tickets = new WeakMap()
export function stageFrame(detail, event, payload) {
  if (!detail?.ref || !Number.isSafeInteger(event.at)) return
  const bytes = payload.image ? payload.image.length : 2 * JSON.stringify(payload).length
  if (bytes > 2_800_000 || (payload.edit && bytes > 120_000)) return
  const token = {}
  tickets.set(detail, token)
  pending.put(token, { at: event.at, bytes, payload, eventId: event.eventId })
}
export class WorkFrames {
  #pool = new Pool(32 * 1024 * 1024)
  accept(detail, key, row, event) {
    const staged = pending.drop(tickets.get(detail))
    if (!staged || staged.eventId !== event.eventId || !detail.ref || row.ref !== detail.ref) return
    const { payload, at, bytes } = staged
    const image = !!payload.image
    const id = row.id * 2 + Number(image)
    if (this.#pool.entries.has(id)) return
    const meta = { id, rowId: row.id, at, type: image ? 'image' : 'edit' }
    if (!image)
      Object.assign(meta, {
        path: payload.edit.path,
        added: payload.edit.added,
        removed: payload.edit.removed,
      })
    this.#pool.put(id, { key, meta, at, bytes, payload })
    const own = [...this.#pool.entries.values()].filter((item) => item.key === key)
    if (own.length > 16) this.#pool.drop(own.sort((a, b) => a.at - b.at)[0].meta.id)
  }
  list(key, rows, now) {
    const items = []
    for (const entry of this.#pool.entries.values()) {
      if (entry.key !== key || entry.at <= now - ttl) continue
      const row = rows.find((r) => r.id === entry.meta.rowId)
      if (row) items.push({ ...entry.meta, phase: row.phase, tool: row.tool })
    }
    return { items: items.sort((a, b) => a.at - b.at || a.id - b.id) }
  }
  frame(key, rows, id, now) {
    const entry = this.#pool.entries.get(id)
    if (
      !entry ||
      entry.key !== key ||
      entry.at <= now - ttl ||
      !rows.some((r) => r.id === entry.meta.rowId)
    )
      return null
    return entry.payload
  }
  prune(now) {
    pending.prune(now)
    this.#pool.prune(now)
  }
  close() {
    this.#pool.prune(Infinity)
  }
}
