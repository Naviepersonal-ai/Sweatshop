// Exercise the installed CLI hooks in a disposable user profile. The model
// replies are synthetic localhost fixtures. Never use real credentials here.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { startServer } from '../server/index.mjs'
import { listen } from '../server/collector.mjs'
import { executable } from '../server/files.mjs'
import { _electron } from 'playwright-core'
import { strict as assert } from 'node:assert'

if (process.argv[2] && !['claude', 'gemini'].includes(process.argv[2]))
  throw new Error('Choose claude or gemini.')
const home = mkdtempSync(join(tmpdir(), 'agent-hq-clis-'))
const cwd = join(home, 'sandbox')
mkdirSync(cwd)
const dataDir = join(home, 'office')
const env = {
  HOME: home,
  USERPROFILE: home,
  PATH: process.env.PATH,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1',
  NO_COLOR: '1',
  CI: '1',
  HTTP_PROXY: 'http://127.0.0.1:1',
  HTTPS_PROXY: 'http://127.0.0.1:1',
  NO_PROXY: '127.0.0.1,localhost',
}
mkdirSync(join(home, '.gemini'))
writeFileSync(
  join(home, '.gemini', 'settings.json'),
  JSON.stringify({
    security: { auth: { selectedType: 'gemini-api-key' } },
    general: { enableAutoUpdate: false },
  })
)
const packaged = process.argv[3]
async function openDesktop() {
  const desktop = await _electron.launch({
    executablePath: resolve(packaged),
    args: [],
    env: { ...env, AGENT_HQ_HOME: dataDir, CODEX_HOME: join(home, '.codex') },
    timeout: 18000,
  })
  try {
    const page = await desktop.firstWindow({ timeout: 12000 })
    page.setDefaultTimeout(7500)
    await page.locator('#stream.on').waitFor()
    if (await page.locator('#sidebar').isHidden()) await page.keyboard.press('Tab')
    const origin = new URL(page.url()).origin
    const auth = await page.evaluate(() => sessionStorage.getItem('hq-session'))
    return { origin, url: origin + '/#' + auth, page, close: () => desktop.close() }
  } catch (error) {
    await desktop.close()
    throw error
  }
}
let app = packaged ? await openDesktop() : await startServer({ dataDir, home, env })
const call = async (path, body) => {
  const r = await fetch(app.origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + app.url.split('#')[1], 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error('Broker rejected ' + path)
  return r.json()
}
const sse = (records) =>
  records
    .map(({ type, ...obj }) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...obj }) + '\n\n')
    .join('')
const gemini = {
  candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }],
}
const anthropic = {
  id: 'msg_local_check',
  type: 'message',
  role: 'assistant',
  content: [],
  model: 'local',
  stop_reason: null,
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
}
const marker = 'hq-local-confirmed-input'
let calls = 0,
  found = false
const gateway = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) if (raw.length < 2 ** 22) raw += chunk
  if (
    req.method === 'POST' &&
    (/^\/v1\/messages(?:\?|$)/.test(req.url) ||
      /(?:streamGenerateContent|generateContent)/.test(req.url))
  ) {
    const input = JSON.parse(raw)
    const messages = input.messages || input.contents || []
    const hasText = (message, text) =>
      JSON.stringify(message.content || message.parts || '').includes(text)
    // Claude Code 2.1.358 places hook additionalContext in a separate system
    // message alongside the next user turn. It remains labelled as user input.
    const nextTurn = messages.some(
      (m) => m.role === 'user' && hasText(m, input.messages ? 'Reply OK again' : 'Reply OK')
    )
    if (
      nextTurn &&
      messages.some(
        (m) =>
          ['user', 'system'].includes(m.role) &&
          hasText(m, 'Message from the user via Sweatshop.') &&
          hasText(m, marker)
      )
    )
      found = true
    calls++
  }
  const stream = (text) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(text)
  }
  const json = (obj) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(obj))
  }
  if (req.url.includes('streamGenerateContent'))
    return stream('data: ' + JSON.stringify(gemini) + '\n\n')
  if (req.url.includes('generateContent')) return json(gemini)
  if (req.url.includes('/v1/messages')) {
    if (!/"stream"\s*:\s*true/.test(raw))
      return json({ ...anthropic, content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' })
    return stream(
      sse([
        { type: 'message_start', message: anthropic },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 1 },
        },
        { type: 'message_stop' },
      ])
    )
  }
  return json({})
})
const base = 'http://127.0.0.1:' + (await listen(gateway))
try {
  for (const provider of ['claude', 'gemini'].filter((x) => !process.argv[2] || x === process.argv[2])) {
    const target = resolve('.local/cli-checks/node_modules/.bin', provider)
    const bin = existsSync(target) ? target : executable(provider)
    if (!bin) throw new Error('Install ' + provider + ' first.')
    const expected = join(home, '.' + provider, 'settings.json')
    if (packaged) {
      const { page } = app
      await page.click('header [data-action=setup]')
      await page.click('[data-provider=' + provider + ']')
      await page.locator('[data-provider=' + provider + '].active').waitFor()
      await page.click('[data-config=install]')
      await page.locator('#apply').waitFor()
      const review = await page.innerText('#dialogBody pre')
      assert.equal(await page.locator('#dialogBody .callout strong').innerText(), expected)
      assert.ok(review.includes('ELECTRON_RUN_AS_NODE'))
      await page.click('#apply')
      await page.locator('dialog [role=status]').filter({ hasText: 'Changes saved' }).waitFor()
      await page.keyboard.press('Escape')
    } else {
      const plan = await call('preview', { provider, action: 'install' })
      assert.equal(plan.path, expected)
      await call('apply', { id: plan.id, confirmed: true })
    }
    const extras =
      provider === 'claude'
        ? { ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'localtest' }
        : { GOOGLE_GEMINI_BASE_URL: base, GEMINI_API_KEY: 'localtest' }
    const args =
      provider === 'claude'
        ? [
            '-p',
            '--verbose',
            '--input-format',
            'stream-json',
            '--output-format',
            'stream-json',
            '--tools',
            '',
            '--strict-mcp-config',
            '--setting-sources',
            'user',
          ]
        : ['--prompt', 'Reply OK']
    const proc = spawn(bin, args, {
      cwd,
      env: { ...env, ...extras },
      stdio: [provider === 'claude' ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      timeout: 20000,
    })
    const prompt = (content) =>
      JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'
    if (provider === 'claude') proc.stdin.write(prompt('Reply OK'))
    let done = false,
      queuedFor = null
    const exercise = (async () => {
      while (!done) {
        await delay(18)
        const worker = (await call('snapshot')).agents.find(
          (a) =>
            a.provider === provider &&
            a.id === a.session &&
            a.cap.send === 'hook' &&
            (provider !== 'claude' || a.history.some((e) => e.kind === 'Stop'))
        )
        if (worker) {
          const reply = await call('action', {
            key: worker.key,
            text: marker,
            via: 'hook',
            action: 'send',
            confirmed: true,
          })
          assert.equal(reply.state, 'queued')
          queuedFor = worker.key
          if (provider === 'claude') proc.stdin.end(prompt('Reply OK again'))
          return
        }
      }
    })().catch((e) => {
      proc.kill()
      return e
    })
    proc.stdout.resume()
    proc.stderr.resume()
    const [code, signal] = await once(proc, 'close')
    done = true
    const issue = await exercise
    if (issue) throw issue
    await delay(450)
    const agents = (await call('snapshot')).agents.filter((a) => a.provider === provider)
    const last = agents.find((a) => a.key === queuedFor)
    const kinds = (last || agents[0])?.history.map((h) => h.kind).reverse() || []
    console.log(provider, {
      code,
      signal,
      calls,
      kinds,
      queuedContextReceived: found,
      receipt: last?.cap.receipt?.state,
    })
    if (
      code !== 0 ||
      signal ||
      !last ||
      !found ||
      last.cap.receipt?.state !== 'relayed' ||
      !kinds.includes('SessionStart') ||
      !kinds.includes(provider === 'claude' ? 'UserPromptSubmit' : 'BeforeAgent') ||
      !calls ||
      (provider === 'claude' &&
        (kinds.filter((kind) => kind === 'Stop').length !== 2 || !kinds.includes('SessionEnd'))) ||
      !kinds.includes(provider === 'claude' ? 'Stop' : 'AfterAgent')
    ) {
      console.log(
        'Check incomplete',
        code === 55
          ? 'The CLI requires an explicit trust decision.'
          : 'Inspect CLI startup and hook configuration.'
      )
      process.exitCode = 1
    } else if (packaged) {
      const inspect = async () => {
        await app.page.click('[data-room="' + last.room + '"]')
        await app.page.click('.crew[data-worker="' + last.key + '"]')
        await app.page.locator('#facts').filter({ hasText: 'Session Start' }).waitFor()
        assert.equal(await app.page.locator('#facts code').first().innerText(), last.id)
      }
      await inspect()
      await app.close()
      app = await openDesktop()
      await inspect()
      const worker = (await call('snapshot')).agents.find((a) => a.key === last.key)
      assert.deepEqual(worker.history, last.history)
      assert.equal(worker.seat, last.seat)
      console.log('Packaged hook, renderer and cold restart verified.')
    }
    calls = 0
    found = false
  }
} finally {
  gateway.closeAllConnections()
  gateway.close()
  await app.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
