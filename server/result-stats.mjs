// Reduce recognized terminal output to explicit numbers only. Input is limited
// to a tool result, never a prompt, argument or provider display description.
const limit = 256 * 1024
const maxCount = 1_000_000
const maxMs = 86_400_000
const bounded = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max
const text = (value) => typeof value === 'string' && value.length <= limit

function duration(stats, value, unit = 1) {
  if (Number.isFinite(value) && value >= 0 && value * unit <= maxMs)
    stats.durationMs = Math.round(value * unit)
}

// Node TAP and spec use the same ordered, contiguous summary block. A single
// "# pass" in a diagnostic or an individual test's duration is insufficient.
const nodeSummary =
  /^([#ℹ]) tests (\d{1,7})\n(?:\1 suites \d{1,7}\n)?\1 pass (\d{1,7})\n\1 fail (\d{1,7})(?:\n\1 cancelled \d{1,7})?(?:\n\1 skipped (\d{1,7}))?(?:\n\1 todo \d{1,7})?(?:\n\1 duration_ms (\d{1,8}(?:\.\d{1,9})?))?$/m
const pytest =
  /^=*[ ]*((?:\d{1,7} (?:passed|failed|skipped|errors?|warnings?|deselected|xfailed|xpassed), ){0,8}\d{1,7} (?:passed|failed|skipped|errors?|warnings?|deselected|xfailed|xpassed)) in (\d{1,5}(?:\.\d{1,6})?)s *=*$/m
const jest = /^Tests: +((?:\d{1,7} (?:passed|failed|skipped|todo), ){1,4})(\d{1,7}) total$/m

function summary(output) {
  // A compound command can run several suites. Do not choose a winner or
  // add up counts across reports that may describe the same tests.
  let format, row
  for (const pattern of [nodeSummary, pytest, jest]) {
    const match = pattern.exec(output)
    if (!match) continue
    if (row || pattern.test(output.slice(match.index + match[0].length))) return
    format = pattern
    row = match
  }
  if (!row) return
  const stats = {}
  if (format === nodeSummary) {
    stats.tests = Number(row[2])
    stats.passed = Number(row[3])
    stats.failed = Number(row[4])
    if (row[5] != null) stats.skipped = Number(row[5])
    duration(stats, Number(row[6]))
  } else {
    for (const [, count, key] of row[1].matchAll(/(\d+) (passed|failed|skipped)/g)) {
      if (Object.hasOwn(stats, key)) return
      stats[key] = Number(count)
    }
    if (!Object.keys(stats).length) return
    if (format === jest) stats.tests = Number(row[2])
    else duration(stats, Number(row[2]), 1000)
  }
  for (const key of ['tests', 'passed', 'failed', 'skipped'])
    if (stats[key] != null && !bounded(stats[key], maxCount)) return
  const counted = (stats.passed ?? 0) + (stats.failed ?? 0) + (stats.skipped ?? 0)
  if (stats.tests != null && counted > stats.tests) return
  return stats
}

function result(output, code, seconds) {
  const stats = summary(output) ?? {}
  if (bounded(code, 255)) stats.exitCode = code
  // A wrapper can report the entire command's wall time, including setup.
  duration(stats, seconds, 1000)
  if (Object.keys(stats).length) return stats
}

// Reject ambiguous multipart output, e.g. two independent terminal runs.
function terminalText(value) {
  if (text(value)) return value
  if (!Array.isArray(value) || value.length > 16) return
  let found
  for (const part of value) {
    if (part?.type !== 'text' && part?.type !== 'input_text') continue
    if (found != null || !text(part.text)) return
    found = part.text
  }
  return found
}

export function claudeStats(content) {
  const output = terminalText(content)?.replaceAll('\r\n', '\n')
  if (!output) return
  const header = /^Exit code:? (\d{1,3})(?:\n|$)/.exec(output)
  return result(output, Number(header?.[1]))
}

export function codexStats(tool, content) {
  if (!['exec_command', 'shell_command', 'shell', 'exec'].includes(tool)) return
  let output = terminalText(content)?.replaceAll('\r\n', '\n')
  if (!output) return
  // Code mode may wrap an exec_command response. Its script runtime measures
  // the wrapper, not the underlying process, so discard that header.
  if (tool === 'exec')
    output = output.replace(/^Script completed\nWall time: \d{1,5}(?:\.\d{1,9})? seconds\nOutput:\n/, '')
  if (output.startsWith('{')) {
    let data
    try {
      data = JSON.parse(output)
    } catch {
      return
    }
    if (!text(data?.output) || data.session_id != null) return
    const meta = data.metadata ?? data
    return result(
      data.output.replaceAll('\r\n', '\n'),
      meta.exit_code,
      meta.duration_seconds ?? meta.wall_time_seconds
    )
  }
  const cli =
    /^(?:Chunk ID: [\w-]{1,80}\n)?Wall time: (\d{1,5}(?:\.\d{1,9})?) seconds\nProcess exited with code (\d{1,3})\n(?:Original token count: \d{1,12}\n)?Output:(?:\n|$)/.exec(
      output
    )
  if (cli) return result(output, Number(cli[2]), Number(cli[1]))
  if (/^Process running with session ID \d+$/m.test(output)) return
  const shell =
    /^Exit code: (\d{1,3})\nWall time: (\d{1,5}(?:\.\d{1,9})?) seconds\nOutput:(?:\n|$)/.exec(output)
  if (shell) return result(output, Number(shell[1]), Number(shell[2]))
  return result(output)
}

export function geminiStats(call) {
  if (call.name !== 'run_shell_command') return
  let value = call.result
  if (!text(value)) {
    const parts = Array.isArray(value) ? value : [value]
    if (parts.length > 16) return
    let response
    for (const part of parts) {
      const fn = part?.functionResponse
      if (!fn) continue
      if (response || (fn.id != null && fn.id !== call.id) || (fn.name != null && fn.name !== call.name))
        return
      response = fn
    }
    value = response?.response?.output
  }
  if (!text(value)) return
  const output = value.replaceAll('\r\n', '\n')
  // Gemini may echo the command and directory before the actual output.
  const start = output.startsWith('Command:') ? /^Output: *(?:\n)?/m.exec(output) : null
  if (output.startsWith('Command:') && !start) return
  const body = start ? output.slice(start.index + start[0].length) : output
  const codes = body.matchAll(/^Exit Code: (\d{1,3})$/gm)
  const code = codes.next().value
  return result(body, codes.next().done ? Number(code?.[1]) : undefined)
}
