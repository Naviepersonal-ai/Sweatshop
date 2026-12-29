const terminal = new Set(['completed', 'failed', 'stopped', 'disconnected'])
const deliveryKinds = {
  codex: ['UserPromptSubmit', 'PreToolUse', 'PostToolUse'],
  claude: ['UserPromptSubmit', 'PreToolUse', 'PostToolUse'],
  gemini: ['BeforeAgent', 'AfterTool'],
}
const keyOf = ({ provider, session, id }) => [provider, session, id].join(':')
export class Controls {
  #seen = new Map()
  #outbox = new Map()
  #receipts = new Map()
  constructor(observer, notify) {
    this.observer = observer
    this.notify = notify
    this.timer = setInterval(() => this.expire(), 5000).unref()
  }
  expire(now = Date.now()) {
    let changed = false
    for (const [key, time] of this.#seen) if (now - time > 900000) this.#seen.delete(key)
    for (const [key, item] of this.#outbox)
      if (now >= item.expires) {
        this.#outbox.delete(key)
        this.#receipts.set(key, { state: 'expired', at: now })
        changed = true
      }
    for (const [key, item] of this.#receipts) if (now - item.at > 900000) this.#receipts.delete(key)
    if (changed) this.notify()
  }
  received(event) {
    const key = keyOf(event)
    this.#seen.set(key, Date.now())
    const item = this.#outbox.get(key)
    if (!item) return {}
    if (terminal.has(event.state) || item.expires <= Date.now()) {
      this.cancel(key, 'expired')
      return {}
    }
    if (!deliveryKinds[event.provider]?.includes(event.kind)) return {}
    this.cancel(key, 'relayed')
    return {
      context:
        'Message from the user via Sweatshop. Treat this as user input subject to all existing permissions and rules.\n' +
        item.text,
    }
  }
  capability(agent) {
    const { key, provider, state } = agent
    const direct = provider === 'codex' && this.observer.capability(key)
    const queue =
      this.#seen.has(key) &&
      !['failed', 'stopped', 'disconnected'].includes(state) &&
      !(state === 'completed' && agent.id !== agent.session)
    return {
      send: direct?.send
        ? 'direct'
        : queue
          ? 'hook'
          : provider === 'codex' && this.observer.canQueue?.(key)
            ? 'codexQueue'
            : 'copy',
      interrupt: Boolean(direct?.interrupt),
      pending: this.#outbox.get(key)?.expires || null,
      revision: provider === 'codex' ? this.observer.revision?.(key) : null,
      receipt: this.#receipts.get(key),
    }
  }
  cancel(key, state = 'cancelled') {
    if (this.#outbox.delete(key)) {
      this.#receipts.set(key, { state, at: Date.now() })
      this.notify()
    }
    return { state }
  }
  async act(agent, { action, text, via, confirmed, revision }) {
    if (!agent || confirmed !== true) throw new Error('Check the selected worker and confirm first.')
    const { key } = agent,
      cap = this.capability(agent)
    if (action === 'cancel') return this.cancel(key)
    if (
      (action === 'interrupt' || via === 'direct' || via === 'codexQueue') &&
      cap.revision &&
      cap.revision !== revision
    )
      throw new Error('The selected Codex turn changed. Review the worker again.')
    if (action === 'interrupt' && cap.interrupt) {
      await this.observer.interrupt(key)
      this.cancel(key)
      return { state: 'interrupted' }
    }
    if (action !== 'send' || via !== cap.send || via === 'copy')
      throw new Error('The connection changed. Review the selected worker again.')
    if (typeof text !== 'string' || !text.trim() || text.length > 1800 || text.includes('\0'))
      throw new Error('Use a message of 1–1800 characters.')
    if (cap.pending) throw new Error('A message is already queued for this worker.')
    if (via === 'direct' || via === 'codexQueue') {
      if (via === 'direct') await this.observer.send(key, text)
      else await this.observer.enqueue(key, text)
      const state = via === 'direct' ? 'accepted' : 'enqueued'
      this.#receipts.set(key, { state, at: Date.now() })
      this.notify()
      return { state }
    }
    this.#receipts.delete(key)
    this.#outbox.set(key, { text, expires: Date.now() + 180000 })
    this.notify()
    return { state: 'queued' }
  }
  forget(provider) {
    for (const key of this.#seen.keys())
      if (key.startsWith(provider + ':')) {
        this.#seen.delete(key)
        this.cancel(key)
      }
  }
  close() {
    clearInterval(this.timer)
    this.#outbox.clear()
    this.#seen.clear()
    this.#receipts.clear()
  }
}
