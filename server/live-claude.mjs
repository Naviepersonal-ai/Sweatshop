// Claude Code writes session, ordinary subagent and Workflow agent transcripts
// separately. Keep speech excerpts separate from recorded event metadata.
import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { normalizeHook, sanitizeEvent } from './events.mjs'
import { annotate, annotateImage, annotateResult, annotation } from './monitor.mjs'
import { claudeStats } from './result-stats.mjs'
import { claudeImage } from './tool-images.mjs'

const windowMs = 600_000
const MiB = 1024 * 1024
const options = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
const validId = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,159}$/
const stat = (path) => lstat(path).catch(() => null)
const items = async (path) =>
  (await stat(path))?.isDirectory() ? readdir(path, { withFileTypes: true }).catch(() => []) : []
const parse = (line) => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

async function metadata(path, limit = 65536) {
  let file
  try {
    file = await open(path, options)
    const info = await file.stat()
    if (!info.isFile() || info.size > limit) return
    const bytes = Buffer.alloc(info.size)
    await file.read(bytes, 0, info.size, 0)
    return { bytes, at: Math.floor(info.mtimeMs) }
  } catch {
    return
  } finally {
    await file?.close()
  }
}

async function registry(root, now) {
  const sessions = new Map()
  for (const entry of await items(join(root, 'sessions'))) {
    if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue
    const data = await metadata(join(root, 'sessions', entry.name))
    const value = parse(data?.bytes)
    if (
      !value ||
      value.pid !== Number(entry.name.slice(0, -5)) ||
      value.pid <= 0 ||
      typeof value.sessionId !== 'string' ||
      !validId.test(value.sessionId)
    )
      continue
    // A PID file can outlive a process. No commands or process arguments are read.
    try {
      process.kill(value.pid, 0)
    } catch {
      continue
    }
    const at = value.statusUpdatedAt ?? value.updatedAt ?? value.startedAt
    // An idle editor is not a worker currently waiting on a subagent.
    if (Number.isSafeInteger(at) && at >= now - windowMs && at <= now && value.status === 'busy') {
      sessions.set(value.sessionId, { at, cwd: value.cwd })
    }
  }
  return sessions
}

function activity(base, at, state = 'working') {
  const hook = normalizeHook('claude', { ...base, hook_event_name: 'SessionStart' }, at)
  return hook && sanitizeEvent({ ...hook, kind: 'SessionActivity', state, eventId: undefined })
}

function observe(row, base, at, pending) {
  const hook = (kind, props) => normalizeHook('claude', { ...base, hook_event_name: kind, ...props }, at)
  const blocks = Array.isArray(row.message?.content) ? row.message.content : []
  const events = []
  for (const block of blocks) {
    if (
      row.type === 'assistant' &&
      block?.type === 'tool_use' &&
      typeof block.id === 'string' &&
      validId.test(block.id)
    ) {
      const call = hook('PreToolUse', {
        tool_name: block.name,
        tool_use_id: block.id,
        tool_input: block.input,
      })
      if (call) {
        annotate(call, block.name, block.input, block.id)
        events.push({ event: call, start: annotation(call).ref })
      }
    } else if (
      row.type === 'user' &&
      block?.type === 'tool_result' &&
      typeof block.tool_use_id === 'string' &&
      validId.test(block.tool_use_id)
    ) {
      const props = { tool_use_id: block.tool_use_id }
      const event = hook(block.is_error ? 'PostToolUseFailure' : 'PostToolUse', props)
      if (event) {
        // A result contains only its call ID. Resolve its tool label later
        // when the reverse-read transcript is replayed in timestamp order.
        annotate(event, event.tool, undefined, block.tool_use_id)
        const result = { event, end: annotation(event).ref, stats: claudeStats(block.content) }
        // We read newest first. Keep a bounded set of candidate frames only
        // until the corresponding invocation can be verified in forward order.
        if (!block.is_error && pending.left > 0) {
          const image = claudeImage(block.content)
          if (image && image.length <= pending.left) {
            result.image = image
            pending.left -= image.length
          }
        }
        events.push(result)
      }
    }
  }
  if (events.length) return events
  if (row.type === 'assistant' && row.message?.stop_reason === 'end_turn') {
    return [
      { event: hook(base.agent_id ? 'SubagentStop' : 'Stop', { prompt_id: row.promptId ?? row.uuid }) },
    ]
  }
  return [{ event: activity(base, at) }]
}

// Read backwards in chunks until the visible time window or previous scan.
// Some transcripts run to hundreds of MiB. Do not retain raw lines between scans.
async function transcript(path, info, cache, base, now, budget, speech) {
  let file
  const events = []
  try {
    file = await open(path, options)
    const current = await file.stat()
    if (!current.isFile() || current.ino !== info.ino) return events
    const parts = []
    const pending = { left: 8 * MiB }
    let offset = info.size,
      remainder = Buffer.alloc(0),
      end = info.size
    const floor = Math.max(cache.offset, info.size - Math.min(64 * MiB, budget.left))
    while (offset > floor) {
      const size = Math.min(offset - floor, MiB)
      offset -= size
      const data = Buffer.alloc(size)
      const { bytesRead } = await file.read(data, 0, size, offset)
      if (bytesRead !== size) return events
      budget.left -= size
      const chunk = Buffer.concat([data, remainder])
      let stop = chunk.length
      let stale = false
      for (;;) {
        const i = stop ? chunk.lastIndexOf(10, stop - 1) : -1
        if (i < 0 && offset !== cache.offset) break
        if (stop > i + 1) {
          const line = chunk.subarray(i + 1, stop)
          const prefix = line.toString('utf8', 0, 128)
          // Skip wire copies of chat messages and references to previous API requests.
          if (!/^\{"type":"(api-request|data-flow-records|call-started)/.test(prefix)) {
            const row = parse(line)
            if (!row && offset + stop === info.size) end = offset + i + 1
            if (
              row &&
              (row.type === 'assistant' || row.type === 'user') &&
              !row.isMeta &&
              !row.isCompactSummary &&
              !row.isVisibleInTranscriptOnly &&
              row.sessionId === base.session_id &&
              (row.agentId == null || row.agentId === base.agent_id)
            ) {
              const at = Date.parse(row.timestamp)
              if (at < now - windowMs) stale = true
              else if (at <= now + 1000) {
                base.cwd ??= row.cwd
                // Reduce each record immediately, before reading the next chunk.
                // Keep bounded display excerpts separate from event metadata.
                const events = observe(row, base, at, pending)
                speech?.claude(events[0]?.event, row)
                parts.push(events)
              }
            }
          }
        }
        if (i < 0) break
        stop = i
      }
      if (stale) break
      remainder = stop > 4 * MiB ? Buffer.alloc(0) : chunk.subarray(0, stop)
    }
    for (const calls of parts.reverse()) {
      for (const { event, start, end, image, stats } of calls) {
        if (!event) continue
        if (start) cache.tools.set(start, { tool: event.tool, at: event.at })
        if (end) {
          const call = cache.tools.get(end)
          event.tool = call?.tool ?? event.tool
          if (call && call.at <= event.at && call.at >= now - windowMs) {
            if (image) annotateImage(event, image)
            if (stats && (call.tool === 'Bash' || call.tool === 'PowerShell'))
              annotateResult(event, stats)
          }
          cache.tools.delete(end)
        }
        events.push(event)
      }
    }
    if (cache.tools.size > 512) cache.tools.clear()
    cache.offset = end
    return events
  } catch {
    return []
  } finally {
    await file?.close()
  }
}

export function createClaudeScanner({ home = homedir(), env = {}, known = () => false, speech } = {}) {
  const root =
    env.CLAUDE_CONFIG_DIR && isAbsolute(env.CLAUDE_CONFIG_DIR)
      ? env.CLAUDE_CONFIG_DIR
      : join(home, '.claude')
  const projects = join(root, 'projects')
  const files = new Map()
  let previousScan
  return async function scan(now = Date.now()) {
    const sessions = await registry(root, now)
    const events = []
    const budget = { left: 128 * MiB }
    for (const [session_id, { at, cwd }] of sessions) {
      const report = activity({ session_id, cwd }, at)
      if (report) events.push(report)
    }
    async function track(dir, name, session_id, agent_id, finished = false) {
      const path = join(dir, name)
      const info = await stat(path)
      if (!info?.isFile() || info.mtimeMs < now - windowMs) return
      let cache = files.get(path)
      if (!cache || cache.ino !== info.ino || cache.offset > info.size) {
        cache = { ino: info.ino, offset: 0, tools: new Map() }
        files.set(path, cache)
      }
      cache.seen = now
      if (cache.closed && cache.size === info.size) return
      const base = { session_id, agent_id, cwd: sessions.get(session_id)?.cwd }
      let metaAt
      if (agent_id) {
        const data = await metadata(join(dir, 'agent-' + agent_id + '.meta.json'))
        const meta = parse(data?.bytes)
        base.agent_type = meta?.agentType
        if (meta?.finished === true) {
          finished = true
          metaAt = data.at
        }
      }
      // Do not populate a new office with recently finished historical agents.
      const alreadyVisible = () => known('claude:' + session_id + ':' + (agent_id ?? session_id))
      if (finished && !cache.latest && !(info.mtimeMs > previousScan) && !alreadyVisible()) {
        cache.closed = true
        cache.size = info.size
        return
      }
      const batch =
        cache.offset < info.size && budget.left > 0
          ? await transcript(path, info, cache, base, now, budget, speech)
          : []
      const latest = batch.at(-1) ?? cache.latest
      if (!latest) return
      cache.size = info.size
      cache.latest = latest
      if (finished && latest.state !== 'completed') {
        // Workflow journals report a result but no timestamp. The last observed
        // write to this worker's own transcript bounds its final activity.
        const at = Math.max(latest.at, metaAt ?? Math.floor(info.mtimeMs))
        const stop = normalizeHook('claude', { ...base, hook_event_name: 'SubagentStop' }, at)
        if (stop) batch.push(stop)
      }
      cache.closed = finished || latest.state === 'completed'
      if (
        cache.closed &&
        cache.offset === info.size &&
        !cache.published &&
        !(latest.at > previousScan) &&
        !alreadyVisible()
      )
        return
      cache.published = true
      events.push(...batch)
    }
    async function children(dir, session, workflow = false) {
      const entries = await items(dir)
      const finished = new Set()
      if (workflow && entries.some((e) => e.isFile() && e.name === 'journal.jsonl')) {
        const journal = await metadata(join(dir, 'journal.jsonl'), 2 * MiB)
        for (const line of journal?.bytes.toString().split('\n') ?? []) {
          const record = parse(line)
          if (record?.type === 'result') finished.add(record.agentId)
          if (record?.type === 'started') finished.delete(record.agentId)
        }
      }
      for (const entry of entries) {
        const id = entry.name.slice(6, -6)
        if (
          entry.isFile() &&
          entry.name.startsWith('agent-') &&
          entry.name.endsWith('.jsonl') &&
          validId.test(id) &&
          id !== session
        )
          await track(dir, entry.name, session, id, finished.has(id))
        if (!workflow && entry.isDirectory() && entry.name === 'workflows') {
          for (const run of await items(join(dir, 'workflows')))
            if (run.isDirectory()) await children(join(dir, 'workflows', run.name), session, true)
        }
      }
    }
    for (const project of await items(projects)) {
      if (!project.isDirectory()) continue
      const dir = join(projects, project.name)
      for (const entry of await items(dir)) {
        if (entry.isFile() && entry.name.endsWith('.jsonl') && validId.test(entry.name.slice(0, -6))) {
          await track(dir, entry.name, entry.name.slice(0, -6))
        }
        if (entry.isDirectory() && validId.test(entry.name))
          await children(join(dir, entry.name, 'subagents'), entry.name)
      }
    }
    for (const [path, cache] of files) if (cache.seen !== now) files.delete(path)
    previousScan = now
    return events.sort((a, b) => a.at - b.at)
  }
}
