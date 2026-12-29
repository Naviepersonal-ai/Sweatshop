import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Controls } from '../server/control.mjs'

const agent = {
  key: 'codex:root:worker',
  provider: 'codex',
  session: 'root',
  id: 'worker',
  state: 'working',
}
const message = { text: 'good job', via: 'direct', action: 'send', confirmed: true, revision: '1' }
function fixture(t) {
  const sent = []
  const observer = {
    turn: '1',
    live: true,
    queue: false,
    capability() {
      return { send: this.live, interrupt: this.live }
    },
    canQueue() {
      return this.queue
    },
    revision() {
      return this.turn
    },
    send(key, text) {
      sent.push(['send', key, text])
    },
    interrupt(key) {
      sent.push(['interrupt', key])
    },
    enqueue(key, text) {
      sent.push(['queue', key, text])
    },
  }
  const controls = new Controls(observer, () => {})
  t.after(() => controls.close())
  return { observer, sent, controls }
}
test('a confirmation cannot be applied to another Codex turn', async (t) => {
  const { observer, sent, controls } = fixture(t)
  assert.equal(controls.capability(agent).revision, '1')
  observer.turn = '2'
  await assert.rejects(controls.act(agent, message), /turn changed/)
  await assert.rejects(controls.act(agent, { ...message, action: 'interrupt' }), /turn changed/)
  assert.deepEqual(sent, [])
  await controls.act(agent, { ...message, revision: '2' })
  assert.deepEqual(sent, [['send', agent.key, 'good job']])
})
test('the Codex queue needs its own confirmation and receipt, never fallback from steer', async (t) => {
  const { observer, sent, controls } = fixture(t)
  observer.live = false
  observer.queue = true
  await assert.rejects(controls.act(agent, message))
  await assert.rejects(controls.act(agent, { ...message, via: 'codexQueue', confirmed: false }))
  assert.equal((await controls.act(agent, { ...message, via: 'codexQueue' })).state, 'enqueued')
  assert.deepEqual(sent, [['queue', agent.key, 'good job']])
  assert.equal(controls.capability(agent).pending, null)
})
test('only an eligible hook for the exact provider and worker may consume the message', async (t) => {
  const { observer, controls } = fixture(t)
  observer.live = false
  controls.received({ ...agent, kind: 'SubagentStart' })
  await controls.act(agent, { ...message, via: 'hook' })
  const next = { ...agent, kind: 'PreToolUse' }
  assert.deepEqual(controls.received({ ...next, provider: 'claude' }), {})
  assert.deepEqual(controls.received({ ...next, session: 'other' }), {})
  assert.deepEqual(controls.received({ ...next, id: 'other' }), {})
  assert.deepEqual(controls.received({ ...next, kind: 'PermissionRequest' }), {})
  assert.ok(controls.received(next).context.includes('good job'))
  assert.deepEqual(controls.received(next), {})
})
test('expiry, cancellation and removal prevent late delivery', async (t) => {
  const { observer, controls } = fixture(t)
  observer.live = false
  const next = { ...agent, kind: 'PostToolUse' }
  for (const action of ['expire', 'cancel', 'remove', 'stopped']) {
    controls.received(next)
    await controls.act(agent, { ...message, via: 'hook' })
    if (action === 'expire') controls.expire(Date.now() + 181000)
    if (action === 'cancel') controls.cancel(agent.key)
    if (action === 'remove') controls.forget(agent.provider)
    if (action === 'stopped') controls.received({ ...agent, kind: 'SubagentStop', state: 'completed' })
    assert.deepEqual(controls.received(next), {})
    assert.equal(controls.capability(agent).pending, null)
  }
})
