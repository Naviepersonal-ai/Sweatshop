import { createHash } from 'node:crypto'
import { createClaudeScanner } from './live-claude.mjs'
import { createCodexScanner } from './live-codex.mjs'
import { createGeminiScanner } from './live-gemini.mjs'
import { sanitizeEvent } from './events.mjs'
import { annotation } from './monitor.mjs'

const factories = { claude: createClaudeScanner, codex: createCodexScanner, gemini: createGeminiScanner }
const working = new Set(['starting', 'editing', 'running', 'working', 'testing'])
const freshMs = 120_000
const windowMs = 600_000

export function rankActivity(store, agents, now = Date.now()) {
  const counts = store.toolCounts(now - windowMs, now)
  const competing = []
  for (const a of agents) {
    const age = now - a.lastAt
    const busy = working.has(a.state)
    const recent = age >= 0 && age < freshMs
    a.live = recent && (busy || a.state === 'approval' || a.state === 'waiting')
    a.calls = counts.get(a.key) ?? 0
    a.rank = null
    a.crowned = false
    if (busy && !recent) a.state = 'unknown'
    if (recent && busy && a.calls > 0) competing.push(a)
  }
  competing.sort((a, b) => b.calls - a.calls)
  for (const [i, a] of competing.entries()) {
    a.rank = i && a.calls === competing[i - 1].calls ? competing[i - 1].rank : i + 1
    a.crowned = a.rank === 1
  }
}

// A scan runs only on a Live client request. No process launch, settings
// writes or message delivery is possible through this read-only route.
export function discovery({ home, env, hub, projectDir, known, monitor, speech, sources = factories }) {
  const scope = projectDir && createHash('sha256').update(projectDir).digest('hex')
  const scanners = Object.entries(sources).map(([provider, make]) => [
    provider,
    make({ home, env, known, speech }),
  ])
  let inFlight,
    stopped = false
  const state = { at: 0, errors: [] }

  async function perform(now) {
    const errors = []
    let changed = false
    await Promise.all(
      scanners.map(async ([provider, scan]) => {
        try {
          const results = await scan(now)
          if (stopped) return
          // Imported history is replayed in provider order. This prevents a
          // start from overwriting a more recent finish or a newer relay event.
          for (const raw of results.slice().sort((a, b) => a?.at - b?.at)) {
            const e = sanitizeEvent(raw)
            if (!e || e.provider !== provider || (scope && e.projectKey !== scope) || e.at > Date.now())
              continue
            if (hub.ingest(e, true, true)) changed = true
            // A restart can rebuild the monitor from a known event even when
            // SQLite correctly declines a duplicate write.
            monitor?.record(e, annotation(raw))
            speech?.publish(raw, e)
          }
        } catch {
          errors.push(provider)
        }
      })
    )
    if (!stopped) {
      state.at = Date.now()
      state.errors = errors.sort()
      if (changed) hub.notify()
    }
    return state
  }

  return {
    state,
    scan() {
      if (stopped) return state
      if (inFlight) return inFlight
      inFlight = perform(Date.now()).finally(() => {
        speech?.endScan()
        inFlight = null
      })
      return inFlight
    },
    stop() {
      stopped = true
    },
  }
}
