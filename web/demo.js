import { brand } from './format.js'
const roles = [
  'Lead',
  'Frontend',
  'Research',
  'Reviewer',
  'Design',
  'Tests',
  'Backend',
  'Builder',
  'Database',
  'Debugger',
  'Writer',
  'Graphics',
  'QA',
  'Build',
  'Audio',
  'Backend',
  'Gameplay',
  'Planning',
  'Graphics',
  'Editor',
]
const names = [
  'Atlas',
  'Luna',
  'Felix',
  'Rae',
  'Sage',
  'Nova',
  'Hugo',
  'Juno',
  'Finn',
  'Mika',
  'Kai',
  'Tara',
  'Zoe',
  'Milo',
  'Ella',
  'Theo',
  'Theo B',
  'Cleo',
  'Ada',
  'Rin',
]
const tshirts = ['#ed9260', '#5697c8', '#b497e8', '#e7ae47', '#37af92', '#df7f96', '#758ff2', '#be8154']
const situations = [
  ['working', 'UserPromptSubmit'],
  ['editing', 'PreToolUse', 'Edit'],
  ['running', 'PreToolUse', 'Bash'],
  ['testing', 'PreToolUse', 'Bash'],
  ['working', 'PostToolUse', 'Read'],
  ['approval', 'PermissionRequest', 'Write'],
  ['completed', 'SubagentStop'],
  ['working', 'PostToolUse', 'Grep'],
  ['waiting', 'PreToolUse', 'wait_agent'],
  ['failed', 'StopFailure'],
]
export function demoOffice(count = 16) {
  const rooms = [],
    agents = []
  const now = Date.now()
  for (const [p, session, project, n] of [
    ['codex', 'c1', 'Orbital', count],
    ['claude', 'a1', 'Orbital', 8],
    ['gemini', 'g1', 'Kite', 5],
    ['codex', 'c2', 'Kite', 6],
    ['claude', 'a2', 'Relay', 3],
  ]) {
    const room = p + ':' + session
    rooms.push({ id: room, provider: p, project, projectKey: project, session, lastAt: now })
    for (let i = 0; i < n; i++) {
      const id = i ? 'demo-' + i : session
      const [state, kind, tool] = situations[i % 10]
      const startedAt = now - (i + 1) * 34000,
        lastAt = now - 2200 * i
      agents.push({
        key: room + ':' + id,
        room,
        id,
        session,
        provider: p,
        project,
        projectKey: project,
        name: names[i % 20] + (i >= 20 ? ' ' + (1 + Math.floor(i / 20)) : ''),
        look: (i + rooms.length) % 8,
        color: tshirts[i % 8],
        state,
        kind,
        tool,
        role: roles[i % 20],
        seat: i,
        department: i ? 'Engineering' : 'Studio',
        startedAt,
        lastAt,
        parent: i ? session : null,
        completed: state === 'completed' ? 1 : 0,
        history: [
          { state, kind, tool, at: lastAt },
          { state: 'starting', kind: i ? 'SubagentStart' : 'SessionStart', at: startedAt },
        ],
        cap: { send: 'demo', interrupt: true },
      })
    }
  }
  return { rooms, agents, health: { days: 30, lastSeen: {}, observer: { message: 'Demo' } } }
}
export function tickDemo(demo, step) {
  const agent = demo.agents[step % demo.agents.length]
  if (!agent || ['stopped', 'failed', 'completed', 'approval', 'waiting'].includes(agent.state)) return
  const [state, kind, tool] = situations[(step + Math.floor(step / demo.agents.length) + 1) % 5]
  Object.assign(agent, { state, kind, tool, lastAt: Date.now() })
  agent.history.unshift({ kind, state, tool, at: agent.lastAt })
  agent.history.length = Math.min(agent.history.length, 16)
}
export function demoPatch(demo, a, patch) {
  const b = demo.agents.find((other) => other.room === a.room && other.seat === patch.seat)
  if (b) b.seat = a.seat
  Object.assign(a, patch)
}
export function demoAnalytics({ agents, rooms }) {
  const events = agents.flatMap((a) => a.history)
  const tools = [...new Set(events.map((e) => e.tool).filter(Boolean))].map((tool) => ({
    tool,
    count: events.filter((e) => e.tool === tool).length,
  }))
  return {
    rooms: rooms.length,
    agents: agents.length,
    events: events.length,
    completed: agents.filter((a) => a.state === 'completed').length,
    failed: agents.filter((a) => a.state === 'failed').length,
    stopped: agents.filter((a) => a.state === 'stopped').length,
    timedTasks: 0,
    durationMs: 0,
    averageDurationMs: null,
    tools,
    daily: [],
    recent: [],
  }
}
