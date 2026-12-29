'use strict'
const { join } = require('node:path')

const limits = { closedLive: 512, closedDemo: 512, breaks: 8192 }
function validSetting(key, value) {
  if (key === 'companion') return typeof value === 'boolean'
  return (
    typeof key === 'string' &&
    Object.hasOwn(limits, key) &&
    Array.isArray(value) &&
    value.length <= limits[key] &&
    Array.from(value).every((v) => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v))
  )
}

// The loopback port changes at launch. Keep a tiny typed profile independent
// of the web origin. No general filesystem or configuration access from IPC.
function bindGame({ ipcMain, trusted, profile, io }) {
  const file = join(profile, 'game.json')
  const settings = {}
  let writable = true
  try {
    for (const [key, value] of Object.entries(io.readConfig(file))) {
      if (validSetting(key, value)) settings[key] = value
    }
  } catch {
    writable = false
  }
  ipcMain.on('game:read', (e) => {
    e.returnValue = trusted(e) ? { ...settings } : {}
  })
  ipcMain.on('game:save', (e, key, value) => {
    if (!trusted(e) || !validSetting(key, value)) return
    settings[key] = value
    if (writable) {
      try {
        io.atomic(file, io.pretty(settings))
      } catch {
        // A read-only profile still keeps changes for this launch.
      }
    }
  })
}
module.exports = { bindGame }
