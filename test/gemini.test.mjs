import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLogs } from '../server/gemini.mjs'

const now = 1_700_000_000_000
const json = 'application/json; charset=utf-8'
const attributes = (fields) =>
  Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }))
const batch = (logRecords, resource = {}, name = 'gemini-cli') => ({
  resource: { attributes: attributes({ 'service.name': name, 'session.id': 's1', ...resource }) },
  scopeLogs: [{ scope: { name }, logRecords }],
})
const request = (...resourceLogs) => Buffer.from(JSON.stringify({ resourceLogs }))
function agent(kind, extra = {}, at = now) {
  return {
    body: { stringValue: 'private-response' },
    timeUnixNano: String(at) + '000000',
    attributes: attributes({
      'event.name': 'gemini_cli.agent.' + kind,
      'event.timestamp': new Date(at).toISOString(),
      'installation.id': 'local-private',
      'user.email': 'private@example.invalid',
      agent_name: 'codebase_investigator',
      agent_id: 'agent-01',
      ...extra,
    }),
  }
}

test('OTLP batches retain only real Gemini agent starts and finishes in event time order', () => {
  const data = request(
    batch([
      agent('finish', { terminate_reason: 'GOAL', duration_ms: 500, turn_count: 9 }, now + 500),
      agent('start'),
      agent('recovery_attempt'),
      agent('start', { 'event.name': 'gemini_cli.user_prompt' }),
    ])
  )
  const events = parseLogs(data, json)
  assert.equal(events.length, 2)
  assert.deepEqual(
    events.map((e) => [e.kind, e.state, e.at]),
    [
      ['AgentStart', 'working', now],
      ['AgentFinish', 'completed', now + 500],
    ]
  )
  assert.deepEqual(events[0], {
    session: 's1',
    id: 'agent-01',
    role: 'codebase_investigator',
    parent: 's1',
    provider: 'gemini',
    state: 'working',
    kind: 'AgentStart',
    at: now,
    eventId: events[0].eventId,
  })
  assert.match(events[0].eventId, /^[0-9a-f]{64}$/)
  assert.deepEqual(parseLogs(data, json), events)
  assert.doesNotMatch(
    JSON.stringify(events),
    /private|email|installation|agent_name|duration|turn_count|body|prompt/
  )
})

test('OTLP agent runs distinguish completion, cancellation, limits, and failure', () => {
  for (const [reason, expected] of [
    ['GOAL', 'completed'],
    ['ABORTED', 'stopped'],
    ['ERROR', 'failed'],
    ['MAX_TURNS', 'failed'],
    ['ERROR_NO_COMPLETE_TASK_CALL', 'failed'],
    ['TIMEOUT', 'failed'],
    ['future-reason', 'stopped'],
  ]) {
    const events = parseLogs(request(batch([agent('finish', { terminate_reason: reason })])), json)
    assert.equal(events[0]?.state, expected, reason)
  }
})

test('record-specific session IDs and OTLP nanosecond timestamps preserve concurrent sessions', () => {
  const first = agent('start', { 'session.id': 'session-x', 'event.timestamp': undefined })
  const second = agent('start', { agent_id: 'agent-02' }, now + 1)
  const events = parseLogs(request(batch([first]), batch([second], { 'session.id': 'session-y' })), json)
  assert.deepEqual(
    events.map(({ session, id, at }) => [session, id, at]),
    [
      ['session-x', 'agent-01', now],
      ['session-y', 'agent-02', now + 1],
    ]
  )
})

test('reject unrelated apps, non-Gemini scopes, missing identity, untrusted labels and invalid time', () => {
  const malformed = agent('start', { 'event.timestamp': 'nope' })
  malformed.timeUnixNano = 'bad'
  const foreignScope = batch([agent('start')])
  foreignScope.scopeLogs[0].scope.name = 'not-gemini'
  const data = request(
    batch([agent('start')], {}, 'wrong-service'),
    foreignScope,
    batch([
      agent('start', { agent_id: 's1' }),
      agent('start', { agent_id: 'invalid:identity' }),
      agent('start', { agent_id: undefined }),
      malformed,
      null,
      {},
      agent('start', { agent_name: '/secret/data' }),
    ]),
    null,
    {}
  )
  const events = parseLogs(data, json)
  assert.equal(events.length, 1)
  assert.equal(events[0].role, undefined)
})

test('invalid OTLP envelopes, unsupported media and oversized bodies yield no events', () => {
  const data = request(batch([agent('start')]))
  for (const invalid of [
    null,
    undefined,
    Buffer.from('not json'),
    Buffer.from('null'),
    Buffer.from('[]'),
    Buffer.from('{"resourceLogs":false}'),
    Buffer.alloc(2 * 1024 * 1024 + 1),
  ]) {
    assert.deepEqual(parseLogs(invalid, json), [])
  }
  for (const contentType of ['text/plain', 'application/x-protobuf', 'text/json', null]) {
    assert.deepEqual(parseLogs(data, contentType), [])
  }
})
