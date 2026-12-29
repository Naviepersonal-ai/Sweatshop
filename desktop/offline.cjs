'use strict'
// A single offline completion process per reply. No server, prompt file, URL,
// agent control channel or tools. Only the signed desktop bundle supplies code.
const { execFile } = require('node:child_process')
const { statSync } = require('node:fs')
const { join } = require('node:path')

const clean = (s, n) =>
  typeof s === 'string'
    ? s
        .slice(0, n)
        .toWellFormed()
        .replace(/[\x00-\x1f\x7f]+/g, ' ')
        .replaceAll('<|', '‹|')
        .trim()
    : ''
const line = (role, text) => '<|im_start|>' + role + '\n' + text + '<|im_end|>\n'
function prompt(input) {
  const message = clean(input?.message, 1800)
  const name = clean(input?.name, 64)
  if (!message || !name) return null
  const role = clean(input.role, 64) || 'teammate'
  const shared = input.public === true
  const persona = [
    'You are ' + name + ', the ' + role + ' at Sweatshop. Speak in character to your boss.',
    shared
      ? 'Speak for yourself in a group chat. Give your own specific reaction in ONE sentence of 10 words or less.'
      : 'Chat privately with your boss. Use at most two short sentences, 25 words total.',
    'Answer the question directly in the user’s language. Informal and concise. No speaker name or narration.',
    clean(input.style, 160),
    'This is conversation. Ask for clarification on unclear orders. Never claim to perform tasks, run commands or change code. Never invent work progress.',
    'Latest activity: ' + (clean(input.activity, 160) || 'unreported'),
  ]
  let text = line('system', persona.join(' '))
  if (!shared && Array.isArray(input.history)) {
    for (const item of input.history.slice(-6)) {
      const s = clean(item?.text, 220)
      if (s && ['you', 'worker'].includes(item.from))
        text += line(item.from === 'you' ? 'user' : 'assistant', s)
    }
  }
  // Public replies have a separate context. Only previous public posts can
  // appear here. Do not pick up the worker's direct conversation.
  if (shared) {
    const earlier = clean(input.previous, 240)
    if (earlier) text += line('user', 'Earlier announcement: ' + earlier)
    if (Array.isArray(input.reactions) && input.reactions.length) {
      const reactions = input.reactions
        .slice(0, 2)
        .map((s) => clean(s, 105))
        .filter(Boolean)
      if (reactions.length)
        text += line(
          'user',
          'Teammates already said: ' + reactions.join(' / ') + '. Give a different answer.'
        )
    }
  }
  return text + line('user', message) + '<|im_start|>assistant\n'
}

function response(stdout, name, shared) {
  let s = stdout.split(/\[end of text\]|<\|(?:im_end|im_start|endoftext)\|>/, 1)[0].trim()
  for (const label of [name, 'Assistant', 'assistant']) {
    if (s.startsWith(label + ':')) s = s.slice(label.length + 1).trim()
  }
  s = s.replace(/^:\s*/, '').replace(/\s+/g, ' ').trim()
  // End at a complete thought when the model runs out of tokens. Keep
  // closing quotation marks and punctuation, including CJK sentence ends.
  if (s.length > 0) {
    const sentences = [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(s)]
    const completed = sentences
      .slice(0, shared ? 1 : 2)
      .map((row) => row.segment)
      .join('')
      .trim()
    if (completed && completed.length <= 320 && /[.!?。！？][”’"')]*$/u.test(completed)) s = completed
    else if (s.length > 150 || sentences.length > 2) {
      const finished = [...s.slice(0, 320).matchAll(/[.!?。！？][”’"')]*(?=\s|$)/gu)].at(-1)
      if (finished) s = s.slice(0, finished.index + finished[0].length)
    }
  }
  if (s.length > 320) s = s.slice(0, 316).replace(/\s+\S*$/, '') + '…'
  return s
}

function createOffline({ packaged = false } = {}, run = execFile, stat = statSync) {
  const binary = packaged
    ? join(process.resourcesPath, '..', 'Helpers', 'llama-completion')
    : join(__dirname, '..', '.local', 'llama', 'llama-completion')
  const weights = packaged
    ? join(process.resourcesPath, 'qwen.gguf')
    : join(__dirname, '..', '.local', 'engine', 'qwen.gguf')
  let current,
    closed = false
  function status() {
    try {
      if (!closed && stat(binary).isFile() && stat(weights).size === 1117320736)
        return { available: true, reason: 'ready', engine: 'Qwen 2.5' }
    } catch {}
    return { available: false, reason: 'unavailable' }
  }
  function cancel() {
    if (!current) return
    const job = current
    current = null
    job.resolve({ reason: 'cancelled' })
    job.child.kill('SIGKILL')
  }
  function reply(input) {
    const text = prompt(input)
    if (!text) return { reason: 'invalid' }
    if (!status().available) return { reason: 'unavailable' }
    if (current) return { reason: 'busy' }
    const args = [
      '-m',
      weights,
      '-f',
      '/dev/stdin',
      '--offline',
      '--no-escape',
      '--no-warmup',
      '--fit',
      'off',
      '-t',
      '3',
      '-tb',
      '3',
      '-c',
      '4096',
      '-n',
      '86',
      '--no-display-prompt',
      '--no-conversation',
      '--simple-io',
      '--color',
      'off',
      '--temp',
      '0.72',
      '--top-p',
      '0.88',
      '--repeat-penalty',
      '1.1',
    ]
    return new Promise((resolve) => {
      const job = { resolve }
      try {
        job.child = run(
          binary,
          args,
          {
            cwd: '/',
            timeout: 18000,
            maxBuffer: 32 * 1024,
            killSignal: 'SIGKILL',
            env: {
              HOME: process.env.HOME,
              PATH: '/usr/bin:/bin',
              TMPDIR: process.env.TMPDIR,
              LANG: 'en_US.UTF-8',
            },
          },
          (err, stdout) => {
            if (current !== job) return
            current = null
            const answer = !err && response(stdout, input.name, input.public === true)
            resolve(answer ? { text: answer } : { reason: err?.killed ? 'timeout' : 'unavailable' })
          }
        )
        current = job
        job.child.stdin.on('error', () => {})
        job.child.stdin.end(text)
      } catch {
        if (current === job) current = null
        resolve({ reason: 'unavailable' })
      }
    })
  }
  return {
    status,
    reply,
    cancel,
    close() {
      closed = true
      cancel()
    },
  }
}
module.exports = { createOffline }
