// Gemini CLI's ChatRecordingService appends a metadata header, messages (which
// may repeat with an updated tool status), and $set metadata patches. Older
// releases rewrite a single .json snapshot. Never retain a transcript or args.
// https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/services/chatRecordingTypes.ts
import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { normalizeHook, sanitizeEvent } from './events.mjs'
import { annotate, annotateImage, annotateResult } from './monitor.mjs'
import { geminiStats } from './result-stats.mjs'
import { geminiImage } from './tool-images.mjs'

const recent = 10 * 60_000
// Leave room for a full base64 tool image plus surrounding call metadata.
const maxBytes = 4 * 1024 * 1024
const hash = (value) => createHash('sha256').update(value).digest('hex')
const time = (value) => (typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN)
const list = (value) => (Array.isArray(value) ? value : [])
const valid = (value) => typeof value === 'string' && /^[\w-][\w.-]{0,159}$/.test(value)
const failures = new Set(['ERROR', 'ERROR_NO_COMPLETE_TASK_CALL', 'TIMEOUT', 'MAX_TURNS'])

async function directory(path) {
  try {
    if ((await lstat(path)).isDirectory()) return await readdir(path, { withFileTypes: true })
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
  }
  return []
}

async function read(file, max, lines = false) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const entry = await fd.stat()
    if (!entry.isFile() || !entry.size || (!lines && entry.size > max)) return ''
    const part = async (start, size) => {
      const data = Buffer.alloc(size)
      const { bytesRead } = await fd.read(data, 0, size, start)
      return data.toString('utf8', 0, bytesRead)
    }
    if (entry.size <= max) return await part(0, entry.size)
    // Read just the identity and latest complete records on large files.
    const header = await part(0, 32768)
    if (!header.includes('\n')) return ''
    const tail = await part(entry.size - max, max)
    return header.split('\n', 1)[0] + (tail.includes('\n') ? tail.slice(tail.indexOf('\n')) : '')
  } finally {
    await fd.close()
  }
}

async function candidates(base, sandbox, cutoff) {
  let tmp = base
  for (const segment of [...(sandbox ? ['.cache'] : []), '.gemini', 'tmp']) {
    tmp = join(tmp, segment)
    const stat = await lstat(tmp).catch((error) => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    })
    if (!stat?.isDirectory()) return []
  }
  const found = []
  let remainingFiles = 2048
  let remainingDirs = 256
  const projects = (await directory(tmp)).filter((e) => e.isDirectory()).slice(0, 128)
  for (const project of projects) {
    if (!remainingFiles) break
    const root = join(tmp, project.name)
    const chats = join(root, 'chats')
    const entries = await directory(chats)
    const files = entries
      .filter((e) => e.isFile() && /^session-.*\.jsonl?$/.test(e.name))
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(0, Math.min(remainingFiles, 128))
      .map((e) => ({ file: join(chats, e.name), root }))
    for (const dir of entries.filter((e) => e.isDirectory() && valid(e.name)).slice(0, 128)) {
      if (files.length >= remainingFiles || !remainingDirs) break
      remainingDirs--
      const children = join(chats, dir.name)
      for (const entry of (await directory(children)).slice(0, 128)) {
        if (files.length >= remainingFiles) break
        if (entry.isFile() && /\.jsonl?$/.test(entry.name))
          files.push({ file: join(children, entry.name), root, parent: dir.name })
      }
    }
    remainingFiles -= files.length
    for (let i = 0; i < files.length; i += 32) {
      await Promise.all(
        files.slice(i, i + 32).map(async (candidate) => {
          const stat = await lstat(candidate.file).catch(() => null)
          if (stat?.isFile() && stat.mtimeMs >= cutoff)
            found.push({
              ...candidate,
              mtime: Math.trunc(stat.mtimeMs),
              version: [stat.ino, stat.mtimeMs, stat.size].join(':'),
            })
        })
      )
    }
  }
  return found
}

function parse(buffer, lines) {
  const header = {}
  const messages = []
  const add = (record) => {
    if (record == null || typeof record !== 'object') return
    if (record.$set || record.sessionId) {
      const update = record.$set ?? record
      for (const key of ['sessionId', 'projectHash', 'startTime', 'lastUpdated', 'kind'])
        if (update[key] !== undefined) header[key] = update[key]
      if (update.subagentMetadata) {
        const { parentSessionId, agentName, terminateReason } = update.subagentMetadata
        if (parentSessionId) header.parent = parentSessionId
        if (agentName) header.role = agentName
        if (terminateReason) header.reason = terminateReason
      }
      if (Array.isArray(update.messages)) {
        messages.length = 0
        for (const item of update.messages) messages.push(item)
      }
    } else if (record.type) messages.push(record)
  }
  if (!lines) add(JSON.parse(buffer))
  else
    for (const line of buffer.split('\n')) {
      if (!line) continue
      try {
        add(JSON.parse(line))
      } catch {
        /* A record may still be appending. */
      }
    }
  return { header, messages }
}

function events({ header, messages }, { parent, mtime }, root, now, speech) {
  const id = header.sessionId
  const child = header.kind === 'subagent' || !!parent
  const session = child ? (header.parent ?? parent) : id
  if (!valid(id) || !valid(session) || (child && (id === session || (parent && parent !== session))))
    return []
  const base = { provider: 'gemini', session, id, projectKey: header.projectHash }
  if (isAbsolute(root) && hash(root) === header.projectHash) base.project = root.split(/[\\/]/).at(-1)
  if (child) base.role = header.role
  const seen = new Map()
  function push(event, call, message) {
    if (!Number.isFinite(event.at) || event.at < now - recent || event.at > now + 1000) return
    const safe = sanitizeEvent({ ...event, ...base })
    if (!safe || seen.has(safe.eventId)) return
    if (call) annotate(safe, call.name, safe.kind === 'BeforeTool' ? call.args : undefined, call.id)
    if (call && safe.kind === 'AfterTool' && call.status === 'success') {
      const image = geminiImage(call)
      if (image) annotateImage(safe, image)
    }
    if (call && (safe.kind === 'AfterTool' || safe.kind === 'ToolFailed')) {
      const stats = geminiStats(call)
      if (stats) annotateResult(safe, stats)
    }
    if (message) speech?.gemini(safe, message, call)
    seen.set(safe.eventId, safe)
  }
  const start = time(header.startTime)
  if (child) push({ kind: 'AgentStart', state: 'working', at: start })
  else push({ kind: 'SessionStart', state: 'starting', at: start })
  for (const message of messages) {
    const at = time(message?.timestamp)
    if (message?.type === 'user') {
      if (!child) push({ kind: 'BeforeAgent', state: 'working', at, eventId: message.id })
      continue
    }
    if (message?.type !== 'gemini') continue
    const calls = list(message.toolCalls)
    if (!calls.length)
      push({ kind: 'ModelReply', state: 'unknown', at, eventId: message.id }, null, message)
    for (const call of calls) {
      if (typeof call?.id !== 'string' || !call.id || call.id.length > 512 || !call.name) continue
      const timestamp = time(call.timestamp)
      const instant = Number.isFinite(timestamp) ? timestamp : at
      const hook = (kind) => {
        const event = normalizeHook(
          'gemini',
          {
            hook_event_name: kind,
            session_id: id,
            tool_name: call.name,
            tool_use_id: valid(call.id) ? call.id : hash(call.id),
            tool_input: call.args,
            tool_response: call.status === 'error' ? { error: true } : undefined,
          },
          instant
        )
        if (event) push(event, call, kind === 'BeforeTool' ? message : null)
      }
      // A successful call proves an invocation even on releases which only
      // persist the result. A denied or merely queued call earns no credit.
      if (call.status === 'executing' || call.status === 'success') hook('BeforeTool')
      if (call.status === 'success' || call.status === 'error') hook('AfterTool')
    }
  }
  if (child && typeof header.reason === 'string') {
    const state =
      header.reason === 'GOAL' ? 'completed' : failures.has(header.reason) ? 'failed' : 'stopped'
    // Gemini writes the termination patch without its own timestamp.
    push({ kind: 'AgentFinish', state, at: mtime })
  }
  return [...seen.values()].sort((a, b) => a.at - b.at)
}

export function createGeminiScanner({ home = homedir(), env = {}, known = () => false, speech } = {}) {
  const base = isAbsolute(env.GEMINI_CLI_HOME || '') ? env.GEMINI_CLI_HOME : home
  let cache = new Map(),
    previousScan
  return async function scan(now = Date.now()) {
    const next = new Map()
    const result = []
    const roots = new Map()
    const files = (
      await Promise.all([false, true].map((sandbox) => candidates(base, sandbox, now - recent)))
    ).flat()
    for (const entry of files
      .sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file))
      .slice(0, 64)) {
      const { file, root, version } = entry
      let found = cache.get(file)
      if (found?.version !== version) {
        try {
          const lines = file.endsWith('.jsonl')
          const recording = parse(await read(file, maxBytes, lines), lines)
          if (!roots.has(root))
            roots.set(root, (await read(join(root, '.project_root'), 4096).catch(() => '')).trim())
          const data = events(recording, entry, roots.get(root), now, speech)
          // Observe the end of a known run. Never import an already finished
          // subagent into an office opened after it terminated.
          if (
            recording.header.reason &&
            !found?.data.length &&
            !data.some((e) => e.at > previousScan || known('gemini:' + e.session + ':' + e.id))
          )
            data.length = 0
          found = { version, data }
        } catch {
          continue
        }
      }
      next.set(file, found)
      for (const event of found.data) if (event.at >= now - recent) result.push(event)
    }
    previousScan = now
    cache = next
    return result.sort((a, b) => a.at - b.at)
  }
}
