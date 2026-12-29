import * as fs from 'node:fs'
import { join, dirname, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { HOOK_NAMES } from './events.mjs'
import { atomic, privateDir, pretty, readOptional, readConfig, token, executable } from './files.mjs'

const isObject = (obj) => obj && typeof obj === 'object' && !Array.isArray(obj)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function quote(arg) {
  if (/[\r\n\0]/.test(arg)) throw new Error('Invalid runtime path.')
  if (process.platform === 'win32') {
    if (/["%!]/.test(arg)) throw new Error('Unsupported Windows runtime path.')
    return '"' + arg + '"'
  }
  return "'" + arg.replaceAll("'", "'\\''") + "'"
}
const bridgeFiles = ['events.mjs', 'preview.mjs', 'frames.mjs', 'monitor.mjs', 'relay.mjs']
export const providers = Object.keys(HOOK_NAMES)
export class Setup {
  #plans = new Map()
  constructor({ dataDir, home = homedir(), env = process.env, runtime = process.execPath }) {
    this.dataDir = dataDir
    this.bridge = join(dataDir, 'bridge')
    this.runtime = runtime
    this.paths = {
      codex: join(env.CODEX_HOME || join(home, '.codex'), 'hooks.json'),
      claude: join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json'),
      gemini: join(home, '.gemini', 'settings.json'),
    }
    this.ownership = join(dataDir, 'installed.json')
    this.relay = join(this.bridge, 'relay.mjs')
    this.env = env
  }
  publish(endpoint) {
    privateDir(this.bridge)
    for (const name of bridgeFiles) {
      atomic(join(this.bridge, name), fs.readFileSync(new URL('./' + name, import.meta.url)))
    }
    atomic(join(this.bridge, 'endpoint.json'), pretty(endpoint))
  }
  clearEndpoint(bridgeToken) {
    const file = join(this.bridge, 'endpoint.json')
    try {
      if (readConfig(file).token === bridgeToken) fs.unlinkSync(file)
    } catch {}
  }
  command(provider) {
    let prefix = ''
    if (process.versions.electron)
      prefix =
        process.platform === 'win32' ? 'set "ELECTRON_RUN_AS_NODE=1" && ' : 'ELECTRON_RUN_AS_NODE=1 '
    return prefix + quote(this.runtime) + ' ' + quote(this.relay) + ' ' + provider
  }
  describe() {
    return providers.map((provider) => {
      const path = this.paths[provider]
      const detected = Boolean(executable(provider))
      try {
        const config = readConfig(path),
          saved = readConfig(this.ownership)[provider]
        const installed = Boolean(
          saved?.path === path &&
          saved.command &&
          HOOK_NAMES[provider].every((k) =>
            config.hooks?.[k]?.some((group) => group.hooks?.some((h) => h.command === saved.command))
          )
        )
        return {
          provider,
          path,
          detected,
          installed,
          registered: !!saved,
          changed: installed && saved.command !== this.command(provider),
          telemetry: !!saved?.telemetry && same(config.telemetry, saved.telemetry),
        }
      } catch {
        return { provider, path, detected, error: 'Cannot safely read this configuration.' }
      }
    })
  }
  preview(provider, action, collector) {
    if (
      !providers.includes(provider) ||
      !['install', 'remove', 'telemetry', 'unmonitor'].includes(action)
    )
      throw new Error('Unknown configuration request.')
    const path = this.paths[provider]
    if (!isAbsolute(path)) throw new Error('The provider settings location must be absolute.')
    const raw = readOptional(path),
      config = readConfig(path),
      own = readConfig(this.ownership)
    const prev = own[provider]
    if (prev && prev.path !== path)
      throw new Error(
        'The provider directory changed since installation. Restore the original location before updating.'
      )
    if (config.hooks !== undefined && !isObject(config.hooks))
      throw new Error('Unexpected hooks format. No settings were changed.')
    const changes = { remove: [], add: {} }
    const entry = prev || {
      path,
      created: raw === null,
      createdHooks: config.hooks === undefined,
      createdKeys: [],
    }
    if (action === 'install' || action === 'remove') {
      if (action === 'remove' && !prev)
        throw new Error('There is no registered Sweatshop installation here.')
      const hooks = (config.hooks ??= {})
      if (prev?.command) {
        for (const [kind, groups] of Object.entries(hooks)) {
          if (!Array.isArray(groups)) continue
          hooks[kind] = groups.filter((group) => {
            if (!Array.isArray(group?.hooks)) return true
            const old = group.hooks.length
            group.hooks = group.hooks.filter((item) => item?.command !== prev.command)
            if (old !== group.hooks.length) changes.remove.push({ event: kind, command: prev.command })
            return old === group.hooks.length || group.hooks.length > 0
          })
          if (!hooks[kind].length && entry.createdKeys.includes(kind)) delete hooks[kind]
        }
      }
      if (action === 'install') {
        const command = this.command(provider)
        for (const event of HOOK_NAMES[provider]) {
          if (hooks[event] !== undefined && !Array.isArray(hooks[event]))
            throw new Error('Unexpected event settings. Review the hooks file first.')
          if (!hooks[event]) {
            hooks[event] = []
            if (!entry.createdKeys.includes(event)) entry.createdKeys.push(event)
          }
          if (hooks[event].some((group) => group?.hooks?.some((h) => h?.command === command))) {
            throw new Error(
              'An unmanaged copy of this hook already exists. Review the provider settings.'
            )
          }
          const handler = { type: 'command', command, timeout: provider === 'gemini' ? 2500 : 2 }
          const group = { hooks: [handler] }
          hooks[event].push(group)
          changes.add[event] = [group]
        }
        entry.command = command
        own[provider] = entry
      } else {
        if (entry.createdHooks && !Object.keys(hooks).length) delete config.hooks
        delete own[provider]
      }
    }
    if (action === 'telemetry' || action === 'unmonitor' || (action === 'remove' && prev?.telemetry)) {
      if (provider !== 'gemini' || !prev?.command) throw new Error('Connect Gemini hooks first.')
      if (action === 'telemetry') {
        if (!collector) throw new Error('The local collector is unavailable.')
        if (
          config.telemetry !== undefined ||
          Object.keys(this.env).some((k) => /^(GEMINI_TELEMETRY|OTEL_EXPORTER_OTLP)/.test(k))
        ) {
          throw new Error('Existing telemetry settings detected. Sweatshop will leave them untouched.')
        }
        config.telemetry = {
          enabled: true,
          target: 'local',
          otlpProtocol: 'http',
          otlpEndpoint: collector,
          logPrompts: false,
          traces: false,
        }
        entry.telemetry = config.telemetry
        changes.telemetry = {
          ...config.telemetry,
          otlpEndpoint: collector.replace(/\/[a-f0-9]{64}$/, '/[private local token]'),
        }
      } else {
        if (!entry.telemetry || !same(config.telemetry, entry.telemetry))
          throw new Error('Telemetry changed outside Sweatshop. Review the settings before removal.')
        delete config.telemetry
        delete entry.telemetry
        changes.removeTelemetry = true
      }
    }
    const id = token(),
      backup = raw === null ? null : path + '.agent-hq-' + Date.now() + '-' + id.slice(0, 6) + '.bak'
    const removeFile = action === 'remove' && entry.created && !Object.keys(config).length
    const digest = createHash('sha256')
    for (const file of bridgeFiles) digest.update(fs.readFileSync(join(this.bridge, file)))
    this.#plans.clear()
    this.#plans.set(id, {
      own,
      path,
      raw,
      original: readOptional(this.ownership),
      config,
      backup,
      removeFile,
      expires: Date.now() + 120000,
    })
    return {
      id,
      path,
      backup,
      action,
      changes,
      removeFile,
      relay: this.relay,
      relayDigest: digest.digest('hex'),
    }
  }
  apply(id) {
    const plan = this.#plans.get(id)
    this.#plans.clear()
    if (!plan || plan.expires < Date.now()) throw new Error('Preview expired. Review the new changes.')
    const { path, raw, original, config, own, backup, removeFile } = plan
    if (readOptional(path) !== raw || readOptional(this.ownership) !== original)
      throw new Error('The file changed. Review it again.')
    privateDir(dirname(path))
    if (backup) fs.writeFileSync(backup, raw, { mode: 0o600, flag: 'wx', flush: true })
    if (removeFile) {
      if (raw !== null) fs.unlinkSync(path)
    } else atomic(path, pretty(config))
    try {
      atomic(this.ownership, pretty(own))
    } catch (error) {
      if (raw !== null) atomic(path, raw)
      else if (!removeFile) fs.unlinkSync(path)
      throw error
    }
    return { ok: true, backup }
  }
  probe(provider) {
    if (!providers.includes(provider)) throw new Error('Unknown provider.')
    return new Promise((resolve) => {
      const child = spawn(this.runtime, [this.relay, provider, '--probe'], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        timeout: 4000,
      })
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += chunk
      })
      child.on('error', () => resolve(false))
      child.on('close', () => {
        try {
          resolve(JSON.parse(out).probe === provider)
        } catch {
          resolve(false)
        }
      })
    })
  }
}
