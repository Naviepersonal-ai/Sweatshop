// Stage only runtime files. A user's checkout may contain captures, credentials
// or databases and must never be passed directly to Electron Packager.
import { packager } from '@electron/packager'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { parseArgs } from 'node:util'
import desktopArt from '../desktop/icon.cjs'
import { buildLocalModel, stageLlama } from './build-local-model.mjs'
import { buildWindowPicker } from './build-window-picker.mjs'

const { values } = parseArgs({
  options: {
    platform: { type: 'string', default: process.platform },
    arch: { type: 'string', default: process.arch },
  },
})
const { platform, arch } = values
if (!['darwin', 'win32', 'linux'].includes(platform) || !['arm64', 'x64'].includes(arch))
  throw new Error('Use darwin, win32 or linux with arm64 or x64.')
if (platform === 'darwin' && process.platform !== 'darwin')
  throw new Error('A macOS host is required to package and sign for macOS.')
const root = resolve(import.meta.dirname, '..')
const release = join(root, 'release')
const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const manifest = json('package.json')
const temp = mkdtempSync(join(tmpdir(), 'agent-hq-package-'))
const stage = join(temp, 'app')
const licenses = join(temp, 'ThirdPartyNotices')
const name = manifest.productName
function copy(from, to = join(stage, from)) {
  const source = join(root, from)
  if (!lstatSync(source).isFile()) throw new Error('Expected a regular file: ' + from)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(source, to)
}
function stageRuntime() {
  const { productName, name, version, description, main, type, dependencies } = manifest
  mkdirSync(stage)
  writeFileSync(
    join(stage, 'package.json'),
    JSON.stringify({ productName, name, version, description, main, type, dependencies }, null, 2)
  )
  for (const file of [
    'icon.cjs',
    'main.cjs',
    'preload.cjs',
    'local-model.cjs',
    'offline.cjs',
    'photos.cjs',
    'voice.cjs',
    'game.cjs',
    'share.cjs',
    'window-picker.cjs',
    'window-picker.html',
    'browser.cjs',
  ])
    copy('desktop/' + file)
  for (const module of [
    'codex',
    'collector',
    'control',
    'discovery',
    'events',
    'files',
    'gemini',
    'index',
    'live-claude',
    'live-codex',
    'live-gemini',
    'monitor',
    'frames',
    'tool-images',
    'result-stats',
    'preview',
    'speech',
    'relay',
    'setup',
    'store',
  ])
    copy('server/' + module + '.mjs')
  for (const file of [
    'index.html',
    'styles.css',
    'areas.css',
    'leaderboard.css',
    'monitor.css',
    'activity-screen.css',
    'public.css',
    'inventory.css',
    'office.css',
    'management.css',
    'desk-browser.css',
    'arcade.css',
    'logo.svg',
    'dm.woff2',
    'mono.woff2',
  ])
    copy('dist/' + file)
  const chunks = new Set(['main.js'])
  for (const file of chunks) {
    copy('dist/' + file)
    const js = readFileSync(join(stage, 'dist', file), 'utf8')
    for (const [, chunk] of js.matchAll(/["']\.\/(chunk-[\w-]+\.js)["']/g)) chunks.add(chunk)
  }
  if (chunks.size < 2) throw new Error('Build the 3D view first with npm run build.')
  const ws = 'node_modules/ws/'
  for (const f of ['package.json', 'index.js', 'browser.js', 'wrapper.mjs', 'LICENSE']) copy(ws + f)
  for (const f of readdirSync(join(root, ws, 'lib'))) if (/^[a-z-]+\.js$/.test(f)) copy(ws + 'lib/' + f)
  for (const dep of [
    'electron',
    'ws',
    'three',
    'lucide',
    '@fontsource-variable/dm-sans',
    '@fontsource/ibm-plex-mono',
  ]) {
    copy('node_modules/' + dep + '/LICENSE', join(licenses, basename(dep) + '.txt'))
  }
  if (existsSync(join(root, 'node_modules/electron/dist/LICENSES.chromium.html'))) {
    copy('node_modules/electron/dist/LICENSES.chromium.html', join(licenses, 'LICENSES.chromium.html'))
  }
}
function makeIcon() {
  const { icon } = desktopArt
  if (platform === 'darwin') {
    const directory = join(temp, 'AgentHQ.iconset')
    mkdirSync(directory)
    for (const size of [16, 32, 128, 256, 512])
      for (const factor of [1, 2]) {
        const file = 'icon_' + size + 'x' + size + (factor === 2 ? '@2x' : '') + '.png'
        writeFileSync(join(directory, file), icon(size * factor))
      }
    const filename = join(temp, 'AgentHQ.icns')
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', filename, directory])
    return filename
  }
  if (platform === 'win32') {
    const sizes = [16, 24, 32, 48, 64, 128, 256]
    const header = Buffer.alloc(6 + 16 * sizes.length)
    header.writeUInt16LE(1, 2)
    header.writeUInt16LE(sizes.length, 4)
    let offset = header.length
    const data = sizes.map((size, index) => {
      const png = icon(size),
        i = index * 16 + 6
      header[i] = header[i + 1] = size % 256
      header.writeUInt16LE(1, i + 4)
      header.writeUInt16LE(32, i + 6)
      header.writeUInt32LE(png.length, i + 8)
      header.writeUInt32LE(offset, i + 12)
      offset += png.length
      return png
    })
    const file = join(temp, 'AgentHQ.ico')
    writeFileSync(file, Buffer.concat([header, ...data]))
    return file
  }
  return undefined
}
function signLocal(app) {
  // Local ad hoc signing for Apple Silicon. Public distribution needs a
  // Developer ID certificate and Apple notarization in a separate pipeline.
  const contents = join(app, 'Contents')
  const nested = join(contents, 'Frameworks')
  for (const entry of readdirSync(nested))
    if (entry.endsWith('.app') || entry.endsWith('.framework')) {
      execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', join(nested, entry)])
    }
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
}
async function archive(directory) {
  const os = { darwin: 'mac', win32: 'windows', linux: 'linux' }[platform]
  const filename = 'Sweatshop-' + os + '-' + arch + '.zip'
  const archive = join(release, filename)
  const tempZip = join(temp, filename)
  if (platform === 'darwin') {
    const app = join(directory, name + '.app')
    buildWindowPicker(arch, join(app, 'Contents', 'Resources'))
    buildLocalModel(platform, arch, join(app, 'Contents', 'Helpers'))
    await stageLlama(app, arch)
    signLocal(app)
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, tempZip])
  } else if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-c', '-f', tempZip, '-C', directory, '.'])
  } else {
    execFileSync('zip', ['-qr', '-y', tempZip, basename(directory)], { cwd: dirname(directory) })
  }
  copyFileSync(tempZip, archive)
  const checksum = createHash('sha256')
  for await (const chunk of createReadStream(archive)) checksum.update(chunk)
  writeFileSync(archive + '.sha256', checksum.digest('hex') + '  ' + filename + '\n')
  console.log('Packaged ' + archive)
}
try {
  stageRuntime()
  const outputs = await packager({
    dir: stage,
    out: release,
    name,
    appBundleId: 'local.sweatsop.studio',
    appCategoryType: 'public.app-category.developer-tools',
    platform,
    arch,
    electronVersion: manifest.devDependencies.electron,
    download: {
      cacheRoot: process.env.electron_config_cache,
      checksums: json('node_modules/electron/checksums.json'),
    },
    asar: true,
    prune: false,
    overwrite: true,
    icon: makeIcon(),
    extraResource: [licenses],
    extendInfo: {
      NSHighResolutionCapable: true,
      LSMultipleInstancesProhibited: true,
      NSScreenCaptureUsageDescription:
        'Sweatshop shows the window you choose locally while you watch a worker’s monitor.',
    },
  })
  if (outputs.length !== 1) throw new Error('No package produced.')
  await archive(outputs[0])
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
