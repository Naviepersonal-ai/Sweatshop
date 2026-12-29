import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { EventHub, sanitizeEvent, HOOK_NAMES } from './events.mjs'
import { Store } from './store.mjs'
import { MonitorFeed } from './monitor.mjs'
import { SpeechFeed } from './speech.mjs'
import { Setup, providers } from './setup.mjs'
import { Controls } from './control.mjs'
import { CodexObserver } from './codex.mjs'
import { discovery, rankActivity } from './discovery.mjs'
import { listen, bytes, startCollector } from './collector.mjs'
import { token, readConfig, pretty, privateDir, atomic, executable } from './files.mjs'

const types = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
  png: 'image/png',
}
const csp =
  "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'"
function send(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}
const validDays = (n) => Number.isInteger(n) && n >= 1 && n <= 365
export async function startServer({
  dataDir = process.env.AGENT_HQ_HOME || join(homedir(), '.agent-hq'),
  dist = fileURLToPath(new URL('../dist/', import.meta.url)),
  port = 0,
  home = homedir(),
  env = process.env,
  Observer = CodexObserver,
  projectDir = env.AGENT_HQ_OBSERVER_PROJECT ? resolve(env.AGENT_HQ_OBSERVER_PROJECT) : undefined,
} = {}) {
  privateDir(dataDir)
  const prefsPath = join(dataDir, 'preferences.json')
  const prefs = readConfig(prefsPath)
  const save = () => atomic(prefsPath, pretty(prefs))
  prefs.days = validDays(prefs.days) ? prefs.days : 30
  // A restart without a previous project restriction must not silently expand
  // a scoped subscription. Keep just a fingerprint of the approved folder.
  const observerScope = projectDir ? createHash('sha256').update(projectDir).digest('hex') : null
  if (prefs.observe && prefs.observerScope && prefs.observerScope !== observerScope) {
    prefs.observe = false
    save()
  }
  const store = new Store(join(dataDir, 'office.sqlite'))
  const setup = new Setup({ dataDir, home, env })
  const hub = new EventHub(store)
  const auth = token(),
    bridgeToken = token()
  let closed = false,
    collector,
    observerStatus = { connected: false, loaded: 0, message: 'Not connected' }
  const monitor = new MonitorFeed()
  const speech = new SpeechFeed()
  const local = discovery({
    speech,
    monitor,
    home,
    env,
    hub,
    projectDir,
    known: (key) => !closed && store.hasRecentActivity(key),
  })
  const lastSeen = {}
  let lastTelemetry = 0
  const observer = new Observer({
    executable: executable('codex') || 'codex',
    projectDir,
    onStatus(status) {
      observerStatus = status
      if (!closed) hub.notify()
    },
    onEvent(event) {
      if (!closed) hub.ingest(event)
    },
  })
  const controls = new Controls(observer, () => hub.notify())
  hub.sweep()
  const purge = () => store.retention(prefs.days)
  purge()
  const maintenance = setInterval(() => {
    try {
      purge()
      hub.notify()
    } catch {}
  }, 3600000).unref()
  let pendingCollector
  async function ensureCollector() {
    if (collector) return collector.url
    if (pendingCollector) return pendingCollector
    const settings = prefs.collector || { secret: token(), port: 0 }
    pendingCollector = startCollector(settings, (event) => {
      if (!closed && prefs.telemetry) {
        lastTelemetry = Date.now()
        hub.ingest(event)
      }
    })
      .then((server) => {
        if (closed) {
          server.close()
          return
        }
        collector = server
        prefs.collector = { secret: settings.secret, port: server.port }
        save()
        return server.url
      })
      .finally(() => {
        pendingCollector = null
      })
    return pendingCollector
  }
  const status = () => ({
    discovery: local.state,
    observer: observerStatus,
    scopedObserver: Boolean(projectDir),
    observe: prefs.observe === true,
    days: prefs.days,
    theme: prefs.theme,
    lastSeen,
    lastTelemetry,
    collector: !!collector && prefs.telemetry === true,
    uptime: Math.round(process.uptime()),
    memory: process.memoryUsage().rss,
    subscribers: hub.subscriberCount,
  })
  const snapshot = () => {
    const { rooms, agents } = store.snapshot()
    rankActivity(store, agents)
    for (const agent of agents) {
      agent.cap = controls.capability(agent)
      agent.cap.updates = agent.provider === 'codex' && !!observer.canReadUpdates?.(agent.key)
    }
    return { rooms, agents, health: status() }
  }
  async function handlePost(route, b) {
    switch (route) {
      case '/api/discover':
        return local.scan()
      case '/api/monitor': {
        if (typeof b.key !== 'string' || !store.get(b.key)) break
        if (Object.hasOwn(b, 'frame')) {
          if (!Number.isSafeInteger(b.frame) || b.frame < 1) break
          return { frame: monitor.frame(b.key, b.frame) }
        }
        return { rows: monitor.read(b.key), ...monitor.visuals(b.key) }
      }
      case '/api/updates':
        if (b.confirmed !== true || !observer.canReadUpdates?.(b.key)) break
        return { updates: await observer.updates(b.key) }
      case '/api/theme':
        if (!['light', 'dark'].includes(b.theme)) break
        prefs.theme = b.theme
        save()
        return { ok: true }
      case '/api/preview':
        return setup.preview(
          b.provider,
          b.action,
          b.action === 'telemetry' && b.provider === 'gemini' ? await ensureCollector() : undefined
        )
      case '/api/apply': {
        if (b.confirmed !== true) break
        const result = setup.apply(b.id)
        const current = setup.describe()
        for (const x of current) if (!x.installed) controls.forget(x.provider)
        prefs.telemetry = current.some((x) => x.telemetry)
        if (!prefs.telemetry && collector) {
          collector.close()
          collector = null
        }
        save()
        hub.notify()
        return result
      }
      case '/api/probe':
        return { ok: await setup.probe(b.provider) }
      case '/api/observe': {
        if (b.confirmed !== true || typeof b.enabled !== 'boolean') break
        if (b.enabled && !executable('codex')) throw new Error('Codex CLI was not found.')
        prefs.observe = b.enabled
        prefs.observerScope = b.enabled ? observerScope : null
        save()
        if (prefs.observe) observer.start()
        else observer.stop()
        hub.notify()
        return status()
      }
      case '/api/customize': {
        if (
          typeof b.key !== 'string' ||
          !b.patch ||
          typeof b.patch !== 'object' ||
          !store.customize(b.key, b.patch)
        )
          throw new Error('Check the name, department, appearance and desk.')
        hub.notify()
        return { ok: true }
      }
      case '/api/retention': {
        if (b.confirmed !== true || !validDays(b.days)) break
        prefs.days = b.days
        save()
        const result = purge()
        hub.notify()
        return result
      }
      case '/api/action': {
        if (typeof b.key !== 'string') break
        return controls.act(store.get(b.key), b)
      }
    }
    throw new Error('Invalid request or missing confirmation.')
  }
  let origin
  const server = createServer({ requestTimeout: 10000, headersTimeout: 10000 }, async (req, res) => {
    const route = req.url
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', csp)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const fail = (code, message) => send(res, code, { error: message })
    try {
      if (
        'http://' + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        return fail(403, 'Local connections only.')
      if (req.method === 'GET' && !route.startsWith('/api/')) {
        const file = route === '/' ? 'index.html' : route.slice(1)
        const ext = file.split('.').pop()
        if (!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(file) || !Object.hasOwn(types, ext))
          return fail(404, 'Not found.')
        let bytes
        try {
          bytes = readFileSync(join(dist, file))
        } catch {
          return fail(404, 'Build the web client first.')
        }
        res.writeHead(200, { 'Content-Type': types[ext] })
        return res.end(bytes)
      }
      const bridge = route === '/bridge'
      if (req.headers.authorization !== 'Bearer ' + (bridge ? bridgeToken : auth))
        return fail(401, 'Reopen Sweatshop to connect.')
      if (req.method === 'GET') {
        if (route === '/api/events') return hub.subscribe(res)
        if (route === '/api/snapshot') return send(res, 200, snapshot())
        if (route === '/api/speech')
          return send(res, 200, { messages: speech.read((key) => store.get(key)?.name) })
        if (route === '/api/setup')
          return send(res, 200, { providers: setup.describe(), health: status() })
        if (route === '/api/analytics') return send(res, 200, store.analytics())
        return fail(404, 'Unknown resource.')
      }
      if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json')
        return fail(400, 'Expected a JSON request.')
      let b
      try {
        b = JSON.parse(await bytes(req, 24576))
      } catch {
        return fail(400, 'Invalid or oversized request.')
      }
      if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'Invalid request.')
      if (bridge) {
        if (providers.includes(b.probe)) return send(res, 200, { probe: b.probe })
        const event = sanitizeEvent(b.event)
        if (!event || !(HOOK_NAMES[event.provider].includes(event.kind) || event.kind === 'ToolFailed'))
          return fail(400, 'Unsupported event.')
        lastSeen[event.provider] = Date.now()
        const changed = hub.ingest(event)
        monitor.record(event, b.preview, 'hook')
        return send(res, 200, changed ? controls.received(event) : {})
      }
      return send(res, 200, await handlePost(route, b))
    } catch (error) {
      if (!res.headersSent && !res.destroyed)
        fail(
          400,
          error.code || error instanceof TypeError
            ? 'Operation failed. Check local settings.'
            : error.message
        )
    }
  })
  async function close() {
    if (closed) return
    closed = true
    local.stop()
    monitor.close()
    speech.close()
    clearInterval(maintenance)
    setup.clearEndpoint(bridgeToken)
    controls.close()
    hub.close()
    observer.stop()
    collector?.close()
    server.closeAllConnections()
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    store.close()
  }
  try {
    const actual = await listen(server, port)
    origin = 'http://127.0.0.1:' + actual
    setup.publish({ port: actual, token: bridgeToken })
    if (prefs.telemetry) await ensureCollector().catch(() => {})
    if (prefs.observe) observer.start()
    return { url: origin + '/#' + auth, origin, close }
  } catch (error) {
    await close()
    throw error
  }
}
