import test from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bindVoices, createVoiceEngine } from '../desktop/voice.cjs'
import { createVoices } from '../web/voice.js'
import * as io from '../server/files.mjs'

const tick = () => new Promise((resolve) => setImmediate(resolve))
const worker = { key: 'claude:room:private-person', name: 'Jo', history: ['do not send me'] }
const line = 'A little warning next time?'
function native() {
  const calls = []
  const engine = createVoiceEngine((file, args, opts, done) => {
    if (args.includes('?')) {
      done(null, 'Samantha en_US # Hello\nAman (English (India)) en_IN # Hello\nKanya th_TH # Hi')
      return
    }
    const call = { file, args, opts, done, killed: false, text: '' }
    calls.push(call)
    return {
      stdin: new Writable({
        write(data, encoding, next) {
          call.text += data
          next()
        },
      }),
      kill() {
        call.killed = true
      },
    }
  }, true)
  return { engine, calls }
}
test('macOS voice uses fixed local engine and numeric rates, plain text via stdin only', async () => {
  const { engine, calls } = native()
  for (const bad of [
    '[[slnc 1000]]',
    '<speak>hello</speak>',
    'A\nB',
    'x'.repeat(481),
    '--output /tmp/path',
    '\x00bad',
  ])
    assert.equal(await engine.speak(1, bad, 'en'), 'invalid')
  assert.equal(await engine.speak(-1, line, 'en'), 'invalid')
  assert.equal(await engine.speak(1, line, '--network'), 'invalid')
  assert.equal(await engine.speak(1, line, 'hi'), 'unavailable')
  assert.equal(calls.length, 0)
  for (const [seed, language, name] of [
    [0, 'en', 'Samantha'],
    [1, 'en', 'Aman'],
    [4, 'th', 'Kanya'],
  ]) {
    const playing = engine.speak(seed, line, language)
    await tick()
    const call = calls.at(-1)
    assert.equal(call.file, '/usr/bin/say')
    assert.deepEqual(call.args, ['-v', name, '-r', '164'])
    assert.equal(call.opts.shell, undefined)
    assert.ok(call.opts.timeout > 0 && call.opts.timeout <= 20000)
    assert.equal(call.text, line + '\n')
    assert.ok(!JSON.stringify([call.opts, call.args]).includes(line))
    call.done(null)
    assert.equal(await playing, 'played')
  }
  engine.close()
})
test('voice cancellation ignores stale completions, suppresses concurrent playback and closes cleanly', async () => {
  const { engine, calls } = native()
  const first = engine.speak(1, line, 'en')
  await tick()
  assert.equal(await engine.speak(2, line, 'en'), 'cancelled')
  engine.stop()
  assert.ok(calls[0].killed)
  assert.equal(await first, 'cancelled')
  const second = engine.speak(2, line, 'en')
  await tick()
  calls[0].done(Error('late exit'))
  engine.close()
  assert.ok(calls[1].killed)
  assert.equal(await second, 'cancelled')
  assert.equal(await engine.speak(2, line, 'en'), 'cancelled')
  assert.equal(await createVoiceEngine(() => assert.fail(), false).speak(1, line, 'en'), 'unavailable')
})
test('voice IPC accepts only a visible trusted office, persisting only the switch across relaunch', (t) => {
  const profile = mkdtempSync(join(tmpdir(), 'office-voice-'))
  t.after(() => rmSync(profile, { recursive: true, force: true }))
  const trusted = {}
  let visible = true
  function launch() {
    const ipcMain = new EventEmitter()
    const engine = { speak: () => 'played', stop() {} }
    ipcMain.handle = (name, cb) => (ipcMain[name] = cb)
    bindVoices({
      ipcMain,
      profile,
      engine,
      io,
      canSpeak: () => visible,
      trusted: (e) => e === trusted,
      muted: false,
    })
    return ipcMain
  }
  const ipc = launch()
  const play = (event) => ipc['voice:speak'](event, 16, line, 'en')
  assert.equal(play(trusted), 'played')
  assert.equal(play({}), 'cancelled')
  visible = false
  assert.equal(play(trusted), 'cancelled')
  visible = true
  ipc.emit('voice:toggle', {}, false)
  assert.equal(play(trusted), 'played')
  ipc.emit('voice:toggle', trusted, false)
  assert.equal(play(trusted), 'cancelled')
  launch().emit('voice:enabled', trusted)
  assert.equal(trusted.returnValue, false)
  assert.deepEqual(readdirSync(profile), ['voice.json'])
  assert.deepEqual(JSON.parse(readFileSync(join(profile, 'voice.json'))), { enabled: false })
})

function page() {
  const scope = new EventTarget()
  scope.document = new EventTarget()
  scope.document.hidden = false
  const store = new Map()
  scope.localStorage = {
    getItem: (key) => store.get(key),
    setItem: (key, value) => store.set(key, value),
  }
  return scope
}
test('voice selection follows the worker, strips markup, and gives reactions priority', async () => {
  const scope = page()
  const calls = []
  let cancelled = 0
  scope.officeVoice = {
    enabled: () => true,
    stop() {
      cancelled++
    },
    speak(seed, text, language) {
      return new Promise((finish) => calls.push({ seed, text, language, finish }))
    },
  }
  const voices = createVoices(scope)
  assert.equal(voices.enabled(), true)
  voices.speak(worker, '[[rate 20]] <speak>' + line + '</speak>')
  voices.speak(worker, 'discard me')
  voices.speak({ ...worker, name: 'Alex' }, 'A reaction!', true)
  assert.equal(calls[0].text, line)
  assert.equal(calls[0].seed, calls[1].seed)
  assert.equal(cancelled, 1)
  assert.equal(calls[1].text, 'A reaction!')
  voices.speak({ key: 'different' }, 'สวัสดี')
  calls[0].finish('cancelled')
  await tick()
  assert.equal(calls.length, 2)
  calls[1].finish('played')
  await tick()
  assert.notEqual(calls[2].seed, calls[0].seed)
  assert.equal(calls[2].language, 'th')
  assert.doesNotMatch(JSON.stringify(calls), /private-person|do not send|discard me/)
  scope.document.hidden = true
  scope.document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(cancelled, 2)
  assert.equal(voices.speak(worker, line), false)
})

test('browser waits for explicit local voices, bounds pending lines and honors mute', async () => {
  const scope = page()
  let stops = 0
  const voices = [{ name: 'Remote', localService: false, lang: 'en-US' }]
  const spoken = []
  scope.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text
    }
  }
  scope.speechSynthesis = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak: (line) => spoken.push(line),
    cancel: () => stops++,
  })
  const player = createVoices(scope)
  player.speak(worker, line)
  assert.equal(spoken.length, 0)
  voices.push({ name: 'Local', localService: true, lang: 'en-US' })
  scope.speechSynthesis.dispatchEvent(new Event('voiceschanged'))
  assert.equal(spoken[0].voice.name, 'Local')
  for (let n = 0; n < 5; n++) player.speak(worker, 'line ' + n)
  spoken[0].onend()
  await tick()
  assert.equal(spoken[1].text, 'line 2')
  assert.equal(player.toggle(), false)
  assert.equal(stops, 1)
  assert.equal(createVoices(scope).enabled(), false)
  assert.equal(player.speak(worker, line), false)
  assert.equal(player.toggle(), true)
  assert.equal(createVoices(scope).enabled(), true)
  assert.equal(spoken.length, 2)
})
