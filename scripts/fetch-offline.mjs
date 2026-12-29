// Optional, explicit setup for an Apple Silicon source checkout. This file
// stays out of the application bundle. --verify never writes or downloads.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const {
  values: { verify },
} = parseArgs({ options: { verify: { type: 'boolean' } } })
const local = resolve(import.meta.dirname, '..', '.local')
const engine = join(local, 'engine')
const runtime = join(local, 'llama')
const files = [
  {
    name: 'llama.tar.gz',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13792/llama-b13792-bin-macos-arm64.tar.gz',
    sha256: '9a8e82addf5aefb2f08de4264abaa7f9cf4647c045371f86dd74c5feba30abd2',
  },
  {
    name: 'qwen.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e',
  },
]

const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

async function digest(file) {
  const hash = createHash('sha256')
  for await (const block of createReadStream(file)) hash.update(block)
  return hash.digest('hex')
}

// Fingerprint of the unpacked b13792 release. Include link targets and
// executable bits so a damaged installation is detected without running it.
async function validRuntime(directory) {
  if (!stat(directory)) return false
  const manifest = []
  for (const name of readdirSync(directory).sort()) {
    if (name === '.DS_Store') continue
    const file = join(directory, name)
    const info = lstatSync(file)
    if (info.isSymbolicLink()) manifest.push([name, 'link', readlinkSync(file)])
    else if (info.isFile())
      manifest.push([name, info.mode & 0o100 ? 'exec' : 'file', await digest(file)])
    else return false
  }
  return (
    createHash('sha256').update(JSON.stringify(manifest)).digest('hex') ===
    '40466d67a67b30ad1e059da8141e767bd7a1de46120b0ca7a8219c094d1e49c8'
  )
}

async function setup() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw new Error('Use Apple Silicon macOS and an arm64 Node runtime.')
  for (const dir of [local, engine, runtime]) {
    const info = stat(dir)
    if (info && !info.isDirectory()) throw new Error('Expected a real directory at ' + dir)
  }
  const missing = []
  for (const item of files) {
    const path = join(engine, item.name)
    const info = stat(path)
    if (info && !info.isFile()) throw new Error('Expected a regular file at ' + path)
    if (!info || (await digest(path)) !== item.sha256) missing.push(item)
    else console.log('Verified ' + item.name)
  }
  const unpack = !(await validRuntime(runtime))
  if (!unpack) console.log('Verified llama.cpp b13792')
  if (!missing.length && !unpack) return
  if (verify) {
    const names = missing.map((item) => item.name)
    if (unpack) names.push('llama.cpp b13792')
    throw new Error('Missing or damaged files in ' + names.join(', '))
  }

  mkdirSync(engine, { recursive: true })
  const stage = mkdtempSync(join(local, 'offline-'))
  try {
    for (const item of missing) {
      const download = join(stage, item.name)
      console.log('Downloading ' + item.name)
      execFileSync(
        '/usr/bin/curl',
        [
          '--disable',
          '--fail',
          '--location',
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--retry',
          '2',
          '--connect-timeout',
          '30',
          '--output',
          download,
          item.url,
        ],
        { stdio: 'inherit' }
      )
      if ((await digest(download)) !== item.sha256) throw new Error('SHA-256 mismatch for ' + item.name)
      console.log('Verified ' + item.name)
    }
    // Both input checksums must pass before extraction or replacement.
    if (unpack) {
      const archive = 'llama.tar.gz'
      const source = missing.some((item) => item.name === archive) ? stage : engine
      const target = join(stage, 'llama')
      mkdirSync(target)
      execFileSync('/usr/bin/tar', ['-xzf', join(source, archive), '--strip-components=1', '-C', target])
      if (!(await validRuntime(target))) throw new Error('Damaged llama.cpp b13792 extraction')
      const backup = stage + '-previous'
      if (stat(runtime)) {
        renameSync(runtime, backup)
        console.log('Previous runtime saved in ' + backup)
      }
      try {
        renameSync(target, runtime)
      } catch (error) {
        if (stat(backup) && !stat(runtime)) renameSync(backup, runtime)
        throw error
      }
      console.log('Verified llama.cpp b13792')
    }
    for (const { name } of missing) renameSync(join(stage, name), join(engine, name))
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

try {
  await setup()
  console.log('Offline replies are ready for this checkout.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
