// Short-lived excerpts of explicit, outward-facing agent speech. The provider
// records stay in the scanner. No text is attached to a serializable event.
import { createHash } from 'node:crypto'

const lifetime = 600_000
const maxRows = 128
const maxDrafts = 4096
const maxChars = 240
const opaque = /^(?:[a-f0-9]{16,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i
const sensitive =
  /passw|passphrase|secret|credential|\bpin\b|token|bearer|authorization|cookie|private[-_ ]?(?:key|test|payload)|api[-_ ]?key|access[-_ ]?key|prompt|login|\.env\b|\.ssh\b|\.npmrc|\.netrc|id_rsa|\.pem\b|gh[pousr]_|github_pat_|\bsk-|xox[baprs]-|AIza|AKIA|eyJ[\w-]+\.|[a-z0-9_-]{30,}|\b\d{8,}\b|\w@\w|:\/\/|\/(?:home|users)\/|[a-z]:\\|\x1b|[<>]|\x60\x60\x60|\b(?:system|developer|user|tool)\s*:/i
const visible = (part) =>
  part &&
  !part.hidden &&
  !part.isHidden &&
  !part.private &&
  !part.isPrivate &&
  !part.thought &&
  !part.isThought &&
  !part.isThinking &&
  !part.thoughtSignature &&
  !part.internal &&
  !part.isInternal &&
  !['user', 'system', 'tool', 'developer'].includes(part.role) &&
  !part.isMeta &&
  !part.isError &&
  !part.isApiErrorMessage &&
  !part.moderation?.moderated &&
  (!part.moderation?.display || part.moderation.display.mode === 'show')

function excerpt(value) {
  if (typeof value !== 'string' || value.length > 8192 || sensitive.test(value)) return
  const plain = value.replace(/\s+/gu, ' ').trim()
  if (!plain || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(plain)) return
  const chars = Array.from(plain)
  if (chars.length <= maxChars) return plain
  return (
    chars
      .slice(0, maxChars - 1)
      .join('')
      .trimEnd() + '…'
  )
}

function recipient(value) {
  if (value === '*') return 'Team'
  if (typeof value !== 'string' || !value || value.length > 64) return
  if (opaque.test(value)) return value
  if (sensitive.test(value) || !/^(?:\/root(?:\/[\w.-]+)*|[\p{L}\p{M}\p{N}._ -]+)$/u.test(value)) return
  return value.trim()
}

export class SpeechFeed {
  #pending = new WeakMap()
  #seenGemini = new WeakSet()
  #drafts = 0
  #rows = new Map()
  #sweep = setInterval(() => this.prune(), 30000).unref()

  #note(event, value, target = null, at = event?.at) {
    if (!event || this.#drafts >= maxDrafts) return
    const lines = this.#pending.get(event) || []
    if (lines.length >= 8) return
    const text = excerpt(value)
    if (!text) return
    const directed = target !== null
    const to = directed ? recipient(target) : null
    if (directed && !to) return
    lines.push({ kind: directed ? 'message' : 'update', text, to, at })
    this.#drafts++
    this.#pending.set(event, lines)
  }

  claude(event, row) {
    const message = row.message
    if (
      row.type !== 'assistant' ||
      !visible(row) ||
      !visible(message) ||
      (message.role && message.role !== 'assistant') ||
      message.model === '<synthetic>'
    )
      return
    if (typeof message.content === 'string') return this.#note(event, message.content)
    if (!Array.isArray(message.content)) return
    for (const part of message.content) {
      if (!visible(part)) continue
      if (part.type === 'text') this.#note(event, part.text)
      if (part.type !== 'tool_use' || part.name !== 'SendMessage' || !part.id) continue
      const args = part.input
      if (!visible(args) || (args.type && !['message', 'broadcast'].includes(args.type))) continue
      const to = args.type === 'broadcast' ? '*' : (args.recipient ?? args.to)
      if (to) this.#note(event, args.content ?? args.message, to)
    }
  }

  codex(event, row, args) {
    const p = row.payload
    if (!visible(row) || !visible(p)) return
    if (row.type === 'event_msg' && p.type === 'agent_message' && p.phase === 'commentary')
      this.#note(event, p.message)
    if (row.type !== 'response_item' || p.type !== 'function_call' || !visible(args)) return
    if (p.namespace && p.namespace !== 'collaboration') return
    if (!['send_input', 'send_message', 'collaboration.send_message'].includes(p.name)) return
    const to = args.target ?? args.id
    if (to) this.#note(event, args.message, to)
  }

  gemini(event, message, call) {
    if (!visible(message) || message.type !== 'gemini' || (message.role && message.role !== 'model'))
      return
    if (call?.name === 'send_message' && visible(call) && visible(call.args) && call.args.recipient)
      this.#note(event, call.args.message, call.args.recipient)
    // A single model message can contain several separately timestamped tool
    // calls. Publish the model text once, at the message's own timestamp.
    if (this.#seenGemini.has(message) || this.#drafts >= maxDrafts) return
    this.#seenGemini.add(message)
    if (typeof message.timestamp !== 'string' || message.timestamp.length > 40) return
    const at = Date.parse(message.timestamp)
    if (!Number.isSafeInteger(at)) return
    if (typeof message.content === 'string') return this.#note(event, message.content, null, at)
    if (!Array.isArray(message.content)) return
    for (const part of message.content) {
      if (
        visible(part) &&
        (!part.type || part.type === 'text') &&
        !part.functionResponse &&
        !part.functionCall
      )
        this.#note(event, part.text, null, at)
    }
  }

  // Called only after discovery has checked project, provider and worker
  // identity. Repeated records and repeated polls yield the same opaque ID.
  publish(raw, event, now = Date.now()) {
    const { provider, session, id: worker } = event
    const lines = this.#pending.get(raw)
    if (!lines) return
    const key = [provider, session, worker].join(':')
    for (const { text, kind, to, at } of lines) {
      if (!Number.isSafeInteger(at) || at <= now - lifetime || at > now) continue
      const id = createHash('sha256')
        .update(JSON.stringify([key, at, kind, to, text]))
        .digest('hex')
        .slice(0, 24)
      if (this.#rows.has(id)) continue
      this.#rows.set(id, { id, key, at, text, to, kind })
      if (this.#rows.size > maxRows) {
        let earliest
        for (const row of this.#rows.values()) if (!earliest || row.at < earliest.at) earliest = row
        this.#rows.delete(earliest.id)
      }
    }
  }

  endScan() {
    // Scanners may cache event objects even for excluded projects.
    this.#pending = new WeakMap()
    this.#seenGemini = new WeakSet()
    this.#drafts = 0
  }

  prune(now = Date.now()) {
    for (const row of this.#rows.values()) if (row.at <= now - lifetime) this.#rows.delete(row.id)
  }

  read(resolve, now = Date.now()) {
    this.prune(now)
    const labels = new Map()
    return [...this.#rows.values()]
      .sort((a, b) => a.at - b.at)
      .map((row) => {
        const { key, to } = row
        if (!to || to === 'Team' || to.includes('/')) return { ...row }
        const recipientKey = key.slice(0, key.lastIndexOf(':') + 1) + to
        if (!labels.has(recipientKey)) labels.set(recipientKey, resolve?.(recipientKey) || null)
        return { ...row, to: labels.get(recipientKey) || (opaque.test(to) ? null : to) }
      })
  }

  close() {
    clearInterval(this.#sweep)
    this.endScan()
    this.#rows.clear()
  }
}
