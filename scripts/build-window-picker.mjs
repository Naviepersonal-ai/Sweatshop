import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

// Node-API keeps the picker independent of Electron's V8 ABI.
export function buildWindowPicker(arch, destination = join(root, '.local', 'native')) {
  if (process.platform !== 'darwin') return null
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Expected an arm64 or x64 target.')
  const headers = [
    resolve(dirname(process.execPath), '../include/node'),
    join(root, '.local', 'node', 'include', 'node'),
  ].find((path) => existsSync(join(path, 'node_api.h')))
  if (!headers) throw new Error('Install Node with Node-API headers to build the macOS window picker.')
  mkdirSync(destination, { recursive: true })
  const output = join(destination, 'window-picker.node')
  execFileSync(
    '/usr/bin/xcrun',
    [
      '--sdk',
      'macosx',
      'clang',
      '-arch',
      arch === 'x64' ? 'x86_64' : 'arm64',
      '-mmacosx-version-min=13.0',
      '-O2',
      '-fobjc-arc',
      '-fvisibility=hidden',
      '-DNAPI_VERSION=8',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-framework',
      'Foundation',
      '-framework',
      'ScreenCaptureKit',
      '-I',
      headers,
      join(root, 'native', 'WindowPicker.m'),
      '-o',
      output,
    ],
    { stdio: 'inherit' }
  )
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', output])
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', output])
  return output
}

if (import.meta.main) {
  const file = buildWindowPicker(process.arch)
  if (file) console.log('Built ' + file)
}
