// The local thread index is shared by CLI, desktop and IDE sessions. It supplies
// candidate paths only. A thread row, lock file or mtime is never evidence of work.
import { DatabaseSync } from 'node:sqlite'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { normalizeHook, sanitizeEvent } from './events.mjs'
import { annotate, annotateImage, annotateResult } from './monitor.mjs'
import { codexStats } from './result-stats.mjs'
import { codexImage } from './tool-images.mjs'

const windowMs = 600_000
const tail = 512 * 1024
const maxTail = 16 * tail
const maxFiles = 64
const valid = (s) => typeof s === 'string' && /^[a-zA-Z0-9_.-]{1,160}$/.test(s)

async function indexed(root, cutoff) {
  const file = join(root, 'state_5.sqlite')
  if (!(await lstat(file)).isFile()) return []
  const db = new DatabaseSync(file, { readOnly: true, timeout: 50 })
  try {
    // Ignore synthetic review, compaction and other internal worker threads.
    return db
      .prepare(
        `SELECT rollout_path FROM threads WHERE archived=0
      AND updated_at>=? AND (source NOT LIKE '%subagent%' OR source LIKE '%thread_spawn%')
      ORDER BY updated_at DESC LIMIT ?`
      )
      .all(Math.floor(cutoff / 1000), maxFiles)
      .map((r) => r.rollout_path)
  } finally {
    db.close()
  }
}

// Some installations have no SQLite index yet. Also catch new sessions that
// have not been indexed, including around local/UTC midnight.
async function candidates(root, sessions, now) {
  // macOS stores aliases such as /var and /private/var interchangeably.
  const prefix = resolve(root, 'sessions') + sep
  const files = new Set()
  for (const path of await indexed(root, now - windowMs).catch(() => [])) {
    if (typeof path !== 'string' || !isAbsolute(path)) continue
    const full = resolve(path)
    if (full.startsWith(prefix)) files.add(join(sessions, full.slice(prefix.length)))
    else if (full.startsWith(sessions + sep)) files.add(full)
  }
  const dirs = new Set([sessions])
  for (const at of [now, now - windowMs]) {
    const d = new Date(at)
    dirs.add(join(sessions, ...d.toISOString().slice(0, 10).split('-')))
    dirs.add(
      join(
        sessions,
        String(d.getFullYear()),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')
      )
    )
  }
  for (const dir of dirs) {
    if (files.size >= maxFiles) break
    if ((await realpath(dir).catch(() => null)) !== dir) continue
    const names = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const name of names
      .filter((n) => n.isFile() && /^rollout-[\w.:-]+\.jsonl$/.test(n.name))
      .map((n) => n.name)
      .sort()
      .reverse()) {
      files.add(join(dir, name))
      if (files.size >= maxFiles) break
    }
  }
  return [...files]
}

function parse(line) {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

// The existing hook classifier recognizes test runners. Supply just the command
// prefix in memory, never persist arguments or interpret code-mode JS text.
function shellInput(tool, obj) {
  if (!['exec_command', 'shell_command', 'shell'].includes(tool)) return
  const cmd = obj?.cmd ?? obj?.command
  if (typeof cmd === 'string') return { command: cmd.slice(0, 160) }
}

async function bytes(file, start, length) {
  const data = Buffer.allocUnsafe(length)
  const { bytesRead } = await file.read(data, 0, length, start)
  return data.subarray(0, bytesRead)
}
function createCursor(header, info) {
  if (header?.type !== 'session_meta') return
  const p = header.payload
  if (!valid(p?.id)) return
  const sub = p.source?.subagent ?? p.source?.subAgent
  if (sub && !sub.thread_spawn) return
  const spawn = sub?.thread_spawn
  const parent = spawn?.parent_thread_id ?? p.parent_thread_id
  if ((sub || parent != null) && (!valid(parent) || parent === p.id)) return
  const session = parent ? (p.session_id && p.session_id !== p.id ? p.session_id : parent) : p.id
  const pathName =
    typeof p.agent_path === 'string' && p.agent_path.startsWith('/root/') ? basename(p.agent_path) : null
  const identity = normalizeHook(
    'codex',
    {
      hook_event_name: 'SessionStart',
      session_id: session,
      agent_id: p.id,
      cwd: p.cwd,
      agent_type: parent && (p.agent_role || spawn?.agent_role || pathName || p.agent_nickname),
    },
    0
  )
  if (!identity) return
  const { id, role, project, projectKey } = identity
  return {
    who: { provider: 'codex', session, id, parent, role, project, projectKey },
    created: Date.parse(p.timestamp || header.timestamp),
    fork: Boolean(parent || p.forked_from_id),
    inode: info.ino,
    offset: 0,
    events: [],
    tools: new Map(),
  }
}

function observe(c, row, now, speech) {
  const p = row?.payload
  const at = Date.parse(row?.timestamp)
  if (!p || !Number.isFinite(at) || at < now - windowMs || at > now + 5_000) return
  const signal = row.type === 'event_msg'
  const start = signal && p.type === 'task_started'
  // A fork is seeded by replaying the parent's entire transcript with NEW
  // timestamps. Ignore everything before a genuine local turn. A bounded tail
  // can start mid-turn, so allow later evidence after the replay burst ends.
  if (row.type === 'session_meta' && p.id !== c.who.id) {
    c.fork = true
    c.replaying = true
  }
  if (c.fork && !c.local) {
    const inherited =
      start &&
      ((p.started_at && p.started_at < Math.floor(c.created / 1000)) ||
        (c.who.parent && p.root_turn_id && p.root_turn_id === p.turn_id))
    if (inherited) c.replaying = true
    if (inherited || (!start && (c.replaying || !(at > c.created + 2000)))) return
    c.local = true
  }
  if (start) {
    c.turn = p.turn_id
    c.tools.clear()
    c.ended = false
  }
  if (c.ended) return
  let kind, tool, input, image, stats
  if (start) kind = 'UserPromptSubmit'
  else if (signal && p.type === 'task_complete') kind = 'Stop'
  else if (signal && p.type === 'turn_aborted') kind = 'Interrupt'
  else if (signal && p.type === 'agent_message') kind = 'SessionActivity'
  else if (row.type === 'response_item' && valid(p.call_id)) {
    if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      if (typeof p.name !== 'string') return
      kind = 'PreToolUse'
      tool = p.name
      input =
        p.type === 'custom_tool_call'
          ? p.input
          : typeof p.arguments === 'string'
            ? parse(p.arguments)
            : p.arguments
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      kind = 'PostToolUse'
      const call = c.tools.get(p.call_id)
      if (!call || p.type !== call.type + '_output') return
      tool = call.tool
      if (call.at <= at && call.at >= now - windowMs) {
        if (!p.is_error && p.success !== false) image = codexImage(p.output)
        stats = codexStats(tool, p.output)
      }
      c.tools.delete(p.call_id)
    }
  }
  if (!kind) return
  const e =
    kind === 'SessionActivity'
      ? sanitizeEvent({ ...c.who, at, kind, state: 'working' })
      : normalizeHook(
          'codex',
          {
            hook_event_name: kind,
            session_id: c.who.session,
            agent_id: c.who.id,
            tool_name: tool,
            tool_use_id: p.call_id,
            tool_input: shellInput(tool, input),
            turn_id: p.turn_id ?? c.turn,
          },
          at
        )
  if (!e) return
  if (kind === 'PreToolUse') {
    c.tools.set(p.call_id, { tool: e.tool, type: p.type, at })
    if (c.tools.size > 128) c.tools.delete(c.tools.keys().next().value)
  }
  if (kind === 'Stop' || kind === 'Interrupt') c.ended = true
  const event = sanitizeEvent({ ...e, ...c.who })
  if (event) {
    if (kind === 'PreToolUse' || kind === 'PostToolUse') annotate(event, tool, input, p.call_id)
    if (image) annotateImage(event, image)
    if (stats) annotateResult(event, stats)
    speech?.codex(event, row, input)
    c.events.push(event)
  }
}

// A single screenshot or tool output can push a whole turn past the first
// half MiB. Walk towards the time boundary, stopping at fork creation so we
// do not read megabytes of copied history for each child.
async function recentBytes(file, cursor, size, now) {
  let start = size
  const floor = Math.max(cursor.offset, size - maxTail)
  const boundary = Math.max(now - windowMs, cursor.fork && cursor.created ? cursor.created + 1000 : 0)
  const chunks = []
  while (start > floor) {
    const length = Math.min(tail, start - floor)
    start -= length
    const chunk = await bytes(file, start, length)
    chunks.push(chunk)
    const first = chunk.indexOf(10)
    if (first < 0) continue
    const prefix = chunk.toString('utf8', first + 1, first + 128)
    const timestamp = /^\{"timestamp":"([^"]+)"/.exec(prefix)?.[1]
    if (timestamp && Date.parse(timestamp) <= boundary) break
  }
  return { start, buf: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks.reverse()) }
}

async function update(path, sessions, cache, now, speech) {
  if (typeof path !== 'string' || !path.endsWith('.jsonl') || !resolve(path).startsWith(sessions + sep))
    return
  const info = await lstat(path)
  if (!info.isFile() || info.mtimeMs < now - windowMs || (await realpath(path)) !== resolve(path)) return
  let c = cache.get(path)
  if (
    c &&
    (info.ino !== c.inode || info.size < c.size || (info.mtimeMs !== c.mtime && info.size === c.size))
  )
    c = null
  if (c && info.size === c.size) return c
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    if (!c) {
      const head = await bytes(file, 0, Math.min(info.size, 128 * 1024))
      const end = head.indexOf(10)
      if (end < 0) return
      c = createCursor(parse(head.subarray(0, end).toString()), info)
      if (!c) return
    }
    const { start, buf } = await recentBytes(file, c, info.size, now)
    // Skip a clipped first line and retry partial final lines on the next append.
    let i = start === c.offset ? 0 : buf.indexOf(10) + 1
    for (let end; (end = buf.indexOf(10, i)) >= 0; i = end + 1) {
      observe(c, parse(buf.subarray(i, end).toString()), now, speech)
    }
    c.offset = start + i
    c.mtime = info.mtimeMs
    c.size = info.size
    c.events = c.events.filter((e) => e.at >= now - windowMs).slice(-4096)
    return c
  } finally {
    await file.close()
  }
}

export function createCodexScanner({
  home = homedir(),
  env = process.env,
  known = () => false,
  speech,
} = {}) {
  const root = env.CODEX_HOME && isAbsolute(env.CODEX_HOME) ? env.CODEX_HOME : join(home, '.codex')
  let cache = new Map()
  let previousScan
  return async function scan(now = Date.now()) {
    const path = join(root, 'sessions')
    if (!(await lstat(path).catch(() => null))?.isDirectory()) return []
    const sessions = await realpath(path).catch(() => null)
    if (!sessions) return []
    const next = new Map()
    const files = await candidates(root, sessions, now)
    for (const path of files) {
      const c = await update(path, sessions, cache, now, speech).catch(() => null)
      if (c) next.set(path, c)
    }
    cache = next
    const result = []
    for (const c of next.values()) {
      const latest = c.events.at(-1)
      if (!latest || latest.at < now - windowMs) continue
      // Skip completed history on initial load, but include brief tasks that
      // start and finish between polls. Never manufacture a completion time.
      if (
        !c.visible &&
        c.ended &&
        !(latest.at > previousScan) &&
        !known('codex:' + latest.session + ':' + latest.id)
      )
        continue
      c.visible = true
      for (const event of c.events) if (event.at >= now - windowMs) result.push(event)
    }
    previousScan = now
    return result.sort((a, b) => a.at - b.at)
  }
}
