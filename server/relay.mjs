// Runs in the provider process environment. Never write the hook body to disk.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { request } from 'node:http'
import { normalizeHook } from './events.mjs'
import { annotate, annotation } from './monitor.mjs'

const [provider, probe] = process.argv.slice(2)
const allowed = {
  codex: ['PreToolUse', 'PostToolUse', 'UserPromptSubmit'],
  claude: ['PreToolUse', 'PostToolUse', 'UserPromptSubmit'],
  gemini: ['AfterTool', 'BeforeAgent'],
}
function contact({ port, token }, data) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/bridge',
        agent: false,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          if (text.length < 32768) text += chunk
        })
        res.on('error', reject)
        res.on('end', () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(text) : {})
          } catch {
            resolve({})
          }
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(650, () => req.destroy())
    req.end(JSON.stringify(data))
  })
}
async function run() {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  let buf = '',
    tooLarge = false
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    if (buf.length + chunk.length > 4 * 1024 * 1024) tooLarge = true
    if (!tooLarge) buf += chunk
  }
  if (tooLarge || !Object.hasOwn(allowed, provider)) return {}
  const endpoint = JSON.parse(readFileSync(join(dir, 'endpoint.json'), 'utf8'))
  if (probe === '--probe') return await contact(endpoint, { probe: provider })
  const payload = JSON.parse(buf)
  const event = normalizeHook(provider, payload)
  if (!event) return {}
  annotate(event, payload.tool_name, payload.tool_input, payload.tool_use_id)
  const reply = await contact(endpoint, { event, preview: annotation(event) })
  if (typeof reply.context === 'string' && allowed[provider].includes(event.kind)) {
    return { hookSpecificOutput: { hookEventName: event.kind, additionalContext: reply.context } }
  }
  return {}
}
// Absence of HQ or an unsupported event must never veto an operation.
try {
  console.log(JSON.stringify(await run()))
} catch {
  console.log('{}')
}
