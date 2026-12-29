// Monitor details travel beside the event. A snapshot, a log of an event or
// a SQLite write cannot pick them up by copying or serializing the event.
import { createHash } from 'node:crypto'
import { WorkFrames, stageFrame } from './frames.mjs'
import { describeTool, cleanPreview, editPreview } from './preview.mjs'

const annotations = new WeakMap()
const results = new WeakMap()
export function annotateResult(event, summary) {
  const detail = annotations.get(event)
  if (!detail?.ref || !ends.has(event.kind) || !summary) return event
  const values = {}
  for (const name of ['tests', 'passed', 'failed', 'skipped', 'durationMs', 'exitCode']) {
    const value = summary[name]
    const limit = name === 'durationMs' ? 86400000 : name === 'exitCode' ? 255 : 1000000
    if (Number.isSafeInteger(value) && value >= 0 && value <= limit) values[name] = value
  }
  if (Object.keys(values).length) results.set(detail, values)
  return event
}
const starts = new Set(['PreToolUse', 'BeforeTool'])
const ends = new Set(['PostToolUse', 'PostToolUseFailure', 'AfterTool', 'ToolFailed'])
const errors = new Set(['PostToolUseFailure', 'ToolFailed'])
const ttl = 600_000
const maxRows = 64
const maxWorkers = 200

export function annotate(event, tool, input, callId) {
  if (!event || !(starts.has(event.kind) || ends.has(event.kind) || event.kind === 'PermissionRequest'))
    return event
  const ref =
    typeof callId === 'string' && callId.length && callId.length <= 512
      ? createHash('sha256').update(callId).digest('hex')
      : null
  let text = null
  if (!ends.has(event.kind)) {
    try {
      text = describeTool(tool, input) || null
    } catch {
      /* Keep the tool name if the input format changed. */
    }
  }
  const detail = { text, ref }
  annotations.set(event, detail)
  if (starts.has(event.kind) && ref) {
    try {
      const edit = editPreview(tool, input)
      if (edit) stageFrame(detail, event, { edit })
    } catch {
      // A malformed edit must never discard the underlying tool report.
    }
  }
  return event
}
// Only provider scanners call this after validating tool provenance and image bytes.
export function annotateImage(event, image) {
  if (
    !['PostToolUse', 'AfterTool'].includes(event?.kind) ||
    typeof image !== 'string' ||
    image.length > 2800000 ||
    !/^data:image\/(?:png|jpeg|webp);base64,/.test(image)
  )
    return event
  stageFrame(annotations.get(event), event, { image })
  return event
}
export const annotation = (event) => annotations.get(event)

// Only accept known labels from the sanitized event and safe text from the
// dedicated preview boundary. Ref and invocation IDs never reach the client.
export class MonitorFeed {
  #workers = new Map()
  #frames = new WorkFrames()
  #serial = 0
  #sweep = setInterval(() => this.prune(), 30_000).unref()

  prune(now = Date.now()) {
    this.#frames.prune(now)
    for (const [key, rows] of this.#workers) {
      const recent = rows.filter((r) => r.at > now - ttl)
      if (recent.length) this.#workers.set(key, recent)
      else this.#workers.delete(key)
    }
  }
  #enrich(detail, key, row, event) {
    this.#frames.accept(detail, key, row, event)
    const result = results.get(detail)
    if (result && row.ref === detail.ref) row.result = result
  }
  record(event, detail, source = 'local', now = Date.now()) {
    const { provider, session, id, at, kind, tool, eventId } = event
    const end = ends.has(kind)
    if (
      !(starts.has(kind) || end || kind === 'PermissionRequest') ||
      !tool ||
      at <= now - ttl ||
      at > now + 1000
    )
      return
    const key = [provider, session, id].join(':')
    const rows = this.#workers.get(key) ?? []
    const ref = typeof detail?.ref === 'string' && /^[0-9a-f]{64}$/.test(detail.ref) ? detail.ref : null
    // Repeated polls, retried relays and matching reports from a file and
    // hook are one call. An end without a matching ID is a separate report.
    let row = rows.find((r) => r.ids.has(eventId) || (ref && r.ref === ref))
    if (row?.ids.has(eventId)) {
      // A relay may omit arguments that later appear in a local recording.
      // Enrich only missing fields, leaving time, phase and call count intact.
      if (!row.text && !end && typeof detail?.text === 'string')
        row.text = cleanPreview(detail.text) || null
      row.ref ??= ref
      row.sources.add(source)
      if (source === 'local') this.#enrich(detail, key, row, event)
      return
    }
    const text = !end && typeof detail?.text === 'string' ? cleanPreview(detail.text) || null : null
    if (!row && !end && text) {
      row = rows.findLast(
        (r) =>
          r.tool === tool &&
          r.text === text &&
          (!ref || !r.ref) &&
          !r.sources.has(source) &&
          Math.abs(r.at - at) <= 2000
      )
    }
    if (!row) {
      row = {
        id: ++this.#serial,
        ref,
        ids: new Set(),
        sources: new Set(),
        at,
        tool,
        text,
        phase: 'started',
        endedAt: null,
      }
      rows.push(row)
    }
    if (row.ids.size < 12) row.ids.add(eventId)
    row.sources.add(source)
    row.ref ??= ref
    if (end) {
      row.phase = errors.has(kind) || row.phase === 'error' ? 'error' : 'returned'
      row.endedAt ??= at
    } else {
      row.at = Math.min(row.at, at)
      row.text ??= text
      row.tool = tool
      if (row.endedAt == null && kind === 'PermissionRequest') row.phase = 'approval'
    }
    if (source === 'local') this.#enrich(detail, key, row, event)
    rows.sort((a, b) => a.at - b.at || a.id - b.id)
    if (rows.length > maxRows) rows.splice(0, rows.length - maxRows)
    this.#workers.delete(key)
    this.#workers.set(key, rows)
    if (this.#workers.size > maxWorkers) this.#workers.delete(this.#workers.keys().next().value)
  }
  read(key, now = Date.now()) {
    return (this.#workers.get(key) ?? [])
      .filter((r) => r.at > now - ttl)
      .map(({ id, at, tool, text, phase, endedAt, result }) => ({
        id,
        at,
        tool,
        text,
        phase,
        endedAt,
        ...(result ? { result: { ...result } } : {}),
      }))
  }
  visuals(key, now = Date.now()) {
    return this.#frames.list(key, this.read(key, now), now)
  }
  frame(key, id, now = Date.now()) {
    return this.#frames.frame(key, this.read(key, now), id, now)
  }
  close() {
    this.#frames.close()
    clearInterval(this.#sweep)
    this.#workers.clear()
  }
}
