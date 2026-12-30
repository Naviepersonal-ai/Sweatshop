import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { crc32 } from 'node:zlib'
import { icon } from '../desktop/icon.cjs'
import { createClaudeScanner } from '../server/live-claude.mjs'
import { createCodexScanner } from '../server/live-codex.mjs'
import { createGeminiScanner } from '../server/live-gemini.mjs'
import { annotation, MonitorFeed } from '../server/monitor.mjs'
import { claudeImage, codexImage, geminiImage } from '../server/tool-images.mjs'

const png = icon(24).toString('base64')
const pngURL = 'data:image/png;base64,' + png
const webp = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
const webpURL = 'data:image/webp;base64,' + webp
const stamp = (age) => new Date(Date.now() - age).toISOString()

function fixture(t, create, key, ...parts) {
  const home = mkdtempSync(join(tmpdir(), 'office-tool-images-'))
  const file = join(home, ...parts)
  mkdirSync(dirname(file), { recursive: true })
  const scan = create({ home, env: {} })
  const feed = new MonitorFeed()
  t.after(() => {
    feed.close()
    rmSync(home, { recursive: true, force: true })
  })
  return {
    append: (record) => appendFileSync(file, JSON.stringify(record) + '\n'),
    async images() {
      const events = await scan()
      for (const event of events) feed.record(event, annotation(event))
      const { items } = feed.visuals(key)
      const metadata = JSON.stringify([events, events.map(annotation), feed.read(key), items])
      assert.ok(!metadata.includes(png) && !metadata.includes(webp))
      return items.filter((item) => item.type === 'image').map((item) => feed.frame(key, item.id).image)
    },
  }
}

test('Claude pairs image results across scans and excludes prompts, attachments, failures and orphans', async (t) => {
  const { append, images } = fixture(
    t,
    createClaudeScanner,
    'claude:room:room',
    '.claude',
    'projects',
    'office',
    'room.jsonl'
  )
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }
  const row = (type, age, ...content) =>
    append({ type, sessionId: 'room', timestamp: stamp(age), message: { content } })
  const start = (id) => ({ type: 'tool_use', name: 'Read', id, input: { image } })
  const end = (tool_use_id, content = [image]) => ({ type: 'tool_result', tool_use_id, content })
  row('user', 5000, image)
  row('assistant', 4000, image, start('good'), start('failed'), start('text'))
  row('user', 3000, image, end('other'), { ...end('failed'), is_error: true }, end('text', pngURL))
  assert.deepEqual(await images(), [])
  // Cross the old two MiB reverse-line boundary.
  row('user', 2000, end('good', [{ type: 'text', text: 'x'.repeat(2_200_000) }, image]))
  assert.deepEqual(await images(), [pngURL])
  row('user', 1000, end('good'))
  assert.deepEqual(await images(), [pngURL])
})

test('a Claude workflow worker captures only the matched tool’s last valid MCP image', async (t) => {
  const { append, images } = fixture(
    t,
    createClaudeScanner,
    'claude:room:child',
    '.claude',
    'projects',
    'office',
    'room',
    'subagents',
    'workflows',
    'pass',
    'agent-child.jsonl'
  )
  const block = { type: 'image', mimeType: 'image/png', data: png }
  const row = (type, age, content) =>
    append({
      type,
      sessionId: 'room',
      agentId: 'child',
      timestamp: stamp(age),
      message: { content },
    })
  row('assistant', 5000, [{ type: 'tool_use', name: 'Read', id: 'read', input: {} }])
  row('user', 4000, [block, { type: 'tool_result', tool_use_id: 'sibling', content: [block] }])
  assert.deepEqual(await images(), [])
  row('user', 3000, [
    {
      type: 'tool_result',
      tool_use_id: 'read',
      content: [
        block,
        { type: 'image', mime_type: 'image/webp', data: webp },
        { ...block, type: 'text' },
      ],
    },
  ])
  assert.deepEqual(await images(), [webpURL])
  assert.equal(claudeImage({ ...block, source: { type: 'url', url: 'file:///unrelated' } }), undefined)
})

test('adapter image envelopes keep the same inline-only and result identity boundaries', () => {
  const nested = (url) => ({ type: 'image_url', image_url: { url } })
  assert.equal(codexImage(nested(pngURL)), pngURL)
  assert.equal(codexImage(nested('https://example.invalid/image.png')), undefined)
  assert.equal(codexImage(nested('file:///private/shot.png')), undefined)
  assert.equal(codexImage(nested('data:image/jpeg;base64,' + png)), undefined)
  const blob = { inline_data: { mime_type: 'image/png', data: png } }
  const response = { id: 'shot', name: 'read_file', parts: [blob] }
  const call = (...result) => geminiImage({ id: 'shot', name: 'read_file', result })
  assert.equal(call({ function_response: response }), pngURL)
  assert.equal(call({ type: 'image', mimeType: 'image/webp', data: webp }), webpURL)
  assert.equal(call({ function_response: { ...response, id: 'other' } }, blob), undefined)
  assert.equal(call({ function_response: { ...response, name: 'other' } }, blob), undefined)
  assert.equal(call({ functionResponse: response, function_response: response }, blob), undefined)
  assert.equal(call({ file_data: { file_uri: pngURL } }), undefined)
})

test('Codex takes the last inline image only from a matching function or custom tool output', async (t) => {
  const { append, images } = fixture(
    t,
    createCodexScanner,
    'codex:session:session',
    '.codex',
    'sessions',
    'rollout-office.jsonl'
  )
  append({ type: 'session_meta', timestamp: stamp(7000), payload: { id: 'session' } })
  const item = (age, payload) => append({ type: 'response_item', timestamp: stamp(age), payload })
  const image = { type: 'input_image', image_url: pngURL }
  for (const role of ['user', 'assistant']) item(6000, { type: 'message', role, content: [image] })
  item(5000, { type: 'function_call', name: 'view_image', call_id: 'a', arguments: { image } })
  item(4900, { type: 'custom_tool_call', name: 'exec', call_id: 'b', input: pngURL })
  item(4800, { type: 'custom_tool_call_output', call_id: 'unknown', output: [image] })
  item(4700, { type: 'custom_tool_call_output', call_id: 'a', output: [image] })
  assert.deepEqual(await images(), [])
  item(4000, { type: 'function_call_output', call_id: 'a', output: [image] })
  item(3000, {
    type: 'custom_tool_call_output',
    call_id: 'b',
    output: [image, { type: 'image', image: webpURL }, { type: 'input_text', text: pngURL }],
  })
  item(2000, { type: 'function_call_output', call_id: 'a', output: [{ image: webpURL }] })
  assert.deepEqual(await images(), [pngURL, webpURL])
  assert.deepEqual(await images(), [pngURL, webpURL])
})

test('Gemini only accepts successful calls with IDs and matching nested function responses', async (t) => {
  const { append, images } = fixture(
    t,
    createGeminiScanner,
    'gemini:demo:demo',
    '.gemini',
    'tmp',
    'project',
    'chats',
    'session-live.jsonl'
  )
  append({ sessionId: 'demo', startTime: stamp(6000) })
  const part = { inlineData: { mimeType: 'image/png', data: png } }
  const call = (id, status, result = [part]) => ({
    id,
    name: 'read_file',
    status,
    args: { image: part },
    result,
  })
  const row = (type, age, ...toolCalls) =>
    append({ type, timestamp: stamp(age), content: [part], toolCalls })
  row('user', 5000, call('ignore', 'success'))
  row(
    'gemini',
    4000,
    call('pending', 'executing'),
    call('error', 'error'),
    call('', 'success'),
    call('bad', 'success', [{ functionResponse: { id: 'different', parts: [part] } }, part])
  )
  assert.deepEqual(await images(), [])
  row('gemini', 3000, call('pending', 'success', [{ text: 'x'.repeat(1_200_000) }, part]))
  row(
    'gemini',
    2000,
    call('second', 'success', [
      {
        functionResponse: {
          id: 'second',
          name: 'read_file',
          parts: [{ inlineData: { mimeType: 'image/webp', data: webp } }],
        },
      },
    ])
  )
  assert.deepEqual(await images(), [pngURL, webpURL])
  assert.deepEqual(await images(), [pngURL, webpURL])
})

test('only bounded, canonical raster data survives validation, never a file, text excerpt or URL', () => {
  assert.equal(codexImage(pngURL), pngURL)
  assert.equal(codexImage({ type: 'image', data: png, mimeType: 'image/png' }), pngURL)
  assert.equal(codexImage({ image_url: webpURL }), webpURL)
  const asURL = (format, bytes) => 'data:image/' + format + ';base64,' + bytes.toString('base64')
  const tooWide = icon(32)
  tooWide.writeUInt32BE(8193, 16)
  tooWide.writeUInt32BE(crc32(tooWide.subarray(12, 29)), 29)
  const largeWebp = Buffer.from(webp, 'base64')
  largeWebp.writeUInt16LE(5000, 26)
  largeWebp.writeUInt16LE(5000, 28)
  // A minimal SOF/SOS header exercises pre-decode bounds without a native decoder.
  const frame = Buffer.from('ffd8ffc0000b080100010001011100ffda0008010100003f0000ffd9', 'hex')
  const jpeg = asURL('jpeg', frame)
  assert.equal(codexImage(jpeg), jpeg)
  frame.writeUInt16BE(9000, 7)
  for (const value of [
    'https://example.invalid/photo.png',
    'file:///private/screen.jpg',
    'data:image/svg+xml;base64,' + png,
    'data:image/jpeg;base64,' + png,
    'data:image/png;base64,' + 'A'.repeat(2_800_000),
    'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64'),
    'result: ' + pngURL,
    pngURL + ' \n  ',
    pngURL.slice(0, -4),
    asURL('png', tooWide),
    asURL('webp', largeWebp),
    asURL('jpeg', frame),
    { type: 'input_text', image: pngURL },
    { type: 'input_image', file_id: pngURL },
    { content: [{ type: 'image', image: pngURL }] },
    { output: pngURL },
    null,
  ])
    assert.equal(codexImage(value), undefined)
})
