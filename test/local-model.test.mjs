import test from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import { createLocalModel } from '../desktop/local-model.cjs'

const desk = {
  name: 'Otter',
  role: 'Tester',
  style: 'concise',
  activity: 'Reading a file',
  message: 'Is lunch ready?',
  key: 'private-session',
  toolInput: 'private-command',
  history: [
    { from: 'worker', text: 'Just a moment.', meta: 'private-metadata' },
    { from: 'you', text: 'Remember the soup.' },
    { from: 'unknown', text: 'private-unknown' },
  ],
}

function harness({
  reason = 'ready',
  response = '{"text":"Almost!\\nThe soup is hot."}',
  hold = false,
} = {}) {
  const calls = []
  const model = createLocalModel(
    {},
    (file, args, options, callback) => {
      const call = { file, args, options, input: '', killed: false }
      calls.push(call)
      const stdin = new Writable({
        write(data, _encoding, done) {
          call.input += data
          done()
        },
        final(done) {
          done()
          if (args.includes('--status')) queueMicrotask(() => callback(null, JSON.stringify({ reason })))
          else if (!hold) queueMicrotask(() => callback(null, response))
        },
      })
      return {
        stdin,
        kill() {
          call.killed = true
          queueMicrotask(() => callback({ killed: true }))
        },
      }
    },
    true
  )
  return { model, calls }
}

test('the native model receives only bounded character fields over stdin', async () => {
  const { model, calls } = harness()
  await Promise.all([model.status(), model.status()])
  assert.deepEqual(await model.reply(desk), { text: 'Almost! The soup is hot.' })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].args, ['--status'])
  assert.equal(calls[0].input, '')
  const { file, args, options, input } = calls[1]
  assert.match(file, /sweatshop-reply$/)
  assert.deepEqual(args, [])
  assert.equal(options.shell, undefined)
  assert.ok(options.timeout > 0 && options.timeout <= 15000)
  assert.doesNotMatch(JSON.stringify(options), /Is lunch ready/)
  assert.doesNotMatch(input, /private-/)
  assert.deepEqual(JSON.parse(input).history, [
    { from: 'worker', text: 'Just a moment.' },
    { from: 'you', text: 'Remember the soup.' },
  ])
  await model.reply({ ...desk, public: true, message: 'x'.repeat(9000) })
  assert.deepEqual(JSON.parse(calls[2].input).history, [])
  assert.equal(JSON.parse(calls[2].input).message.length, 1800)
  model.close()
})

test('no chat crosses the pipe when the OS model is unavailable or input is invalid', async () => {
  for (const reason of ['disabled', 'not-ready', 'unsupported']) {
    const { model, calls } = harness({ reason })
    assert.deepEqual(await model.reply({ name: 'Hi', message: '  ' }), { reason: 'invalid' })
    assert.deepEqual(await model.reply(desk), { reason })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].input, '')
    model.close()
  }
})

test('native reply calls are serialized, cancellable and do not expose helper errors', async () => {
  const { model, calls } = harness({ hold: true })
  await model.status()
  const reply = model.reply(desk)
  assert.deepEqual(await model.reply(desk), { reason: 'busy' })
  model.cancel()
  assert.deepEqual(await reply, { reason: 'cancelled' })
  assert.equal(calls[1].killed, true)
  const next = model.reply(desk)
  model.close()
  assert.deepEqual(await next, { reason: 'cancelled' })
  assert.deepEqual(await model.reply(desk), { reason: 'cancelled' })
  assert.equal(calls.length, 3)
  for (const response of ['unexpected debug log', '{"reason":"private-error"}', 'null']) {
    const testModel = harness({ response }).model
    assert.deepEqual(await testModel.reply(desk), { reason: 'unavailable' })
    testModel.close()
  }
})
