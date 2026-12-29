// Build the optional Apple helper and package a pre-fetched local model.
// Packaging doesn't need network access or the user's app data.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { release } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

// Qwen/Qwen2.5-1.5B-Instruct-GGUF, qwen2.5-1.5b-instruct-q4_k_m.gguf.
export async function verifyModel(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e')
    throw new Error('The Qwen model failed SHA-256 verification. Download the pinned model again.')
}

// llama-completion uses @loader_path. Ship only its linked libraries beside
// the executable, resolving the release's ABI symlinks to regular files.
export async function stageLlama(app, arch) {
  const dir = join(root, '.local', 'llama')
  if (arch !== 'arm64' || !existsSync(dir)) return null
  const source = realpathSync(dir)
  const helpers = join(app, 'Contents', 'Helpers')
  const resources = join(app, 'Contents', 'Resources')
  const licenses = join(resources, 'ThirdPartyNotices')
  const copy = (name, destination) => {
    const path = realpathSync(join(source, name))
    if (dirname(path) !== source || !lstatSync(path).isFile())
      throw new Error('Unexpected llama.cpp release file: ' + name)
    copyFileSync(path, destination)
  }
  mkdirSync(licenses, { recursive: true })
  copy('LICENSE', join(licenses, 'llama.cpp.txt'))
  copyFileSync(join(root, 'docs', 'Qwen-LICENSE.txt'), join(licenses, 'Qwen-LICENSE.txt'))
  const model = join(root, '.local', 'engine', 'qwen.gguf')
  if (!existsSync(model) || !lstatSync(model).isFile())
    throw new Error('The offline engine requires the pinned model in .local/engine/qwen.gguf.')
  const staged = join(resources, 'qwen.gguf')
  copyFileSync(model, staged)
  await verifyModel(staged)
  mkdirSync(helpers, { recursive: true })
  for (const name of [
    'libggml-base.1.dylib',
    'libggml-blas.1.dylib',
    'libggml-cpu.1.dylib',
    'libggml-metal.1.dylib',
    'libggml-rpc.1.dylib',
    'libggml.1.dylib',
    'libllama.1.dylib',
    'libllama-common.1.dylib',
    'libllama-completion-impl.dylib',
    'llama-completion',
  ]) {
    const destination = join(helpers, name)
    copy(name, destination)
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', destination], { stdio: 'pipe' })
  }
  return join(helpers, 'llama-completion')
}

export function buildLocalModel(platform, arch, destination = join(root, '.local', 'native')) {
  if (platform !== 'darwin' || arch !== 'arm64' || Number(release().split('.')[0]) < 25) return null
  const sdk = execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-path'], {
    encoding: 'utf8',
  }).trim()
  if (!existsSync(join(sdk, 'System/Library/Frameworks/FoundationModels.framework'))) return null
  const file = join(destination, 'sweatshop-reply')
  mkdirSync(destination, { recursive: true })
  execFileSync(
    '/usr/bin/xcrun',
    [
      '--sdk',
      'macosx',
      'swiftc',
      '-parse-as-library',
      '-O',
      '-target',
      'arm64-apple-macosx26.0',
      '-module-cache-path',
      join(root, '.local', 'native', 'cache'),
      join(root, 'native', 'LocalReply.swift'),
      '-o',
      file,
    ],
    { stdio: 'inherit' }
  )
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', file])
  return file
}

if (import.meta.main) {
  const file = buildLocalModel(process.platform, process.arch)
  console.log(file ? 'Built ' + file : 'Apple on-device replies unavailable in this build environment.')
}
