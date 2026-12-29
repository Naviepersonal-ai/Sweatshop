import * as fs from 'node:fs'
import { dirname, join, delimiter } from 'node:path'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'

export const token = () => randomBytes(32).toString('hex')
export function privateDir(path) {
  fs.mkdirSync(path, { recursive: true, mode: 0o700 })
}
export function atomic(path, content) {
  const tmp = path + '.' + token().slice(0, 12) + '.tmp'
  privateDir(dirname(path))
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx', mode: 0o600, flush: true })
    fs.renameSync(tmp, path)
  } finally {
    try {
      fs.unlinkSync(tmp)
    } catch {}
  }
}
export const pretty = (data) => JSON.stringify(data, null, 2) + '\n'
export function readOptional(path) {
  try {
    const info = fs.lstatSync(path)
    if (!info.isFile() || info.size > 4 * 1024 * 1024)
      throw new Error('Expected a regular JSON file under 4 MiB.')
    return fs.readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    if (error.code) throw new Error('Cannot read the settings file. Check its permissions.')
    throw error
  }
}
export function readConfig(path) {
  const raw = readOptional(path)
  if (raw === null) return {}
  try {
    const obj = JSON.parse(raw)
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  } catch {}
  throw new Error('Settings must be a valid JSON object. Nothing was overwritten.')
}
// Do not execute binaries from the working directory or from relative PATH entries.
export function executable(name) {
  const home = homedir()
  const dirs = [
    ...(process.env.PATH || '').split(delimiter),
    join(home, '.local', 'bin'),
    join(home, '.npm-global', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    join(home, 'AppData', 'Roaming', 'npm'),
  ]
  if (name === 'codex') dirs.push('/Applications/Codex.app/Contents/Resources')
  const exts = process.platform === 'win32' ? ['.exe', '.cmd'] : ['']
  for (const dir of dirs) {
    if (!/^(?:\/|[A-Za-z]:[\\/])/.test(dir)) continue
    for (const ext of exts) {
      const path = join(dir, name + ext)
      try {
        fs.accessSync(path, fs.constants.X_OK)
        if (fs.statSync(path).isFile()) return path
      } catch {}
    }
  }
  return null
}
