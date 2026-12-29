import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, openSync, closeSync } from 'node:fs'
import { dirname } from 'node:path'
import { sanitizeEvent } from './events.mjs'

const providers = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini' }
const palette = ['#6e86ed', '#ef885c', '#36b596', '#b174d7', '#e3ab45', '#448aca', '#e56b91']
const finished = new Set(['completed', 'stopped', 'failed'])
const starts = new Set(['UserPromptSubmit', 'BeforeAgent', 'SubagentStart', 'AgentStart', 'TurnStarted'])
const specific = new Set(['editing', 'running', 'testing', 'waiting'])
const schema = `
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, session TEXT NOT NULL,
    project TEXT, projectKey TEXT, projectAt INTEGER, lastAt INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agents (
    key TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), id TEXT NOT NULL,
    parent TEXT, role TEXT, ordinal INTEGER NOT NULL, seat INTEGER NOT NULL,
    name TEXT, department TEXT NOT NULL DEFAULT '', color TEXT NOT NULL, look INTEGER NOT NULL,
    state TEXT, kind TEXT, tool TEXT, startedAt INTEGER, observedStart INTEGER,
    lastAt INTEGER, completed INTEGER NOT NULL DEFAULT 0, expired INTEGER NOT NULL DEFAULT 0,
    UNIQUE(room, seat)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY, employee TEXT NOT NULL REFERENCES agents(key) ON DELETE CASCADE,
    eventId TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
    tool TEXT, outcome TEXT, taskStart INTEGER, turnKey TEXT, UNIQUE(employee, eventId)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS history ON events(employee, at DESC, seq DESC);
  CREATE INDEX IF NOT EXISTS timeline ON events(at);
  CREATE INDEX IF NOT EXISTS outcomes ON events(at DESC) WHERE outcome IS NOT NULL;
  CREATE TABLE IF NOT EXISTS local_events (
    seq INTEGER PRIMARY KEY REFERENCES events(seq) ON DELETE CASCADE,
    alsoReported INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  PRAGMA user_version=2;
`

const selectAgent = `
  SELECT a.key, a.room, a.id, a.parent, a.role, a.ordinal, a.seat,
         a.name, a.department, a.color, a.look, a.startedAt, a.lastAt, a.lastAt AS at,
         CASE WHEN a.expired THEN 'disconnected' ELSE a.state END AS state,
         a.kind, a.tool, a.completed, r.provider, r.session, r.project, r.projectKey
  FROM agents a JOIN rooms r ON a.room=r.id`

// A generic server observation must not replace a more precise hook report.
function redundant(previous, event) {
  if (!previous) return false
  if (event.kind === 'ThreadDiscovered') return true
  if (event.kind === 'ThreadClosed') return finished.has(previous.state)
  if (event.kind !== 'ThreadStatusChanged') return false
  if (event.state === 'unknown') return true
  // The App Server refreshes active workers at least every ten minutes.
  // A current heartbeat is better evidence than a stale tool start.
  return (
    event.state === 'working' &&
    specific.has(previous.state) &&
    !previous.expired &&
    event.at - previous.lastAt < 600_000
  )
}

// A provider hook and the server can report one task ending twice. Require new
// activity between outcomes. A session closing alone is not a task outcome.
function advance(previous, event) {
  const closed = finished.has(previous?.state)
  const outcome =
    !closed && finished.has(event.state) && event.kind !== 'SessionEnd' ? event.state : null
  const observed = starts.has(event.kind)
  const reset = !previous || observed || (closed && !finished.has(event.state))
  return {
    kind: event.kind,
    state: event.state,
    tool: event.tool ?? null,
    lastAt: event.at,
    startedAt: reset ? event.at : previous.startedAt,
    observedStart: observed ? event.at : reset ? null : previous.observedStart,
    completed: (previous?.completed ?? 0) + Number(outcome === 'completed'),
    outcome,
  }
}

function validPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length)
    return false
  return Object.entries(patch).every(([field, value]) => {
    switch (field) {
      case 'name':
      case 'department':
        return (
          typeof value === 'string' &&
          value.length <= 40 &&
          (field === 'department' || value.trim().length > 0) &&
          !/[\p{Cc}\p{Cf}<>/\\]/u.test(value)
        )
      case 'color':
        return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)
      case 'look':
        return Number.isInteger(value) && value >= 0 && value <= 7
      case 'seat':
        return Number.isSafeInteger(value) && value >= 0
      default:
        return false
    }
  })
}

export class Store {
  #db
  #queries = new Map()
  #analytics

  constructor(file = ':memory:') {
    if (file !== ':memory:') {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      closeSync(openSync(file, 'a', 0o600))
    }
    this.#db = new DatabaseSync(file)
    this.#db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;'
    )
    const version = this.#db.prepare('PRAGMA user_version').get().user_version
    if (version > 2) {
      this.close()
      throw new Error('The office database requires a newer version of Sweatshop.')
    }
    this.#write(() => {
      if (version === 1) this.#db.exec('ALTER TABLE events ADD COLUMN turnKey TEXT')
      this.#db.exec(schema)
      this.#db.exec('CREATE INDEX IF NOT EXISTS turnOutcomes ON events(employee,turnKey,kind)')
    })
  }

  #sql(query) {
    if (!this.#queries.has(query)) this.#queries.set(query, this.#db.prepare(query))
    return this.#queries.get(query)
  }

  #write(fn) {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.#db.exec('COMMIT')
      this.#analytics = undefined
      return result
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }

  #seat(key, room, e) {
    const taken = this.#sql('SELECT seat, ordinal FROM agents WHERE room=? ORDER BY seat').all(room)
    let seat = 0
    let ordinal = 1
    for (const row of taken) {
      if (row.seat === seat) seat++
      ordinal = Math.max(ordinal, row.ordinal + 1)
    }
    this.#sql(
      `INSERT INTO agents(key,room,id,parent,role,ordinal,seat,color,look)
      VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(
      key,
      room,
      e.id,
      e.parent ?? null,
      e.role ?? null,
      ordinal,
      seat,
      palette[(ordinal - 1) % palette.length],
      (ordinal - 1) % 8
    )
  }

  // Only late evidence needs a replay. Rebuild this employee's retained outcomes
  // in timestamp order, including durations when a previously missing start arrives.
  #replay(key) {
    const rows = this.#sql('SELECT * FROM events WHERE employee=? ORDER BY at,seq').all(key)
    // Prefer the higher-precision hook time when Codex reports the same task
    // ending through the whole-second App Server clock and the hook relay.
    const hookEnds = new Set(
      rows
        .filter((r) => r.turnKey && ['Stop', 'SubagentStop', 'Interrupt'].includes(r.kind))
        .map((r) => r.turnKey + r.state)
    )
    let current
    for (const row of rows) {
      const ignored =
        redundant(current, row) ||
        (row.kind === 'TurnCompleted' && hookEnds.has(row.turnKey + row.state))
      if (!ignored) current = advance(current, row)
      const outcome = ignored ? null : current.outcome
      const start = outcome ? current.observedStart : null
      if (outcome !== row.outcome || start !== row.taskStart) {
        this.#sql('UPDATE events SET outcome=?,taskStart=? WHERE seq=?').run(outcome, start, row.seq)
      }
    }
    return current
  }

  ingest(raw, local = false) {
    const e = sanitizeEvent(raw)
    if (!e) return false
    const room = e.provider + ':' + e.session
    const key = room + ':' + e.id
    return this.#write(() => {
      const duplicate = this.#sql('SELECT seq FROM events WHERE employee=? AND eventId=?').get(
        key,
        e.eventId
      )
      if (duplicate) {
        // Discovery must never consume the first real hook, which can carry
        // a pending user message. Record overlap without adding a second call.
        const result = local
          ? this.#sql('INSERT OR IGNORE INTO local_events(seq,alsoReported) VALUES (?,1)').run(
              duplicate.seq
            )
          : this.#sql('UPDATE local_events SET alsoReported=1 WHERE seq=? AND alsoReported=0').run(
              duplicate.seq
            )
        return result.changes > 0
      }
      const previous = this.#sql('SELECT * FROM agents WHERE key=?').get(key)
      const late = previous && e.at < previous.lastAt
      if (!late && redundant(previous, e)) return false

      this.#sql(
        `INSERT INTO rooms(id,provider,session,lastAt) VALUES (?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET lastAt=max(lastAt,excluded.lastAt)`
      ).run(room, e.provider, e.session, e.at)
      // A child can arrive first. Prefer the root folder over a child worktree.
      if (e.project || e.projectKey) {
        this.#sql(
          `UPDATE rooms SET project=?,projectKey=?,projectAt=?
          WHERE id=? AND (projectAt IS NULL OR (? AND projectAt<=?))`
        ).run(
          e.project ?? null,
          e.projectKey ?? null,
          e.id === e.session ? e.at : -1,
          room,
          Number(e.id === e.session),
          e.at
        )
      }
      if (!previous) this.#seat(key, room, e)
      const matched =
        e.turnKey &&
        finished.has(e.state) &&
        this.#sql(
          "SELECT 1 FROM events WHERE employee=? AND turnKey=? AND kind IN ('TurnCompleted','Stop','SubagentStop','Interrupt') LIMIT 1"
        ).get(key, e.turnKey)
      const next = late || matched ? null : advance(previous, e)
      const inserted = this.#sql(
        `INSERT INTO events(employee,eventId,at,kind,state,tool,outcome,taskStart,turnKey)
        VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(
        key,
        e.eventId,
        e.at,
        e.kind,
        e.state,
        e.tool ?? null,
        next?.outcome ?? null,
        next?.outcome ? next.observedStart : null,
        e.turnKey ?? null
      )
      if (local) this.#sql('INSERT INTO local_events(seq) VALUES (?)').run(inserted.lastInsertRowid)
      const current = next ?? this.#replay(key)
      // Hooks may only identify the root. Preserve the direct parent established
      // by the server even when a later hook falls back to the root session.
      const parent =
        previous?.parent && previous.parent !== e.session ? previous.parent : (e.parent ?? null)
      this.#sql(
        `UPDATE agents SET role=?,parent=?,state=?,kind=?,tool=?,startedAt=?,
        observedStart=?,lastAt=?,completed=?,expired=? WHERE key=?`
      ).run(
        (late && previous.role) || e.role || previous?.role || null,
        parent,
        current.state,
        current.kind,
        current.tool,
        current.startedAt,
        current.observedStart,
        current.lastAt,
        current.completed,
        late ? previous.expired : 0,
        key
      )
      return true
    })
  }

  #employee({ ordinal, ...agent }) {
    const lead = agent.id === agent.session
    agent.role ??= lead ? 'Lead' : 'Agent'
    agent.name ??= lead
      ? providers[agent.provider] + ' Lead'
      : agent.role.slice(0, 1).toUpperCase() +
        agent.role.slice(1, 36) +
        ' ' +
        String(ordinal).padStart(2, '0')
    agent.project ??= 'Unknown'
    agent.history = this.#sql(
      `SELECT kind,state,tool,at FROM events
      WHERE employee=? ORDER BY at DESC,seq DESC LIMIT 24`
    )
      .all(agent.key)
      .map((row) => ({ ...row }))
    return agent
  }

  // On restart, consume a recent terminal report for a worker that was
  // active at shutdown without importing unrelated completed sessions.
  hasRecentActivity(key) {
    return !!this.#sql(
      `SELECT 1 FROM agents WHERE key=? AND lastAt>=?
      AND state NOT IN ('completed','failed','stopped','disconnected')`
    ).get(key, Date.now() - 600_000)
  }

  get(key) {
    if (typeof key !== 'string') return
    const row = this.#sql(selectAgent + ' WHERE a.key=?').get(key)
    return row && this.#employee(row)
  }

  // Providers do not always expose the same call ID through both channels.
  // Take the larger independent count, never the sum. Both use unique event
  // IDs and the entire window, independent of the 24 entries in the monitor.
  toolCounts(from, to) {
    const rows = this.#sql(
      `
      SELECT employee, max(count(l.seq), sum(l.seq IS NULL OR l.alsoReported=1)) AS calls
      FROM events e LEFT JOIN local_events l ON e.seq=l.seq
      WHERE e.at>? AND e.at<=? AND e.kind IN ('PreToolUse','BeforeTool') AND e.tool IS NOT NULL
      GROUP BY employee
    `
    ).all(from, to)
    return new Map(rows.map((row) => [row.employee, row.calls]))
  }

  snapshot() {
    const rooms = this.#sql(
      `SELECT id,provider,session,coalesce(project,'Unknown') AS project,
      projectKey,lastAt FROM rooms ORDER BY rowid`
    )
      .all()
      .map((row) => ({ ...row }))
    const agents = this.#sql(selectAgent + ' ORDER BY r.rowid,a.seat')
      .all()
      .map((row) => this.#employee(row))
    return { rooms, agents }
  }

  customize(key, patch) {
    if (typeof key !== 'string' || !validPatch(patch)) return false
    return this.#write(() => {
      const a = this.#sql('SELECT * FROM agents WHERE key=?').get(key)
      if (!a) return false
      const seat = patch.seat ?? a.seat
      if (seat !== a.seat) {
        const { last } = this.#sql('SELECT max(seat) AS last FROM agents WHERE room=?').get(a.room)
        if (Math.floor(seat / 20) > Math.floor(last / 20)) return false
        // Reserve an internal slot for this transaction so an occupied swap never
        // violates UNIQUE(room,seat) or momentarily exposes duplicate desks.
        this.#sql('UPDATE agents SET seat=-1 WHERE key=?').run(key)
        this.#sql('UPDATE agents SET seat=? WHERE room=? AND seat=?').run(a.seat, a.room, seat)
      }
      this.#sql('UPDATE agents SET name=?,department=?,color=?,look=?,seat=? WHERE key=?').run(
        patch.name?.trim() ?? a.name,
        patch.department?.trim() ?? a.department,
        patch.color ?? a.color,
        patch.look ?? a.look,
        seat,
        key
      )
      return true
    })
  }

  expire(beforeMs) {
    if (!Number.isSafeInteger(beforeMs)) return 0
    // No synthetic event and no change to the provider's last report time.
    return this.#sql(
      `UPDATE agents SET expired=1 WHERE expired=0 AND lastAt<?
      AND state NOT IN ('stopped','failed','completed','disconnected')`
    ).run(beforeMs).changes
  }

  retention(days, now = Date.now()) {
    if (!Number.isSafeInteger(days) || days < 1 || !Number.isSafeInteger(now)) {
      throw new RangeError('Retention requires a positive number of whole days.')
    }
    const cutoff = now - days * 86_400_000
    return this.#write(() => {
      const events = this.#sql('DELETE FROM events WHERE at<?').run(cutoff).changes
      const agents = this.#sql(
        `DELETE FROM agents WHERE lastAt<? AND
        (expired=1 OR state IN ('stopped','completed','failed','disconnected'))`
      ).run(cutoff).changes
      const rooms = this.#sql(
        `DELETE FROM rooms WHERE NOT EXISTS
        (SELECT 1 FROM agents WHERE room=rooms.id)`
      ).run().changes
      if (events) {
        this.#sql(
          `UPDATE agents SET completed=(SELECT count(*) FROM events
          WHERE employee=agents.key AND outcome='completed')`
        ).run()
      }
      return { events, agents, rooms }
    })
  }

  analytics() {
    if (this.#analytics) return structuredClone(this.#analytics)
    const totals = this.#sql(
      `SELECT (SELECT count(*) FROM rooms) AS rooms,
      (SELECT count(*) FROM agents) AS agents, count(*) AS events,
      count(*) FILTER (WHERE outcome='completed') AS completed,
      count(*) FILTER (WHERE outcome='failed') AS failed,
      count(*) FILTER (WHERE outcome='stopped') AS stopped,
      count(taskStart) AS timedTasks, coalesce(sum(at-taskStart),0) AS durationMs,
      round(avg(at-taskStart)) AS averageDurationMs FROM events`
    ).get()
    const tools = this.#sql(
      `SELECT tool,count(*) AS count FROM events WHERE tool IS NOT NULL
      AND kind IN ('PreToolUse','BeforeTool') GROUP BY tool ORDER BY count DESC,tool`
    ).all()
    const daily = this.#sql(
      `SELECT date(at/1000,'unixepoch') AS day,count(*) AS events,
      count(*) FILTER (WHERE outcome='completed') AS completed,
      count(*) FILTER (WHERE outcome='failed') AS failed FROM events
      GROUP BY day ORDER BY day DESC LIMIT 30`
    ).all()
    const recent = this.#sql(
      `SELECT a.key,a.room,e.outcome AS state,e.taskStart AS startedAt,
      e.at AS endedAt,e.at-e.taskStart AS durationMs FROM events e JOIN agents a ON a.key=e.employee
      WHERE e.outcome IS NOT NULL ORDER BY e.at DESC,e.seq DESC LIMIT 20`
    ).all()
    this.#analytics = { ...totals, tools, daily, recent }
    return structuredClone(this.#analytics)
  }

  close() {
    if (this.#db.isOpen) this.#db.close()
  }
}
