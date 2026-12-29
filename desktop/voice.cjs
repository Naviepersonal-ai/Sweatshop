'use strict'
const { execFile } = require('node:child_process')
const { join } = require('node:path')

// Select among installed macOS voices only. The renderer cannot choose a
// command, argument, file, device or speech service.
const english = ['Samantha', 'Daniel', 'Moira', 'Aman', 'Karen', 'Rishi', 'Tessa', 'Tara']
const languages = { th: 'Kanya', ja: 'Kyoko', zh: 'Tingting', ko: 'Yuna', ru: 'Milena', hi: 'Lekha' }
const binary = '/usr/bin/say'
const settings = {
  cwd: '/',
  timeout: 18000,
  maxBuffer: 4096,
  killSignal: 'SIGKILL',
  encoding: 'utf8',
  env: {
    HOME: process.env.HOME,
    LANG: 'en_US.UTF-8',
    TMPDIR: process.env.TMPDIR,
    PATH: '/usr/bin:/bin',
  },
}

function createVoiceEngine(run = execFile, supported = process.platform === 'darwin') {
  let current,
    catalog,
    closed = false
  function installed() {
    catalog ??= new Promise((resolve) => {
      try {
        run(
          binary,
          ['-v', '?'],
          { ...settings, timeout: 2500, maxBuffer: 128 * 1024 },
          (error, stdout) => {
            const names = new Set()
            if (!error && typeof stdout === 'string') {
              for (const line of stdout.split('\n')) {
                const match = /^(\w+)(?: \(.+\))?\s+\w\w_\w\w\s+#/.exec(line)
                if (match) names.add(match[1])
              }
            }
            resolve(names)
          }
        )
      } catch {
        resolve(new Set())
      }
    })
    return catalog
  }
  function stop() {
    if (!current) return
    const job = current
    job.finish('cancelled')
    job.child?.kill('SIGKILL')
  }
  function speak(seed, text, language) {
    if (closed || current) return 'cancelled'
    if (!supported) return 'unavailable'
    // Reject markup, bracketed macOS speech commands and control characters,
    // even if a compromised renderer bypasses its own sanitizer.
    if (
      !Number.isInteger(seed) ||
      seed < 0 ||
      seed > 0xffffffff ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 480 ||
      /[^\p{L}\p{M}\p{N} ,.!?…’'“”—:。？！-]/u.test(text) ||
      typeof language !== 'string' ||
      (language !== 'en' && !Object.hasOwn(languages, language))
    )
      return 'invalid'
    return new Promise((resolve) => {
      const job = {
        finish(result) {
          if (current === job) current = null
          resolve(result)
        },
      }
      current = job
      installed().then((names) => {
        if (current !== job) return
        const options = language === 'en' ? english.filter((v) => names.has(v)) : [languages[language]]
        const voice = options[seed % options.length]
        if (!voice || !names.has(voice)) return job.finish('unavailable')
        const rate = String(164 + ((seed >>> 8) % 39))
        try {
          job.child = run(binary, ['-v', voice, '-r', rate], settings, (error) =>
            job.finish(error?.killed ? 'cancelled' : error ? 'unavailable' : 'played')
          )
          job.child.stdin.on('error', () => {})
          job.child.stdin.end(text + '\n')
        } catch {
          job.child?.kill('SIGKILL')
          job.finish('unavailable')
        }
      })
    })
  }
  return {
    speak,
    stop,
    close() {
      closed = true
      stop()
    },
  }
}

function bindVoices({
  ipcMain,
  trusted,
  canSpeak,
  profile,
  io,
  muted = process.env.SWEATSHOP_MUTE_VOICES === '1',
  engine = createVoiceEngine(),
}) {
  // Electron's loopback origin changes at launch. The profile keeps one
  // preference bit across restarts and never receives text or speaker IDs.
  const file = join(profile, 'voice.json')
  let enabled = true
  try {
    enabled = io.readConfig(file).enabled !== false
  } catch {
    enabled = false
  }
  ipcMain.on('voice:enabled', (e) => {
    e.returnValue = trusted(e) && enabled && !muted
  })
  ipcMain.on('voice:toggle', (e, state) => {
    if (!trusted(e) || typeof state !== 'boolean' || muted || state === enabled) return
    enabled = state
    if (!enabled) engine.stop()
    try {
      io.atomic(file, io.pretty({ enabled }))
    } catch {
      // A read-only profile still permits muting during this launch.
    }
  })
  ipcMain.handle('voice:speak', (e, seed, text, language) => {
    if (!trusted(e) || !canSpeak() || !enabled || muted) return 'cancelled'
    return engine.speak(seed, text, language)
  })
  ipcMain.on('voice:stop', (e) => {
    if (trusted(e)) engine.stop()
  })
  return engine
}

module.exports = { createVoiceEngine, bindVoices }
