// Isolated synthetic session records for browser and packaged desktop checks.
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function sampleCrew(home) {
  const project = join(home, 'Studio')
  const workflow = join(home, '.claude', 'projects', 'studio', 'team', 'subagents', 'workflows', 'round')
  const codex = join(home, '.codex', 'sessions', 'rollout-batch.jsonl')
  const gemini = join(home, '.gemini', 'tmp', 'studio')
  const canary = 'PRIVATE_TEST_PAYLOAD'
  const stamp = (age = 0) => new Date(Date.now() - age).toISOString()
  function append(path, record) {
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, JSON.stringify(record) + '\n')
  }
  function call(agentId, id, tool = 'Bash', age = 0) {
    append(join(workflow, 'agent-' + agentId + '.jsonl'), {
      type: 'assistant',
      sessionId: 'team',
      agentId,
      cwd: project,
      timestamp: stamp(age),
      message: {
        content: [{ type: 'tool_use', id, name: tool, input: { command: 'npm test ' + canary } }],
      },
    })
  }
  const journal = join(workflow, 'journal.jsonl')
  function fixtures() {
    for (const [i, role] of ['Builder', 'Tester', 'Researcher', 'Designer', 'Reviewer'].entries()) {
      const agentId = 'child' + i
      append(journal, { type: 'started', agentId })
      append(join(workflow, 'agent-' + agentId + '.meta.json'), { agentType: role, description: canary })
      for (let n = 0; n <= i; n++)
        call(
          agentId,
          'tool-' + n,
          ['Write', 'Bash', 'Read', 'Edit', 'Grep'][i],
          10000 - i * 1000 - n * 250
        )
    }
    append(codex, {
      type: 'session_meta',
      timestamp: stamp(9000),
      payload: { id: 'batch', source: 'vscode', cwd: project },
    })
    append(codex, {
      type: 'event_msg',
      timestamp: stamp(8000),
      payload: { type: 'task_started', turn_id: 't1' },
    })
    append(codex, {
      type: 'response_item',
      timestamp: stamp(3000),
      payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: 'patch1', input: canary },
    })
    const chat = join(gemini, 'chats', 'session-root.jsonl')
    append(chat, {
      sessionId: 'root',
      startTime: stamp(8000),
      projectHash: createHash('sha256').update(project).digest('hex'),
    })
    writeFileSync(join(gemini, '.project_root'), project)
    append(chat, {
      type: 'gemini',
      id: 'm1',
      timestamp: stamp(3000),
      content: canary,
      toolCalls: [
        { id: 'shell', name: 'run_shell_command', status: 'executing', timestamp: stamp(2000) },
      ],
    })
  }

  fixtures()
  return {
    call,
    canary,
    finish: (agentId) => append(journal, { type: 'result', agentId, result: canary }),
  }
}
