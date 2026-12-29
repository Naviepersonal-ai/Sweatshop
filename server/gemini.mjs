// Gemini CLI 0.74's OTLP HTTP exporter uses the JSON wire format.
// See https://geminicli.com/docs/cli/telemetry/#agent-runs
import { sanitizeEvent } from './events.mjs'

const accepted = new Set([
  'service.name',
  'session.id',
  'event.name',
  'event.timestamp',
  'agent_id',
  'agent_name',
  'terminate_reason',
])
const failures = new Set(['ERROR', 'ERROR_NO_COMPLETE_TASK_CALL', 'TIMEOUT', 'MAX_TURNS'])
const list = (value) => (Array.isArray(value) ? value : [])

function metadata(attributes) {
  const values = Object.create(null)
  for (const entry of list(attributes)) {
    const value = entry?.value?.stringValue
    if (accepted.has(entry?.key) && typeof value === 'string' && value.length <= 160) {
      values[entry.key] = value
    }
  }
  return values
}

function eventTime(timestamp, nanos) {
  // Use the CLI's original event clock. Logs can arrive several seconds late in a batch.
  if (timestamp && /^\d{4}-\d{2}-\d{2}T/.test(timestamp)) {
    const ms = Date.parse(timestamp)
    if (Number.isFinite(ms)) return ms
  }
  if (typeof nanos === 'string' && /^\d{7,20}$/.test(nanos)) {
    return Number(nanos.slice(0, -6))
  }
}

function agentEvent(resource, log) {
  const fields = metadata(log?.attributes)
  const name = fields['event.name'] ?? log?.eventName
  if (name !== 'gemini_cli.agent.start' && name !== 'gemini_cli.agent.finish') return null
  const session = fields['session.id'] ?? resource['session.id']
  const start = name === 'gemini_cli.agent.start'
  const reason = fields.terminate_reason
  let state = 'stopped'
  if (start) state = 'working'
  else if (reason === 'GOAL') state = 'completed'
  else if (failures.has(reason)) state = 'failed'
  return sanitizeEvent({
    provider: 'gemini',
    session,
    id: fields.agent_id,
    parent: session,
    role: fields.agent_name,
    kind: start ? 'AgentStart' : 'AgentFinish',
    state,
    at: eventTime(fields['event.timestamp'], log.timeUnixNano),
  })
}

/** Parse only Gemini agent lifecycle metadata, never log bodies, metrics, or traces.
 * The caller authenticates a dedicated loopback endpoint and limits bytes during reads.
 */
export function parseLogs(buffer, contentType) {
  if (
    typeof contentType !== 'string' ||
    contentType.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
    !Buffer.isBuffer(buffer) ||
    buffer.length > 2 * 1024 * 1024
  )
    return []
  let request
  try {
    request = JSON.parse(buffer.toString('utf8'))
  } catch {
    return []
  }
  const result = []
  for (const group of list(request?.resourceLogs)) {
    const resource = metadata(group?.resource?.attributes)
    if (resource['service.name'] && resource['service.name'] !== 'gemini-cli') continue
    for (const batch of list(group?.scopeLogs)) {
      if (batch?.scope?.name && batch.scope.name !== 'gemini-cli') continue
      for (const log of list(batch?.logRecords)) {
        const event = agentEvent(resource, log)
        if (event) result.push(event)
      }
    }
  }
  return result.sort((a, b) => a.at - b.at)
}
