// Local tool images and redacted source edits must never be serialized with
// event annotations or a snapshot. Keep one small staging pool for scanners
// and a separate, bounded collection per office.
export const frameTTL = 600_000
const perKind = 16
const compareTime = (a, b) => a.at - b.at || a.id - b.id
class Pool {
  bytes = 0
  entries = new Map()
  constructor(maxBytes) {
    this.maxBytes = maxBytes
  }
  drop(id) {
    const old = this.entries.get(id)
    if (!old) return
    clearTimeout(old.expiration)
    this.entries.delete(id)
    this.bytes -= old.bytes
    return old
  }
  put(id, entry) {
    this.drop(id)
    // Release the bytes even while there are no active monitors or scans.
    // Transfers from staging use the original report time, never a new TTL.
    const delay = Math.min(frameTTL, entry.at + frameTTL - Date.now())
    entry.expiration = setTimeout(() => this.drop(id), Math.max(0, delay)).unref()
    this.entries.set(id, entry)
    this.bytes += entry.bytes
    while (this.bytes > this.maxBytes || this.entries.size > 256)
      this.drop(this.entries.keys().next().value)
  }
  prune(now) {
    for (const [id, entry] of this.entries) if (entry.at <= now - frameTTL) this.drop(id)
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
  // The scanner can replay a call after its row and even its image have
  // been evicted. Keep only bounded worker + hashed call identities, never
  // image data, so replay cannot replace a snapshot or extend its lifetime.
  #seenImages = new Set()
  accept(detail, key, row, event) {
    const staged = pending.drop(tickets.get(detail))
    if (
      !staged ||
      staged.eventId !== event.eventId ||
      staged.at !== event.at ||
      !detail.ref ||
      row.ref !== detail.ref
    )
      return
    const { payload, at, bytes } = staged
    const image = !!payload.image
    const id = row.id * 2 + Number(image)
    if (this.#pool.entries.has(id)) return
    const meta = { id, rowId: row.id, at, type: image ? 'image' : 'edit' }
    if (image) {
      const identity = key + ':' + detail.ref
      if (this.#seenImages.has(identity)) return
      this.#seenImages.add(identity)
      if (this.#seenImages.size > 4096) this.#seenImages.delete(this.#seenImages.values().next().value)
      // Images can outlive their tool rows. Copy just display labels.
      meta.tool = row.tool
      meta.phase = row.phase
    } else {
      Object.assign(meta, {
        path: payload.edit.path,
        added: payload.edit.added,
        removed: payload.edit.removed,
      })
    }
    // Avoid evicting an unrelated worker's snapshot to insert an already
    // superseded report during a rescan.
    const own = [...this.#pool.entries.values()].filter(
      (item) => item.key === key && item.meta.type === meta.type
    )
    if (own.length >= perKind) {
      const oldest = own.sort((a, b) => compareTime(a.meta, b.meta))[0].meta
      if (compareTime(meta, oldest) < 0) return
      this.#pool.drop(oldest.id)
    }
    this.#pool.put(id, { key, meta, at, bytes, payload })
  }
  list(key, rows, now) {
    const items = []
    for (const entry of this.#pool.entries.values()) {
      if (entry.key !== key || entry.at <= now - frameTTL) continue
      const row = rows.find((r) => r.id === entry.meta.rowId)
      if (row) items.push({ ...entry.meta, phase: row.phase, tool: row.tool })
      else if (entry.meta.type === 'image') items.push({ ...entry.meta })
    }
    return { items: items.sort(compareTime) }
  }
  frame(key, rows, id, now) {
    const entry = this.#pool.entries.get(id)
    if (
      !entry ||
      entry.key !== key ||
      entry.at <= now - frameTTL ||
      (entry.meta.type === 'edit' && !rows.some((r) => r.id === entry.meta.rowId))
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
    this.#seenImages.clear()
  }
}
