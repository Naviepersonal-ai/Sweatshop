import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeTool, editPreview } from '../server/preview.mjs'

const path = 'src/total.ts'
const oldLine = '  return price'
const newLine = '  return price * count'
const before = 'function total(price, count) {'
const edit = {
  file_path: path,
  old_string: [before, oldLine, '}'].join('\n'),
  new_string: [before, newLine, '}'].join('\n'),
}
const patch = [
  '*** Begin Patch',
  '*** Update File: ' + path,
  '@@',
  ' ' + before,
  '-' + oldLine,
  '+' + newLine,
  ' }',
  '*** End Patch',
].join('\n')
const expected = {
  path,
  lines: [
    { type: 'context', text: before },
    { type: 'remove', text: oldLine },
    { type: 'add', text: newLine },
    { type: 'context', text: '}' },
  ],
  added: 1,
  removed: 1,
  truncated: false,
}

test('Claude and Gemini edits use only replacement fields with shared context', () => {
  for (const tool of ['Edit', 'replace']) {
    assert.deepEqual(editPreview(tool, { ...edit, description: 'ignored', prompt: 'ignored' }), expected)
    assert.deepEqual(editPreview(tool, JSON.stringify(edit)), expected)
    assert.equal(editPreview(tool, { ...edit, new_string: edit.old_string }), null)
    assert.equal(editPreview(tool, { ...edit, old_string: undefined }), null)
  }
  const multi = { file_path: path, edits: [{ old_string: 'ignored', new_string: 'ignored' }, edit] }
  assert.deepEqual(editPreview('MultiEdit', multi), { ...expected, truncated: true })
})

test('writes conceal home paths, normalize newlines and retain only the newest 60 lines', () => {
  const content = Array.from({ length: 100 }, (_, i) => 'print(' + i + ')\r\n').join('')
  for (const tool of ['Write', 'write_file']) {
    const preview = editPreview(tool, { file_path: '/Users/student/project/app.py', content })
    assert.equal(preview.path, '~/project/app.py')
    assert.equal(preview.lines.length, 60)
    assert.equal(preview.added, 100)
    assert.equal(preview.removed, 0)
    assert.equal(preview.truncated, true)
    assert.deepEqual(preview.lines[0], { type: 'add', text: 'print(40)' })
    assert.deepEqual(preview.lines.at(-1), { type: 'add', text: 'print(99)' })
  }
})

test('Codex patch and literal exec calls produce the same bounded source change', () => {
  for (const input of [patch, { patch }, { input: patch }, JSON.stringify({ patch })])
    assert.deepEqual(editPreview('apply_patch', input), expected)
  for (const input of [
    'text(await tools.apply_patch(`' + patch + '`))',
    'text(await tools.apply_patch(String.raw`' + patch + '`))',
    { code: '// @exec: {}\nconst result = await tools.apply_patch(' + JSON.stringify(patch) + ');' },
    { input: "await tools.apply_patch('" + patch.replaceAll('\n', '\\n') + "')" },
  ]) {
    assert.deepEqual(editPreview('exec', input), expected)
    assert.equal(describeTool('exec', input), path)
  }
  const image = 'image((await tools.view_image({path:"/home/student/work/preview.png"})).image_url)'
  assert.equal(describeTool('exec', image), '~/work/preview.png')
  assert.equal(editPreview('exec', image), null)
  assert.equal(describeTool('exec', image.replace('work', '.ssh')), null)
  assert.equal(describeTool('exec', 'tools.view_image({path: someVariable})'), null)
})

test('patch previews stay inside the final file and hunk and never include headers', () => {
  const prior = [
    '*** Add File: old.js',
    '+ignored()',
    '*** Update File: moved.ts',
    '*** Move to: ' + path,
    '@@',
    '+ignored()',
    '@@ ignored heading',
  ].join('\n')
  const newest = patch.replace('*** Update File: ' + path + '\n@@', prior)
  assert.deepEqual(editPreview('apply_patch', newest), { ...expected, truncated: true })
  const add = '*** Begin Patch\n*** Add File: new.js\n+start()\n*** End Patch'
  assert.deepEqual(editPreview('apply_patch', add).lines, [{ type: 'add', text: 'start()' }])
  assert.equal(editPreview('apply_patch', newest.replace('moved.ts', '.env')), null)
  assert.equal(editPreview('apply_patch', newest.replace(path, 'credentials.ts')), null)
})

test('line filtering checks removals, additions and context before exposing code', () => {
  const unsafe = [
    'const password = "canary"',
    'const API_KEY = "canary"',
    'const accessToken = "canary"',
    'const url = "https://user:canary@localhost"',
    'const value = "ghp_canary"',
    'const value = "sk-canary"',
    'const value = "sk_live_canary"',
    'const value = "canary' + 'a'.repeat(30) + '"',
    'const value = "canary' + 'a '.repeat(120) + '"',
    '// canary()',
    'const value = "\u202ecanary"',
    'canary prose with no source markup',
    'user: canary()',
  ]
  const rows = unsafe.map((text, i) => ['+', '-', ' '][i % 3] + text)
  const change = editPreview('apply_patch', patch.replace('@@', '@@\n' + rows.join('\n')))
  assert.doesNotMatch(JSON.stringify(change), /canary/)
  assert.ok(change.truncated && change.lines.every((line) => line.text.length <= 200))
  assert.ok(change.lines.some((line) => line.text === '[redacted]'))
  assert.deepEqual(change.lines.slice(-4), expected.lines)
  for (const content of [
    'const password =\n  "canary()";\nstart()',
    'const pwd = `\ncanary()\n`\nstart()',
    '-----BEGIN PRIVATE KEY-----\ncanary()\n-----END PRIVATE KEY-----',
  ])
    assert.equal(editPreview('Write', { file_path: path, content }), null)
})

test('documents, sensitive paths, malformed edits and unsupported tools never become previews', () => {
  for (const file_path of [
    'README.md',
    'notes.txt',
    'data.json',
    'history.js',
    'chat.ts',
    'prompts.py',
    '.env.ts',
    'credentials.go',
    'private/key.js',
    '.ssh/config.ts',
    'src/a\nb.ts',
    '../outside.js',
    'src/*.ts',
  ]) {
    assert.equal(editPreview('Edit', { ...edit, file_path }), null)
    assert.equal(editPreview('apply_patch', patch.replace(path, file_path)), null)
  }
  for (const tool of ['Read', 'Bash', 'exec_command', 'Agent', 'send_input', 'MCP', 'constructor'])
    assert.equal(editPreview(tool, { ...edit, patch, command: patch, output: patch }), null)
  for (const bad of [
    null,
    undefined,
    {},
    [],
    'not a patch',
    patch.slice(0, -1),
    patch.replace('@@', 'ignored'),
  ])
    assert.equal(editPreview('apply_patch', bad), null)
  assert.equal(editPreview('Write', { file_path: path, content: 'Just some free form text' }), null)
  assert.equal(editPreview('Write', { file_path: path, content: 'call()\n'.repeat(100000) }), null)
})

test('exec never follows dynamic expressions or unrelated snippets', () => {
  const literal = '`' + patch + '`'
  for (const code of [
    'tools.apply_patch(dynamic)',
    'tools.apply_patch(' + literal + ' + dynamic)',
    'tools.apply_patch(' + literal.replace(newLine, '${dynamic()}') + ')',
    'tools.apply_patch(' + literal.replace(newLine, '\\x20call()') + ')',
    'tools.apply_patch(' + literal + '); other()',
    '// tools.apply_patch(' + literal + ')',
    'report("tools.apply_patch(' + literal + ')")',
    'tools.exec_command({cmd:' + literal + '})',
  ]) {
    assert.equal(editPreview('exec', code), null)
    assert.equal(describeTool('exec', code), null)
  }
})
