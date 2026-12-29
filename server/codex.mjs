import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { Duplex } from 'node:stream'
import WebSocket from 'ws'
import { sanitizeEvent } from './events.mjs'

const digest = (text) => createHash('sha256').update(text).digest('hex')
const id = (value) => (typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,160}$/.test(value) ? value : null)
const millis = (value) =>
  Number.isSafeInteger(value) && value > 0 && value * 1000 <= Date.now() + 30_000 ? value * 1000 : 0
const terminal = new Map([
  ['completed', 'completed'],
  ['interrupted', 'stopped'],
  ['failed', 'failed'],
])
const unavailable = () =>
  new Error('Codex did not confirm this request. Check the original session before retrying.')
const changed = () => new Error('No matching active Codex turn. Refresh the worker before continuing.')
const sourceKinds = ['cli', 'vscode', 'exec', 'appServer', 'subAgentThreadSpawn']
const recentWindow = 120_000

// The CLI proxy is a raw local byte tunnel, not a JSONL stdio app-server.
// ws handles HTTP Upgrade, masking, pings, and fragmented messages. No TCP
// connection is opened. The CLI selects its existing control socket.
function openProxy(executable) {
  const child = spawn(executable, ['app-server', 'proxy'], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false,
  })
  const io = Duplex.from({ readable: child.stdout, writable: child.stdin })
  child.on('error', () => io.destroy(unavailable()))
  child.once('exit', () => io.destroy())
  const socket = new WebSocket('ws://localhost/', {
    createConnection: () => io,
    perMessageDeflate: false,
    handshakeTimeout: 5000,
    maxPayload: 8 * 1024 * 1024,
    followRedirects: false,
  })
  socket.once('close', () => {
    io.destroy()
    if (child.exitCode == null && !child.killed) child.kill()
  })
  return socket
}

// Reduce metadata at ingress. Never retain preview, title, messages, paths,
// error details, token counts, commands, or the server's original objects.
function threadMeta(thread) {
  if (!id(thread?.id)) return null
  const sub = thread.source?.subAgent
  if (sub && !sub.thread_spawn) return null // internal review, compact, etc.
  const parent = id(thread.parentThreadId) || id(sub?.thread_spawn?.parent_thread_id)
  if (sub && !parent) return null
  const cwd = typeof thread.cwd === 'string' ? thread.cwd.replace(/[\\/]+$/, '') : ''
  const role = id(thread.agentRole || sub?.thread_spawn?.agent_role)
  const flags = thread.status?.activeFlags
  const status = thread.status?.type
  const active = status === 'active'
  const approval = active && Array.isArray(flags) && flags.includes('waitingOnApproval')
  const input = active && Array.isArray(flags) && flags.includes('waitingOnUserInput')
  return {
    id: thread.id,
    ...(parent && { parent }),
    ...(role && { role }),
    ...(cwd && { project: cwd.split(/[\\/]/).pop(), projectKey: digest(cwd) }),
    created: millis(thread.createdAt),
    updated: millis(thread.updatedAt),
    active,
    status,
    state:
      status === 'systemError'
        ? 'failed'
        : approval
          ? 'approval'
          : active && !input
            ? 'working'
            : 'unknown',
  }
}

async function latest(rpc, threadId) {
  const { data } = await rpc('thread/turns/list', {
    threadId,
    itemsView: 'notLoaded',
    limit: 1,
    sortDirection: 'desc',
  })
  const turn = data?.[0]
  if (!id(turn?.id)) return null
  return {
    id: turn.id,
    status: turn.status,
    completed: millis(turn.completedAt),
    started: millis(turn.startedAt),
  }
}

async function loadedIds(rpc) {
  const ids = new Set(),
    seen = new Set()
  let cursor
  do {
    const page = await rpc('thread/loaded/list', { limit: 100, cursor })
    if (!Array.isArray(page?.data) || seen.has(page.nextCursor)) throw unavailable()
    for (const value of page.data) if (id(value)) ids.add(value)
    cursor = page.nextCursor
    seen.add(cursor)
    if (seen.size > 100) throw unavailable()
  } while (cursor)
  return ids
}

// A second app-server cannot report another server's runtime state. Some
// clients do share their recorded metadata, which is useful for evidence of
// creation and timestamped endings. They never qualify for runtime steering.
async function recentThreads(rpc, cutoff, projectDir) {
  const records = new Map()
  const target = projectDir && digest(projectDir)
  let cursor
  for (let page = 0; page < 5; page++) {
    const result = await rpc('thread/list', {
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds,
      limit: 100,
      useStateDbOnly: true,
      cursor,
      ...(projectDir && { cwd: projectDir }),
    })
    if (!Array.isArray(result?.data)) break
    for (const raw of result.data) {
      const meta = threadMeta(raw)
      if (
        meta &&
        (!target || meta.projectKey === target) &&
        Math.max(meta.updated, meta.created) >= cutoff
      )
        records.set(meta.id, meta)
    }
    cursor = result.nextCursor
    if (!cursor || millis(result.data.at(-1)?.updatedAt) < cutoff) break
  }
  return records
}

async function readThread(rpc, threadId) {
  const result = await rpc('thread/read', { threadId, includeTurns: false })
  return result?.thread?.id === threadId ? threadMeta(result.thread) : null
}

function identity(meta, parents) {
  let session = meta.id
  const visited = new Set()
  while (parents.get(session)) {
    if (visited.has(session)) return null
    visited.add(session)
    session = parents.get(session)
  }
  const { id, parent, project, projectKey, role } = meta
  return { provider: 'codex', session, id, parent, project, projectKey, role }
}

// Do not flood the daemon if dozens of workers appear simultaneously.
async function inBatches(values, fn) {
  for (let i = 0; i < values.length; i += 4) await Promise.all(values.slice(i, i + 4).map(fn))
}

export class CodexObserver {
  #options
  #connection
  #running = false
  #retry = 1000
  #timer
  #workers = new Map()
  #parents = new Map()
  #lastStatus
  #action = new Set()

  constructor({
    executable = 'codex',
    onEvent = () => {},
    onStatus = () => {},
    projectDir,
    pollMs = 3500,
    connect = openProxy,
  } = {}) {
    this.#options = { executable, onEvent, onStatus, projectDir, pollMs, connect }
  }

  start() {
    if (this.#running) return
    this.#running = true
    this.#status(false, 'Connecting to the existing Codex server…')
    this.#connect()
  }

  stop() {
    this.#running = false
    clearTimeout(this.#timer)
    this.#connection?.close()
    this.#workers.clear()
    this.#parents.clear()
    this.#status(false, 'Codex observer off.')
  }

  #status(connected, message, loaded = 0, recorded = 0) {
    const status = { connected, message, loaded, recorded }
    if (JSON.stringify(status) === this.#lastStatus) return
    this.#lastStatus = JSON.stringify(status)
    this.#options.onStatus(status)
  }

  #lost() {
    if (!this.#running) return
    this.#status(false, 'No connection to the current Codex server. Retrying locally.')
    this.#timer = setTimeout(() => this.#connect(), this.#retry)
    this.#retry = Math.min(30_000, 2 * this.#retry)
  }

  async #connect() {
    if (!this.#running) return
    let socket
    try {
      socket = this.#options.connect(this.#options.executable)
    } catch {
      this.#lost()
      return
    }

    let counter = 0,
      timer,
      polling = false,
      ready = false
    const pending = new Map()
    const close = () => {
      if (this.#connection?.socket !== socket) return
      this.#connection = null
      clearTimeout(timer)
      for (const req of pending.values()) {
        clearTimeout(req.timeout)
        req.reject(unavailable())
      }
      pending.clear()
      socket.terminate()
      for (const worker of this.#workers.values()) this.#disconnect(worker)
      this.#workers.clear()
      this.#parents.clear()
      this.#lost()
    }
    const rpc = (method, params) =>
      new Promise((resolve, reject) => {
        if (this.#connection?.socket !== socket || socket.readyState !== WebSocket.OPEN)
          return reject(unavailable())
        const id = ++counter
        const timeout = setTimeout(close, 8000)
        pending.set(id, { resolve, reject, timeout })
        socket.send(JSON.stringify({ id, method, params }), (err) => {
          if (err) close()
        })
      })
    this.#connection = { socket, close, rpc }
    const poll = async () => {
      if (polling || !ready || this.#connection?.socket !== socket) return
      polling = true
      try {
        await this.#scan(rpc)
        if (this.#connection?.socket !== socket) return
        this.#retry = 1000
        timer = setTimeout(poll, this.#options.pollMs)
      } catch {
        close()
      } finally {
        polling = false
      }
    }
    socket.on('error', close)
    socket.on('close', close)
    socket.on('message', (line) => {
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return
      if (msg.method) {
        // Never answer approval prompts or other server requests. Use only
        // metadata invalidations, then re-read the same authoritative APIs.
        if (
          ready &&
          !polling &&
          msg.id == null &&
          ['thread/started', 'thread/closed', 'thread/status/changed', 'turn/completed'].includes(
            msg.method
          )
        ) {
          clearTimeout(timer)
          timer = setTimeout(poll, 150)
        }
        return
      }
      const req = pending.get(msg.id)
      if (!req) return
      clearTimeout(req.timeout)
      pending.delete(msg.id)
      if (msg.error || msg.result == null) req.reject(unavailable())
      else req.resolve(msg.result)
    })
    try {
      await once(socket, 'open')
      const init = await rpc('initialize', {
        clientInfo: { name: 'agent_hq', title: 'Sweatshop', version: '1.10.0' },
        capabilities: { experimentalApi: true },
      })
      // Restrict the experimental queue contract to the validated server build.
      if (this.#connection?.socket !== socket) return
      this.#connection.canQueue = /\b0\.179\.0\b/.test(init?.userAgent || '')
      socket.send(JSON.stringify({ method: 'initialized' }))
      ready = true
      await poll()
    } catch {
      close()
    }
  }

  #emit(worker, kind, state, at, token = String(at)) {
    const eventId = digest([worker.key, kind, state, token].join('/'))
    const event = sanitizeEvent({ ...worker.identity, state, kind, at, eventId })
    if (event) {
      // A hook can report the same turn. Match on the digest, never a prompt.
      if (worker.turn?.id && (kind === 'TurnStarted' || kind === 'TurnCompleted' || worker.activeId)) {
        event.turnKey = digest(worker.turn.id)
      }
      this.#options.onEvent(event)
    }
    worker.state = state
    worker.reported = Date.now()
  }

  #disconnect(worker) {
    if (worker.loaded && !worker.terminal) {
      worker.loaded = false
      const now = Date.now()
      this.#emit(worker, 'ThreadClosed', 'disconnected', Math.floor(now / 1000) * 1000, String(now))
    }
  }

  // A grandparent may be older than the recent-record window. Resolve only
  // ancestors of visible workers, retaining just their links, never a roster
  // of old sessions. A cycle in malformed metadata is rejected by identity().
  async #resolveParents(rpc, records) {
    const links = new Map([...records.values()].map((meta) => [meta.id, meta.parent]))
    let frontier = [...links.values()]
    for (let depth = 0; depth < 16; depth++) {
      const missing = [...new Set(frontier.filter((value) => value && !links.has(value)))]
      if (!missing.length) break
      await inBatches(missing, async (value) => {
        if (this.#parents.has(value)) links.set(value, this.#parents.get(value))
        else {
          const ancestor = await readThread(rpc, value).catch(() => null)
          if (ancestor) links.set(value, ancestor.parent)
        }
      })
      frontier = missing.map((value) => links.get(value))
    }
    return links
  }

  async #scan(rpc) {
    const now = Date.now()
    const cutoff = now - recentWindow
    const loaded = await loadedIds(rpc)
    const recent = await recentThreads(rpc, cutoff, this.#options.projectDir).catch(() => null)
    const records = recent || new Map()
    await inBatches(
      [...loaded].filter((key) => !records.has(key)),
      async (key) => {
        const meta = await readThread(rpc, key).catch(() => null)
        if (meta && (!this.#options.projectDir || meta.projectKey === digest(this.#options.projectDir)))
          records.set(key, meta)
      }
    )
    const parents = await this.#resolveParents(rpc, records)
    if (this.#connection?.rpc !== rpc) return
    this.#parents = parents
    const next = new Map()
    await inBatches([...records.values()], async (meta) => {
      const who = identity(meta, parents)
      if (!who) return
      const key = 'codex:' + who.session + ':' + who.id
      const previous = this.#workers.get(key)
      const live = loaded.has(meta.id) && meta.status !== 'notLoaded'
      const signature = [meta.updated, live, meta.status, meta.state].join('/')
      const refresh = !previous || previous.signature !== signature || now - previous.checked > 20_000
      const turn = refresh ? await latest(rpc, meta.id).catch(() => null) : previous.turn
      if (this.#connection?.rpc !== rpc) return
      const isTerminal =
        !meta.active &&
        meta.status !== 'systemError' &&
        Boolean(turn?.completed && terminal.has(turn.status)) &&
        (previous?.loaded || turn.completed >= cutoff)
      const start = Math.max(meta.created, turn?.started || 0)
      if (!live && !previous && Math.max(start, turn?.completed || 0) < cutoff) return
      const worker = {
        ...previous,
        key,
        identity: who,
        loaded: live,
        turn,
        signature,
        checked: refresh ? now : previous.checked,
        activeId: live && meta.active && turn?.status === 'inProgress' ? turn.id : null,
        terminal: isTerminal,
      }
      next.set(key, worker)
      this.#workers.set(key, worker)
      const newTurn = turn?.started >= cutoff && previous?.turn?.id !== turn.id
      if (newTurn && (!live || isTerminal || worker.activeId)) {
        this.#emit(worker, 'TurnStarted', 'unknown', turn.started, turn.id)
      } else if (!live && !previous && meta.created >= cutoff) {
        this.#emit(worker, 'ThreadDiscovered', 'unknown', meta.created)
      }
      if (isTerminal) {
        if (previous?.terminal && previous.turn?.id === turn.id) return
        this.#emit(worker, 'TurnCompleted', terminal.get(turn.status), turn.completed, turn.id)
      } else if (
        live &&
        (!previous?.loaded ||
          previous.state !== meta.state ||
          previous.activeId !== worker.activeId ||
          now - previous.reported >= 600_000)
      ) {
        // Active status is fresh evidence even when the store already has the
        // corresponding TurnStarted from before a restart. Match Codex's
        // timestamp precision so a same-second completion still sorts last.
        this.#emit(worker, 'ThreadStatusChanged', meta.state, Math.floor(now / 1000) * 1000, String(now))
      } else if (!live && previous?.loaded) {
        this.#disconnect(previous)
      }
    })
    if (this.#connection?.rpc !== rpc) return
    for (const [key, worker] of this.#workers) if (!next.has(key)) this.#disconnect(worker)
    this.#workers = next
    const count = [...next.values()].filter((w) => w.loaded).length
    const recorded = next.size - count
    const message = count
      ? 'Connected to the existing Codex server.'
      : recorded
        ? 'Recent records only. No loaded Codex workers.'
        : recent
          ? 'Connected. Waiting for Codex activity.'
          : 'Connected. Recent records unavailable.'
    this.#status(true, message, count, recorded)
  }

  capability(key) {
    const worker = this.#workers.get(key)
    const active = !!(this.#connection && worker?.loaded && worker.activeId && !this.#action.has(key))
    return { send: active, interrupt: active }
  }

  canReadUpdates(key) {
    return Boolean(this.#connection && this.#workers.get(key)?.turn?.id)
  }

  revision(key) {
    const turn = this.#workers.get(key)?.turn
    return turn?.id ? digest(turn.id) : null
  }

  // Called only by an open, explicitly opted-in monitor. Never request full
  // transcripts or include model reasoning, user prompts, tool results, plans,
  // hidden or moderated responses in what leaves the adapter.
  async updates(key) {
    if (!this.canReadUpdates(key)) throw unavailable()
    const { rpc } = this.#connection
    const worker = this.#workers.get(key),
      turnId = worker.turn.id
    const reply = await rpc('thread/items/list', {
      threadId: worker.identity.id,
      turnId,
      limit: 24,
      sortDirection: 'desc',
      deferImages: true,
      deferOutput: { commandExecution: true, mcpToolCall: true },
    })
    if (this.#connection?.rpc !== rpc || this.#workers.get(key)?.turn?.id !== turnId) throw changed()
    const result = []
    for (const entry of reply?.data || []) {
      const item = entry?.item
      if (
        entry?.turnId !== turnId ||
        item?.type !== 'agentMessage' ||
        item.phase !== 'commentary' ||
        item.moderation?.moderated ||
        (item.moderation?.display && item.moderation.display.mode !== 'show') ||
        typeof item.text !== 'string'
      )
        continue
      const text = item.text
        .replace(/`{3}[\s\S]*?(?:`{3}|$)/g, '[code omitted]')
        .replace(
          /\b(?:sk-[\w-]+|gh[pousr]_[\w-]+|github_pat_[\w-]+|AIza[\w-]+|AKIA[A-Z0-9]+|Bearer\s+\S+)\b/gi,
          '[redacted]'
        )
        .replace(/(?:password|token|api[_-]?key|secret)\s*[:=]\s*[^\s,]+/gi, '[redacted]')
        .trim()
        .slice(0, 600)
      if (text)
        result.push({ text, at: Number.isSafeInteger(entry.completedAtMs) ? entry.completedAtMs : null })
      if (result.length === 3) break
    }
    return result
  }

  canQueue(key) {
    const worker = this.#workers.get(key)
    return Boolean(
      this.#connection?.canQueue &&
      worker &&
      !worker.activeId &&
      !this.#action.has(key) &&
      worker.turn?.id &&
      worker.identity.projectKey
    )
  }

  // Queue only after an explicit user decision. Re-read identity and turn. Do
  // not resume a thread or retry an ambiguous submission.
  async enqueue(key, text) {
    if (!this.canQueue(key) || typeof text !== 'string' || !text.trim() || text.length > 1800)
      throw changed()
    const { rpc } = this.#connection
    const { identity, turn } = this.#workers.get(key)
    const threadId = identity.id
    this.#action.add(key)
    try {
      const meta = await readThread(rpc, threadId)
      const current = await latest(rpc, threadId)
      if (
        !meta ||
        meta.projectKey !== identity.projectKey ||
        meta.parent !== identity.parent ||
        current?.id !== turn.id ||
        this.#connection?.rpc !== rpc ||
        this.#workers.get(key)?.turn?.id !== turn.id
      )
        throw changed()
      const clientUserMessageId = randomUUID()
      const { queuedSubmission } = await rpc('thread/queue/add', {
        threadId,
        clientUserMessageId,
        input: [{ type: 'text', text }],
      })
      if (!queuedSubmission?.id || queuedSubmission.clientUserMessageId !== clientUserMessageId)
        throw unavailable()
      return { accepted: true }
    } finally {
      this.#action.delete(key)
    }
  }

  async send(key, text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 8000)
      throw new Error('Invalid prompt length.')
    return this.#act(key, text)
  }

  async interrupt(key) {
    return this.#act(key, null)
  }

  async #act(key, text) {
    if (!this.capability(key).send) throw changed()
    const { rpc } = this.#connection
    const {
      activeId,
      identity: { id: threadId },
    } = this.#workers.get(key)
    this.#action.add(key)
    try {
      const ids = await loadedIds(rpc)
      if (!ids.has(threadId)) throw changed()
      const meta = await readThread(rpc, threadId)
      if (!meta?.active) throw changed()
      const turn = await latest(rpc, threadId)
      if (
        turn?.status !== 'inProgress' ||
        turn.id !== activeId ||
        this.#connection?.rpc !== rpc ||
        this.#workers.get(key)?.activeId !== activeId
      )
        throw changed()
      // No resume, no turn/start, and no automatic retry for mutations.
      if (text == null) await rpc('turn/interrupt', { threadId, turnId: activeId })
      else {
        const result = await rpc('turn/steer', {
          threadId,
          expectedTurnId: activeId,
          input: [{ type: 'text', text }],
        })
        if (result.turnId !== activeId) throw unavailable()
      }
      return { accepted: true }
    } finally {
      this.#action.delete(key)
    }
  }
}
