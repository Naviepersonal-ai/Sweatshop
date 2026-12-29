// A room or a completed task needs a stable local handle across app launches.
// Keep session names, provider identifiers and paths out of game settings.
export function preferenceId(value) {
  let n = 0xcbf29ce484222325n
  for (let i = 0; i < value.length; i++) {
    n = BigInt.asUintN(64, (n ^ BigInt(value.charCodeAt(i))) * 0x100000001b3n)
  }
  return n.toString(16).padStart(16, '0')
}

const bridge = globalThis.window?.officeGame
const values = {}
const limits = { closedLive: 512, closedDemo: 512, breaks: 8192 }
function setting(key, value) {
  if (key === 'companion' && typeof value === 'boolean') return value
  if (!Object.hasOwn(limits, key) || !Array.isArray(value)) return
  return value.slice(-limits[key]).filter((id) => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id))
}
try {
  const saved = bridge ? bridge.read() : JSON.parse(localStorage.getItem('hq:game') || '{}')
  for (const key of [...Object.keys(limits), 'companion']) {
    const v = setting(key, saved?.[key])
    if (v !== undefined) values[key] = v
  }
} catch {}

export function getPreference(key, fallback) {
  return Object.hasOwn(values, key) ? values[key] : fallback
}
export function setPreference(key, raw) {
  const value = setting(key, raw)
  if (value === undefined) return
  values[key] = value
  try {
    if (bridge) bridge.save(key, value)
    else localStorage.setItem('hq:game', JSON.stringify(values))
  } catch {
    // Settings still apply in this window when local storage is unavailable.
  }
}
