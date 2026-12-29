'use strict'
const { execFile } = require('node:child_process')
const { release } = require('node:os')
const { join } = require('node:path')

const supported =
  process.platform === 'darwin' && process.arch === 'arm64' && Number(release().split('.')[0]) >= 25
const reasons = new Set([
  'ready',
  'disabled',
  'not-ready',
  'unsupported',
  'refused',
  'language',
  'busy',
  'invalid',
])
const clean = (s, n) =>
  typeof s === 'string'
    ? s
        .slice(0, n)
        .toWellFormed()
        .replace(/[\x00-\x1f\x7f]+/g, ' ')
        .trim()
    : ''

// Copy only the character data and this conversation. An announcement
// never borrows history from a desk's private conversation.
function prompt(input) {
  const name = clean(input?.name, 64)
  const message = clean(input?.message, 1800)
  if (!name || !message) return null
  const isPublic = input.public === true
  const history = []
  if (!isPublic && Array.isArray(input.history)) {
    for (const row of input.history.slice(-6)) {
      if (row?.from !== 'you' && row?.from !== 'worker') continue
      const text = clean(row.text, 240)
      if (text) history.push({ from: row.from, text })
    }
  }
  return {
    name,
    role: clean(input.role, 80),
    style: clean(input.style, 160),
    activity: clean(input.activity, 280),
    public: isPublic,
    history,
    message,
  }
}

// The caller in desktop/main.cjs owns exactly one instance. Requests use
// the helper's standard input, never command-line arguments or a socket.
function createLocalModel({ packaged = false } = {}, launch = execFile, eligible = supported) {
  const file = packaged
    ? join(process.resourcesPath, '..', 'Helpers', 'sweatshop-reply')
    : join(__dirname, '..', '.local', 'native', 'sweatshop-reply')
  let closed = false
  let pendingStatus
  let current
  let epoch = 0
  let available = false

  function run(data) {
    return new Promise((resolve) => {
      let child
      const options = {
        cwd: '/',
        timeout: data ? 12000 : 3500,
        maxBuffer: 8192,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
        env: {
          HOME: process.env.HOME,
          LANG: process.env.LANG,
          TMPDIR: process.env.TMPDIR,
          PATH: '/usr/bin:/bin',
        },
      }
      const finish = (result) => {
        if (current?.child === child) current = null
        resolve(result)
      }
      try {
        child = launch(file, data ? [] : ['--status'], options, (error, stdout) => {
          if (error) return finish({ reason: error.killed ? 'timeout' : 'unavailable' })
          try {
            const result = JSON.parse(stdout)
            const text = clean(result.text, 400)
            if (data && text) return finish({ text })
            if (reasons.has(result.reason) && (!data || result.reason !== 'ready'))
              return finish({ reason: result.reason })
          } catch {
            // Do not log model output, diagnostics or chat messages.
          }
          finish({ reason: 'unavailable' })
        })
        current = {
          child,
          stop() {
            child.kill('SIGKILL')
            finish({ reason: 'cancelled' })
          },
        }
        // The helper may exit before reading stdin when OS settings change.
        child.stdin.on('error', () => {})
        child.stdin.end(data ? JSON.stringify(data) : '')
      } catch {
        finish({ reason: 'unavailable' })
      }
    })
  }

  async function status() {
    if (closed || !eligible) return { available: false, reason: closed ? 'cancelled' : 'unsupported' }
    if (pendingStatus) return pendingStatus
    if (current) return { available, reason: available ? 'ready' : 'busy' }
    pendingStatus = run(null).then(({ reason }) => {
      pendingStatus = null
      available = !closed && reason === 'ready'
      return { available, reason }
    })
    return pendingStatus
  }

  async function reply(input) {
    if (closed) return { reason: 'cancelled' }
    const data = prompt(input)
    if (!data) return { reason: 'invalid' }
    const id = epoch
    if (!available || pendingStatus) {
      const state = await status()
      if (!state.available) return { reason: state.reason }
    }
    if (id !== epoch) return { reason: 'cancelled' }
    if (current) return { reason: 'busy' }
    const result = await run(data)
    if (['disabled', 'not-ready', 'unsupported', 'unavailable'].includes(result.reason))
      available = false
    return id === epoch ? result : { reason: 'cancelled' }
  }

  function cancel() {
    epoch++
    current?.stop()
  }
  function close() {
    closed = true
    cancel()
  }
  return { status, reply, cancel, close }
}

module.exports = { createLocalModel }
