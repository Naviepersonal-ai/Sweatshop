import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanPreview, describeTool } from '../server/preview.mjs'

test('recognized command lines survive both the local and relay checks', () => {
  for (const [tool, input, expected] of [
    ['Bash', { command: 'npm test -- invoices.test.js' }, 'npm test -- invoices.test.js'],
    ['Bash', { command: 'git status --short' }, 'git status --short'],
    ['Bash', { command: 'npm run check && git status' }, 'npm run check && git status'],
    ['Bash', { command: 'KEY=HIDDEN npm test' }, 'npm test'],
    [
      'Bash',
      { command: 'cd "/Users/student/My App" && npm run build' },
      'cd "~/My App" && npm run build',
    ],
    ['exec', 'tools.exec_command({cmd:"ls -la"})', 'ls -la'],
    ['run_shell_command', { command: 'npm run build' }, 'npm run build'],
    [
      'exec_command',
      JSON.stringify({ cmd: 'node --test test/ledger.test.js' }),
      'node --test test/ledger.test.js',
    ],
    ['exec_command', { cmd: 'ls -la src' }, 'ls -la src'],
    ['exec', { code: "text(await tools.exec_command({cmd:'git status'}))" }, 'git status'],
    [
      'exec',
      'text((await tools.exec_command({cmd:`git diff --stat`,max_output_tokens:1})).output)',
      'git diff --stat',
    ],
    ['exec', 'const result = await tools.exec_command({"cmd": "npm run check"})', 'npm run check'],
  ]) {
    const text = describeTool(tool, input)
    assert.equal(text, expected)
    assert.equal(cleanPreview(text), text)
  }
})

test('file previews contain the action target only and conceal absolute home directories', () => {
  for (const [tool, input, expected] of [
    ['Read', { file_path: 'src/invoices.js' }, 'src/invoices.js'],
    [
      'Edit',
      { file_path: '/Users/student/Studio/ledger.js', old_string: 'HIDDEN', new_string: 'HIDDEN' },
      '~/Studio/ledger.js',
    ],
    ['Write', { file_path: 'src/index.ts', content: 'HIDDEN' }, 'src/index.ts'],
    ['NotebookEdit', { notebook_path: 'analysis.ipynb', new_source: 'HIDDEN' }, 'analysis.ipynb'],
    ['read_file', { file_path: 'docs/a.md' }, 'docs/a.md'],
    ['read_many_files', { paths: ['src/components/*.tsx', 'HIDDEN'] }, 'src/components/*.tsx'],
    [
      'write_file',
      { file_path: '/home/student/Studio/data.json', content: 'HIDDEN' },
      '~/Studio/data.json',
    ],
    ['Grep', { pattern: 'HIDDEN', path: 'src' }, './src'],
    ['glob', { pattern: '**/*.jsx' }, '**/*.jsx'],
    [
      'apply_patch',
      '*** Begin Patch\n*** Update File: src/api.js\n@@\n+HIDDEN\n*** End Patch',
      'src/api.js',
    ],
  ]) {
    const text = describeTool(tool, input)
    assert.equal(text, expected)
    assert.equal(cleanPreview(text), expected)
  }
})

test('opaque arguments, token formats, assignments, script bodies and nonliteral code are omitted', () => {
  const values = [
    'npm test --token HIDDEN',
    'npm test --api-key=HIDDEN',
    'curl -H "Authorization: Bearer HIDDEN" https://example.test',
    'git clone https://user:HIDDEN@example.test',
    'npm test PRIVATE_TEST_PAYLOAD',
    'npm test PASSWORD=HIDDEN',
    'npm test --password HIDDEN',
    'npm test ghp_HIDDEN',
    'npm test --prompt HIDDEN',
    'npm test -- --message HIDDEN',
    'npm test "HIDDEN"',
    'git commit -m HIDDEN',
    'git diff && echo HIDDEN',
    'cat /Users/HIDDEN/.env',
    'node -e "console.log(\'HIDDEN\')"',
    "python3 <<'PY'\nprint('HIDDEN')\nPY",
    'echo HIDDEN',
    'npm test $(echo HIDDEN)',
    'git diff \x1b[31mHIDDEN',
    'npm run build\nHIDDEN',
  ]
  for (const value of values) {
    for (const text of [cleanPreview(value), describeTool('Bash', { command: value })]) {
      assert.doesNotMatch(text ?? '', /HIDDEN|PRIVATE_TEST_PAYLOAD/)
      assert.equal(cleanPreview(text), text)
    }
  }
  for (const code of [
    "text('HIDDEN')",
    'text(await tools.exec_command({cmd:dynamic}))',
    'text(await tools.exec_command({cmd:"git diff" + dynamic}))',
    'text(await tools.exec_command({cmd:`git diff ${dynamic}`}))',
    '// await tools.exec_command({cmd:"git diff"})',
    'const unrelated = "tools.exec_command({cmd:dynamic})"',
  ])
    assert.equal(describeTool('exec', code), null)
})

test('unsupported, hostile and malformed inputs fail closed with bounded output', () => {
  for (const tool of ['Task', 'Agent', 'send_input', 'web_fetch', 'MCP', 'Tool', 'constructor']) {
    assert.equal(
      describeTool(tool, { cmd: 'npm test', description: 'HIDDEN', path: 'src/foo.js' }),
      null
    )
  }
  for (const value of [
    null,
    undefined,
    [],
    {},
    true,
    '',
    '\x00',
    'just private chat',
    'a'.repeat(100000),
  ]) {
    assert.equal(cleanPreview(value), null)
  }
  for (const path of [
    '/Users/one/.ssh/id_rsa',
    '/home/two/.env.local',
    './credentials.json',
    'src/index.ts\nHIDDEN',
    '<script>HIDDEN</script>',
    'abc\u202efile.js',
  ]) {
    assert.equal(describeTool('Read', { file_path: path }), null)
  }
  const long = describeTool('Bash', { command: 'git diff' + ' src/doc.ts'.repeat(100000) })
  assert.ok(long.endsWith('…') && long.length <= 350)
  assert.equal(cleanPreview(long), long)
})

test('previews keep numeric ranges, directory chains and safe first lines without inline bodies', () => {
  for (const [cmd, expected] of [
    ['cd project && npm run build', 'cd … && npm run build'],
    ["sed -n '20,33p' web/main.js", "sed -n '20,33p' web/main.js"],
    ["sed -n 's/PRIVATE/command/p' web/main.js", 'sed -n …'],
  ]) {
    const shown = describeTool('Bash', { command: cmd })
    assert.equal(shown, expected)
    assert.equal(cleanPreview(shown), shown)
  }
  assert.equal(
    describeTool('exec', 'text(await tools.exec_command({cmd:`git status\nprint PRIVATE`}))'),
    'git status …'
  )
})
