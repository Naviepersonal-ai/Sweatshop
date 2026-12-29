// Also runs in the standalone hook relay. Reduce inputs immediately and never
// interpret shell or JavaScript, open a file or inspect a tool's output.
const shells = new Set([
  'Bash',
  'PowerShell',
  'exec_command',
  'shell',
  'shell_command',
  'run_shell_command',
])
const fileTools = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Glob',
  'Grep',
  'LS',
  'view_image',
  'read_file',
  'read_many_files',
  'write_file',
  'edit_file',
  'replace',
  'list_directory',
  'glob',
  'search_file_content',
  'grep_search',
])
const programs = new Set(
  (
    'git npm npx pnpm yarn bun bunx node deno tsc eslint prettier jest vitest playwright vite next ' +
    'python python3 pip pip3 pytest uv poetry ruff cargo rustc go make cmake gradle mvn java javac ' +
    'dotnet swift xcodebuild ruby bundle rspec docker ls pwd cd find cat head tail wc stat file du ' +
    'grep rg sed awk diff sort uniq tree mkdir touch cp mv rm git-lfs which uname date ' +
    'test shasum sha256sum stat file realpath dirname basename git-clang-format ' +
    'ruff mypy tox black isort flake8 python3.11 python3.12 python3.13 python3.14 pipenv ' +
    'flutter dart kotlin kotlinc gh cmake ctest ninja javac java clang gcc rustfmt swiftlint tsc vue-tsc'
  ).split(' ')
)
const words = new Set(
  (
    'status diff log show branch switch checkout clone pull fetch push commit restore add stash ' +
    'ls-files rev-parse HEAD main master origin version help ci install uninstall update list audit ' +
    'run run-script start dev test tests check lint format typecheck build compile clean watch preview ' +
    'package smoke qa unit integration e2e generate init deploy cache config get set exec runserver ' +
    'all coverage unittest discover test:unit test:integration -- src lib dist web server docs scripts ' +
    'format:check type-check test:e2e lint:fix format:fix test:ci test:watch test:coverage ' +
    'test:types check:types test:all clean build:dev build:prod test:run test:browser test:server ' +
    'test:client verify test:smoke test:api check:all qa:live qa:monitor clippy fmt vet mod env'
  ).split(' ')
)
const sensitive =
  /passw|passphrase|secret|credential|token|bearer|authorization|cookie|private[-_]?key|api[-_]?key|access[-_]?key|prompt|login|\.env\b|\.ssh\b|\.npmrc|\.netrc|id_rsa|\.pem\b|gh[pousr]_|github_pat_|\bsk-|xox[baprs]-|AIza|AKIA|eyJ[\w-]+\.|[a-z0-9_-]{30,}/i
const pathChars = /^[\p{L}\p{M}\p{N}._+\-~/* ]+$/u
const hidden = '…'
const limit = 350

function pathPreview(value) {
  if (typeof value !== 'string' || value.length > 4096 || !value || sensitive.test(value)) return null
  const path = value
    .replaceAll('\\', '/')
    .replace(/^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+(?=\/|$)/i, '~')
  if (!pathChars.test(path) || path !== path.trim() || path.length > limit) return null
  // Standalone paths must be distinguishable from free-form text at the bridge.
  if (path.includes(' ') && !/^(?:~?\/|\.{1,2}\/|[\w.-]+\/)/.test(path)) return null
  return path
}

const pathLike = (value) =>
  /^(?:~$|~?\/|\.{1,2}$|[\w.*-]+\/)|\.[a-z0-9]{1,10}$|^(?:Makefile|Dockerfile|LICENSE|README)$/i.test(
    value
  )

// Keep recognized command parts only. At the first opaque value, omit the
// entire remainder, including possible nested code, redirects and credentials.
function commandPreview(source) {
  // A leading environment assignment is omitted in full, including its value.
  let line = source
    .trimStart()
    .replace(
      /^(?:export[ \t]+)?[A-Z_][A-Z_0-9]*=(?:"[\w.\-/$: ]*"|'[\w.\-/$: ]*'|[\w.\-/$:]+)(?:;[ \t]*|[ \t]+)/,
      ''
    )
  // Keep the program after a plain directory change even if the directory
  // itself is opaque. Do not try to interpret expansions or substitutions.
  if (line.startsWith('cd ')) {
    const move = /^cd[ \t]+("[^"$\\\r\n`]+"|'[^'\r\n]+'|[\w./~…-]+)[ \t]*(&&|;)[ \t]*/u.exec(line)
    if (move) {
      const folder = move[1].replace(/^["']|["']$/g, '')
      if (!pathLike(folder) || !pathPreview(folder))
        line = 'cd … ' + move[2] + ' ' + line.slice(move[0].length)
    }
  }
  const first =
    /^(?:\/(?:usr\/)?(?:local\/)?bin\/|\.\/node_modules\/\.bin\/)?([a-z][\w.-]*)(?=\s|$|[;&|<>])/.exec(
      line
    )
  if (!first || !programs.has(first[1])) return null
  const args = [first[0]]
  let program = first[1]
  let range = false
  const token = /[ \t]+([^\s;<>|&"'$`\\]+)/y
  let i = first[0].length
  while (i < line.length && i < limit) {
    token.lastIndex = i
    // Numeric line ranges are useful in a terminal. Omit other sed programs.
    const lines =
      program === 'sed' && /^[ \t]+(['"])(?:\d{1,7}(?:,\d{1,7})?p;?){1,12}\1(?=\s|$)/.exec(line.slice(i))
    if (lines) {
      if (args.join(' ').length + lines[0].length + 2 > limit) break
      range = true
      args.push(lines[0].trim())
      i += lines[0].length
      continue
    }
    // Scripts and search patterns can look like paths. Only a numeric sed
    // range makes the following operands safe to treat as ordinary filenames.
    if (
      ((program === 'sed' && !range) || ['awk', 'grep', 'rg'].includes(program)) &&
      !/^[ \t]+--?[a-zA-Z-]+(?=\s|$)/.test(line.slice(i))
    )
      break
    const match = token.exec(line)
    if (!match) {
      const quoted = /^[ \t]+(["'])([^"'\\\r\n]{1,250})\1(?=\s|$|[;&|<>])/.exec(line.slice(i))
      if (quoted) {
        const path = pathLike(quoted[2]) && pathPreview(quoted[2])
        if (!path || args.join(' ').length + path.length + 5 > limit) break
        args.push(quoted[1] + path + quoted[1])
        i += quoted[0].length
        continue
      }
      const chain = /^[ \t]*(&&|\|\||;|\|)[ \t]*([a-z][\w.-]*)(?=\s|$|[;&|<>])/.exec(line.slice(i))
      if (
        !chain ||
        !programs.has(chain[2]) ||
        args.join(' ').length + chain[1].length + chain[2].length + 4 > limit
      )
        break
      program = chain[2]
      range = false
      args.push(chain[1], program)
      i += chain[0].length
      continue
    }
    const value = match[1]
    if (value === hidden && program === 'cd' && args.length === 1) {
      args.push(hidden)
      i = token.lastIndex
      continue
    }
    if (value.length > 128 || sensitive.test(value)) break
    if (/^-[^-]/.test(value) && (value.length > 5 || /^-(?:c|e|p|m|x|u|H|d|F|S|i).+/.test(value))) break
    if (
      /^-(?:c|e|p|u|H|d|F|S)$|^--(?:eval|exec|data|header|user|message|command|input|env|config|key|auth)$/i.test(
        value
      )
    )
      break
    if (value === '-m' && !/^python/.test(program)) break
    if (!words.has(value) && !programs.has(value) && !/^--?[a-zA-Z][a-zA-Z-]*$|^\d{1,6}$/.test(value)) {
      if (!pathLike(value) || !pathPreview(value)) break
    }
    const shown = pathLike(value) ? pathPreview(value) : value
    if (!shown || args.join(' ').length + shown.length + 3 > limit) break
    args.push(shown)
    i = token.lastIndex
  }
  if (line.slice(i).trim()) args.push(hidden)
  return args.join(' ')
}

/** Validate again on receipt. No free-form descriptions, scripts or prompts. */
export function cleanPreview(text) {
  if (typeof text !== 'string' || text.length > 8192 || !text) return null
  const command = commandPreview(text)
  if (command) return command
  return pathLike(text) ? pathPreview(text) : null
}

function commandLiteral(code) {
  if (typeof code !== 'string') return null
  const source = code
    .slice(0, 4096)
    .trimStart()
    .replace(/^\/\/ @exec:[^\n]*\n\s*/, '')
  // Only direct calls and the common text(await ...) wrapper are eligible.
  // Never evaluate or interpolate variables, escapes, template expressions or concatenation.
  const match =
    /^(?:(?:const|let|var)\s+\w+\s*=\s*|text\s*\(\s*\(?\s*)?(?:await\s+)?tools\.exec_command\s*\(\s*\{\s*(?:cmd|"cmd"|'cmd')\s*:\s*(["'`])/.exec(
      source
    )
  if (!match) return null
  const start = match[0].length
  const end = source.indexOf(match[1], start)
  if (end < 0 || !/^\s*[,}]/.test(source.slice(end + 1))) return null
  const literal = source.slice(start, end)
  if (match[1] === '`' && /[\r\n]/.test(literal)) {
    const firstLine = literal.split(/[\r\n]/, 1)[0]
    if (!firstLine.trim() || firstLine.includes('${') || firstLine.includes('\\')) return null
    return firstLine + ' …'
  }
  if (/[\\\r\n]/.test(literal) || (match[1] === '`' && literal.includes('${'))) return null
  return literal
}

const maxEditSize = 256 * 1024

// Accept one direct file call only. Quoted patch literals can contain escaped
// newlines. Reject expressions, extra statements and unfamiliar escapes.
function execFile(input) {
  const code = typeof input === 'string' ? input : (input.code ?? input.input)
  if (typeof code !== 'string' || code.length > maxEditSize) return null
  const source = code.trim().replace(/^\/\/ @exec:[^\n]*\n\s*/, '')
  const call =
    /^(?:(?:const|let|var)\s+\w+\s*=\s*|(image|text)\s*\(\s*(\(\s*)?)?(?:await\s+)?tools\.(apply_patch|view_image)\s*\(\s*/.exec(
      source
    )
  if (!call) return null
  const [, wrapper, group, tool] = call
  let value = source.slice(call[0].length).replace(/;$/, '').trimEnd()
  if (wrapper) {
    if (!value.endsWith(')')) return null
    value = value.slice(0, -1).trimEnd()
    if (tool === 'view_image') value = value.replace(/\.image_url$/, '').trimEnd()
    if (group) {
      if (!value.endsWith(')')) return null
      value = value.slice(0, -1).trimEnd()
    }
  }
  if (!value.endsWith(')')) return null
  value = value.slice(0, -1).trimEnd()
  if (tool === 'view_image') {
    const path = /^\{\s*(?:path|"path"|'path')\s*:\s*(["'`])([^"'`\\\r\n]+)\1\s*(?:,\s*)?\}$/.exec(
      value
    )?.[2]
    return path && !path.includes('${') ? { tool, input: { path } } : null
  }
  const raw = value.startsWith('String.raw`')
  if (raw) value = value.slice('String.raw'.length)
  const quote = value[0]
  if (!['"', "'", '`'].includes(quote) || value.at(-1) !== quote) return null
  let patch = ''
  let start = 1
  for (let i = 1; i < value.length - 1; i++) {
    const char = value[i]
    if (char === '\\') {
      const escape = value[++i]
      if (i === value.length - 1) return null
      if (raw) continue
      if (!'nrt\\"\'`$'.includes(escape)) return null
      patch += value.slice(start, i - 1)
      patch += { n: '\n', r: '\r', t: '\t' }[escape] ?? escape
      start = i + 1
    } else if (char === quote || (quote === '`' ? value.startsWith('${', i) : /[\r\n]/.test(char)))
      return null
  }
  return { tool, input: patch + value.slice(start, -1) }
}

function toolInput(input, size) {
  if (typeof input === 'string' && input.length < size && input.trimStart().startsWith('{')) {
    try {
      return JSON.parse(input)
    } catch {
      return null
    }
  }
  return input
}

export function describeTool(tool, input) {
  if (typeof tool !== 'string') return null
  input = toolInput(input, 32768)
  if (input == null) return null
  if (tool === 'exec') {
    const file = execFile(input)
    if (file) return describeTool(file.tool, file.input)
  }
  if (shells.has(tool) || tool === 'exec') {
    const command =
      tool === 'exec'
        ? commandLiteral(typeof input === 'string' ? input : (input.code ?? input.input))
        : typeof input === 'string'
          ? input
          : (input.command ?? input.cmd)
    if (typeof command !== 'string') return null
    const preview = commandPreview(command.slice(0, 4096))
    return preview && cleanPreview(preview)
  }
  let path
  if (tool === 'apply_patch') {
    const text = typeof input === 'string' ? input : (input.patch ?? input.input)
    if (typeof text !== 'string') return null
    path = /^\*\*\* Begin Patch\r?\n\*\*\* (?:Update|Add|Delete) File: ([^\r\n]+)/.exec(
      text.slice(0, 4096)
    )?.[1]
  } else if (fileTools.has(tool)) {
    path =
      input.file_path ??
      input.filePath ??
      input.notebook_path ??
      input.path ??
      input.absolute_path ??
      input.dir_path ??
      input.directory ??
      (Array.isArray(input.paths) ? input.paths[0] : null)
    if (!path && (tool === 'Glob' || tool === 'glob')) path = input.pattern
  }
  const value = pathPreview(path)
  return value && cleanPreview(pathLike(value) ? value : './' + value)
}

// Source edits are only for the selected desk. Never fall back to descriptions,
// tool results, shell commands, documents or arbitrary file contents.
const editTools = new Set(['Edit', 'Write', 'MultiEdit', 'replace', 'write_file', 'apply_patch', 'exec'])
const sourceFile =
  /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|s?css|sass|less|pyw?|pyi|rb|rs|go|swift|kt|kts|java|scala|c|[ch]pp|h|cc|cs|m|mm|dart|lua|php|sql|sh|bash|zsh|ps1|r|exs?|zig|gd|glsl|wgsl)$/i
const privateFile =
  /\*|(?:^|\/)\.(?!\/)|auth|private|(?:^|[._/ -])(?:keys?|config|settings|env|chats?|transcripts?|messages?|history|sessions?|passwd|vault|certs?)(?:[._/ -]|$)/i
const privateLine =
  /auth|private|(?:access|account|session)[_ -]?id|(?:session|signing|client|encryption)[_ -]?key|(?:^|[\W_])(?:pwd|pass|passwd|passcode|key|dsn|otp|pin|jwt|chat|messages?|assistant|instructions?)(?:$|[\W_])|(?:system|user|developer)\s*:|(?:sk|pk|rk)_(?:live|test)_|ASIA[A-Z0-9]{16}|-----BEGIN /i
const opaqueLine =
  /[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]|:\/\/|[\\/]Users[\\/]|[\\/]home[\\/]|[\w.+-]+@[\w.-]+\.|[a-z0-9+/_=-]{24,}/iu

function sourcePath(name) {
  const path = pathPreview(name)
  return path && sourceFile.test(path) && !privateFile.test(path) ? path : null
}

function oneEdit(path, rows, truncated, replacement = false) {
  let added = 0
  let removed = 0
  let last = -1
  for (const [i, line] of rows.entries()) {
    // A secret continued on another line cannot safely be hidden line by line.
    if (
      /(?:-----BEGIN |[=:([{+\\]\s*$|[=:]\s*(?:['"`]|"{3}|'{3})\s*$)/.test(line) &&
      (line.length > 201 || sensitive.test(line) || privateLine.test(line))
    )
      return null
    if (line[0] === '+') added++
    else if (line[0] === '-') removed++
    else if (line[0] === ' ') continue
    else return null
    last = i
  }
  if (last < 0) return null
  // Leave room for a change even when the patch ends in a long context block.
  const end = Math.min(last + 4, rows.length)
  truncated ||= end < rows.length || end > 60
  const lines = []
  let visible = false
  for (const line of rows.slice(Math.max(0, end - 60), end)) {
    const type = line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : 'context'
    let text = line.slice(1)
    if (
      text.length > 200 ||
      sensitive.test(text) ||
      privateLine.test(text) ||
      opaqueLine.test(text) ||
      /\/\/|\/\*|<!--|^\s*(?:#|\* )/.test(text) ||
      (text.trim() &&
        !/[=(){}[\]<>]|^\s*(?:import|export|return|from|throw|yield)\b/.test(text) &&
        !(replacement && /^\s*[\w$.-]+\s*$/.test(text)))
    ) {
      text = '[redacted]'
      truncated = true
    } else if (type !== 'context' && text.trim()) visible = true
    // Detach short strings so the feed cannot retain a large input by slicing it.
    lines.push({ type, text: Buffer.from(text).toString() })
  }
  return visible ? { path: Buffer.from(path).toString(), lines, added, removed, truncated } : null
}

function patchEdit(patch) {
  if (typeof patch !== 'string' || patch.length > maxEditSize) return null
  const rows = patch.trimEnd().split(/\r?\n/)
  if (rows[0] !== '*** Begin Patch' || rows.pop() !== '*** End Patch') return null
  const file = rows.findLastIndex((row) => /^\*\*\* (?:Update|Add|Delete) File: /.test(row))
  const header = /^\*\*\* (Update|Add) File: (.+)$/.exec(rows[file])
  if (!header) return null
  let path = sourcePath(header[2])
  if (!path) return null
  let start = file + 1
  if (rows[start]?.startsWith('*** Move to: ')) {
    path = sourcePath(rows[start++].slice('*** Move to: '.length))
    if (!path) return null
  }
  if (rows.at(-1) === '*** End of File') rows.pop()
  const hunk = rows.findLastIndex((row) => /^@@(?: |$)/.test(row))
  const changes = rows.slice(Math.max(start, hunk + 1))
  if (header[1] === 'Add' && changes.some((row) => row[0] !== '+')) return null
  return oneEdit(path, changes, file > 1 || hunk > start)
}

/** Reduce just the final hunk of a recognized source edit. No file reads. */
export function editPreview(tool, input) {
  if (!editTools.has(tool)) return null
  input = toolInput(input, maxEditSize)
  if (input == null) return null
  if (tool === 'exec') {
    const file = execFile(input)
    return file?.tool === 'apply_patch' ? patchEdit(file.input) : null
  }
  if (tool === 'apply_patch')
    return patchEdit(typeof input === 'string' ? input : (input.patch ?? input.input))

  const path = sourcePath(input.file_path ?? input.filePath ?? input.path ?? input.absolute_path)
  if (!path) return null
  const multi = tool === 'MultiEdit'
  if (multi && !Array.isArray(input.edits)) return null
  const edit = multi ? input.edits.at(-1) : input
  const write = tool === 'Write' || tool === 'write_file'
  const oldText = write ? '' : (edit?.old_string ?? edit?.oldString)
  const newText = write ? input.content : (edit?.new_string ?? edit?.newString)
  if (
    typeof oldText !== 'string' ||
    typeof newText !== 'string' ||
    oldText.length + newText.length > maxEditSize ||
    oldText === newText
  )
    return null
  const before = oldText ? oldText.replace(/\r?\n$/, '').split(/\r?\n/) : []
  const after = newText ? newText.replace(/\r?\n$/, '').split(/\r?\n/) : []
  let first = 0
  while (first < before.length && before[first] === after[first]) first++
  let a = before.length
  let b = after.length
  while (a > first && b > first && before[a - 1] === after[b - 1]) {
    a--
    b--
  }
  return oneEdit(
    path,
    [
      ...before.slice(Math.max(0, first - 3), first).map((line) => ' ' + line),
      ...before.slice(first, a).map((line) => '-' + line),
      ...after.slice(first, b).map((line) => '+' + line),
      ...after.slice(b, b + 3).map((line) => ' ' + line),
    ],
    (multi && input.edits.length > 1) || first > 3 || b + 3 < after.length,
    !write
  )
}
