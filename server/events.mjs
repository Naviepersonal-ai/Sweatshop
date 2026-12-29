// This file also runs inside the standalone hook relay. Keep it dependency-free.
import { createHash } from 'node:crypto'

const common = [
  'SessionStart',
  'UserPromptSubmit',
  'SubagentStart',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'SubagentStop',
  'Stop',
  'Interrupt',
  'SessionEnd',
]
export const HOOK_NAMES = Object.freeze({
  codex: Object.freeze(common),
  claude: Object.freeze([...common, 'PostToolUseFailure', 'StopFailure']),
  gemini: Object.freeze([
    'SessionStart',
    'BeforeAgent',
    'BeforeTool',
    'Notification',
    'AfterTool',
    'AfterAgent',
    'SessionEnd',
  ]),
})
const extraKinds = {
  codex: [
    'SessionActivity',
    'ThreadStatusChanged',
    'ThreadDiscovered',
    'ThreadClosed',
    'TurnStarted',
    'TurnCompleted',
  ],
  claude: ['SessionActivity'],
  gemini: ['AgentStart', 'AgentFinish', 'ToolFailed', 'ModelReply'],
}
const states = new Set([
  'starting',
  'working',
  'editing',
  'running',
  'testing',
  'approval',
  'waiting',
  'stopped',
  'completed',
  'failed',
  'disconnected',
  'unknown',
])
const hookStates = {
  SessionStart: 'starting',
  SubagentStart: 'starting',
  UserPromptSubmit: 'working',
  BeforeAgent: 'working',
  PermissionRequest: 'approval',
  Notification: 'approval',
  PostToolUse: 'working',
  AfterTool: 'working',
  PostToolUseFailure: 'working',
  Stop: 'completed',
  SubagentStop: 'completed',
  AfterAgent: 'completed',
  SessionEnd: 'stopped',
  Interrupt: 'stopped',
  StopFailure: 'failed',
}
const toolHooks = new Set([
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'PostToolUseFailure',
  'BeforeTool',
  'AfterTool',
])
const editors = new Set([
  'apply_patch',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'write_file',
  'replace',
  'edit_file',
])
const shells = new Set([
  'Bash',
  'PowerShell',
  'exec_command',
  'exec',
  'shell',
  'shell_command',
  'run_shell_command',
])
const waits = new Set(['wait_agent', 'wait_for_agent', 'wait'])
const tools = new Set([
  ...editors,
  ...shells,
  ...waits,
  'Read',
  'Glob',
  'Grep',
  'LS',
  'Task',
  'Agent',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
  'AskUserQuestion',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'Skill',
  'read_file',
  'read_many_files',
  'list_directory',
  'glob',
  'search_file_content',
  'grep_search',
  'web_fetch',
  'google_web_search',
  'write_todos',
  'complete_task',
  'codebase_investigator',
  'cli_help',
  'generalist',
  'browser_agent',
  'spawn_agent',
  'send_input',
  'close_agent',
  'update_plan',
  'view_image',
  'MCP',
  'Tool',
])

const hash = (text) => createHash('sha256').update(text).digest('hex')
const providerKnown = (value) => typeof value === 'string' && Object.hasOwn(HOOK_NAMES, value)
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const sensitive =
  /(?:^|[^a-z0-9])(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{15,}|github_pat_|AIza[\w-]{20,}|AKIA[A-Z0-9]{16}|Bearer\s)/i
const identifier = (value) =>
  typeof value === 'string' &&
  /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,159}$/.test(value) &&
  !sensitive.test(value)
const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const validTime = (value) => Number.isSafeInteger(value) && value >= 0 && value <= Date.now() + 60_000

function label(value, limit) {
  if (typeof value !== 'string' || value.length > limit || sensitive.test(value)) return
  // Permit Unicode project names, but keep paths, shell fragments and control characters out.
  if (!/^[\p{L}\p{N}\p{M}._+()\[\] -]+$/u.test(value) || !/[\p{L}\p{N}]/u.test(value)) return
  return value.trim()
}

function toolLabel(value) {
  if (tools.has(value)) return value
  return typeof value === 'string' && value.startsWith('mcp_') ? 'MCP' : 'Tool'
}

function activity(tool, input) {
  if (editors.has(tool)) return 'editing'
  if (waits.has(tool)) return 'waiting'
  if (!shells.has(tool)) return 'working'
  // Inspect just the invoking command, never return the command or its arguments.
  const command = typeof input?.command === 'string' ? input.command.slice(0, 160).trimStart() : ''
  const test =
    /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|vitest|jest)|(?:npx|bunx)\s+(?:jest|vitest|playwright\s+test)|node\s+--test|(?:go|cargo|dotnet|deno)\s+test|(?:python[\d.]*\s+-m\s+)?(?:pytest|unittest)|jest|vitest)(?:\s|$)/
  return test.test(command) ? 'testing' : 'running'
}

/** Rebuild the envelope at the trust boundary. Never spread data from a provider. */
export function sanitizeEvent(raw) {
  if (!record(raw)) return null
  const { provider, session, id, parent, state, kind, at } = raw
  if (
    !providerKnown(provider) ||
    !identifier(session) ||
    !identifier(id) ||
    !states.has(state) ||
    !validTime(at) ||
    !(HOOK_NAMES[provider].includes(kind) || extraKinds[provider].includes(kind))
  )
    return null
  if (parent != null && (!identifier(parent) || parent === id || id === session)) return null
  const event = { provider, session, id, state, kind, at }
  if (provider === 'codex' && digest(raw.turnKey)) event.turnKey = raw.turnKey
  if (id !== session) event.parent = parent ?? session
  const role = label(raw.role, 64)
  const project = label(raw.project, 128)
  if (role) event.role = role
  if (project) event.project = project
  if (digest(raw.projectKey)) event.projectKey = raw.projectKey
  if (raw.tool != null) event.tool = toolLabel(raw.tool)
  event.eventId = digest(raw.eventId)
    ? raw.eventId
    : hash(
        JSON.stringify([
          provider,
          session,
          id,
          kind,
          identifier(raw.eventId) ? raw.eventId : [state, event.tool, at],
        ])
      )
  return event
}

/** Convert native hook input to metadata before sending it over the loopback connection. */
export function normalizeHook(provider, payload, now = Date.now()) {
  if (!providerKnown(provider) || !record(payload) || !validTime(now)) return null
  const { hook_event_name: kind, session_id: session } = payload
  if (!HOOK_NAMES[provider].includes(kind) || !identifier(session)) return null
  if (kind === 'Notification' && payload.notification_type !== 'ToolPermission') return null
  // Gemini CLI's BeforeAgent/AfterAgent are turns of the main session. Only its
  // agent.start / agent.finish telemetry has stable identities for delegated work.
  const agent = provider === 'gemini' ? undefined : payload.agent_id
  if ((kind === 'SubagentStart' || kind === 'SubagentStop') && (!identifier(agent) || agent === session))
    return null
  if (agent != null && !identifier(agent)) return null
  const id = agent ?? session
  const tool = toolHooks.has(kind) ? toolLabel(payload.tool_name) : undefined
  const state = hookStates[kind] ?? activity(tool, payload.tool_input)
  const event = { provider, session, id, state, kind, at: now, tool }
  if (provider !== 'gemini') event.role = payload.agent_type
  if (provider === 'gemini' && kind === 'AfterTool' && payload.tool_response?.error) {
    event.kind = 'ToolFailed'
  }
  if (
    typeof payload.cwd === 'string' &&
    payload.cwd.length <= 4096 &&
    /^(?:[A-Za-z]:[\\/]|[\\/])/.test(payload.cwd)
  ) {
    const cwd = payload.cwd.replace(/[\\/]+$/, '')
    event.project = cwd.split(/[\\/]/).at(-1)
    event.projectKey = hash(cwd || '/')
  }
  // Turn IDs are not invocation IDs. Using a turn ID for tool events would
  // erase legitimate calls to the same tool within a single turn.
  const turn = provider === 'claude' ? payload.prompt_id : payload.turn_id
  if (provider === 'codex' && identifier(turn)) event.turnKey = hash(turn)
  let reference
  if (toolHooks.has(kind) && identifier(payload.tool_use_id)) reference = payload.tool_use_id
  else if (!toolHooks.has(kind) && identifier(turn)) reference = turn
  else if (
    provider === 'gemini' &&
    typeof payload.timestamp === 'string' &&
    payload.timestamp.length <= 40 &&
    Number.isFinite(Date.parse(payload.timestamp))
  ) {
    reference = [payload.timestamp, tool]
  }
  if (reference != null) event.eventId = hash(JSON.stringify([provider, session, id, kind, reference]))
  return sanitizeEvent(event)
}

const change = 'event: change\ndata: {}\n\n'
const heartbeat = ': keep-alive\n\n'

/** SSE is an invalidation signal. Re-subscribing always requests a fresh snapshot. */
export class EventHub {
  #store
  #clients = new Set()
  #seen = new Set()
  #heartbeat
  #sweep
  #closed = false

  constructor(store, { heartbeatMs = 15_000, sweepMs = 60_000, onError = () => {} } = {}) {
    this.#store = store
    this.#heartbeat = setInterval(() => this.#broadcast(heartbeat), heartbeatMs).unref()
    this.#sweep = setInterval(() => {
      try {
        this.sweep()
      } catch {
        onError('Failed to expire stale sessions')
      }
    }, sweepMs).unref()
  }

  get subscriberCount() {
    return this.#clients.size
  }

  ingest(raw, local = false, silent = false) {
    if (this.#closed) return false
    const event = sanitizeEvent(raw)
    if (!event) return false
    const key = [local, event.provider, event.session, event.id, event.eventId].join(':')
    if (this.#seen.has(key)) return false
    const changed = this.#store.ingest(event, local)
    // SQLite also deduplicates after restarts and after this small cache evicts an ID.
    if (this.#seen.size >= 16384) this.#seen.delete(this.#seen.values().next().value)
    this.#seen.add(key)
    if (changed && !silent) this.notify()
    return Boolean(changed)
  }

  sweep(now = Date.now()) {
    if (this.#closed) return 0
    const count = this.#store.expire(now - 15 * 60_000)
    if (count > 0) this.notify()
    return count
  }

  subscribe(response) {
    if (this.#closed || this.#clients.size >= 64) {
      response.writeHead(503, { 'Retry-After': '5' })
      response.end()
      return
    }
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    })
    this.#clients.add(response)
    const forget = () => this.#clients.delete(response)
    response.once('close', forget)
    response.once('error', forget)
    this.#write(response, 'retry: 1500\n' + change)
  }

  #write(response, data) {
    try {
      if (!response.destroyed && !response.writableEnded && response.write(data) !== false) return
    } catch {
      /* Dropped client. EventSource reconnects and requests the current snapshot. */
    }
    this.#clients.delete(response)
    response.destroy()
  }

  #broadcast(data) {
    for (const response of this.#clients) this.#write(response, data)
  }
  notify() {
    this.#broadcast(change)
  }

  close() {
    this.#closed = true
    clearInterval(this.#heartbeat)
    clearInterval(this.#sweep)
    for (const response of this.#clients) response.end()
    this.#clients.clear()
    this.#seen.clear()
  }
}
