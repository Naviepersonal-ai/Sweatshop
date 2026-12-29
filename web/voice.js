// Speech is local playback only. Send a stable numeric voice seed, never a
// worker ID, conversation history, project path or provider handle.
function speakerSeed(worker) {
  const key = worker?.key || worker?.id || worker?.name || 'office'
  let hash = 2166136261
  for (const char of String(key).slice(0, 512)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619)
  return hash >>> 0
}
function language(text) {
  if (/\p{Script=Thai}/u.test(text)) return 'th'
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja'
  if (/\p{Script=Hangul}/u.test(text)) return 'ko'
  if (/\p{Script=Han}/u.test(text)) return 'zh'
  if (/\p{Script=Cyrillic}/u.test(text)) return 'ru'
  if (/\p{Script=Devanagari}/u.test(text)) return 'hi'
  return 'en'
}
function plain(value) {
  if (typeof value !== 'string') return ''
  const clean = value
    .slice(0, 2048)
    .normalize('NFKC')
    .replace(/\[\[.*?\]\]|<[^>]*>/gs, ' ')
    .replace(/[^\p{L}\p{M}\p{N} ,.!?…’'“”—:。？！-]+/gu, ' ')
    .replace(/ +/g, ' ')
    .trim()
  if (!/[\p{L}\p{N}]/u.test(clean)) return ''
  return Array.from(clean).slice(0, 240).join('')
}

// Some browsers expose only cloud voices. Never invoke a default or remote
// engine, including during the initial asynchronous voiceschanged event.
function browserSpeech(scope, job) {
  const synth = scope.speechSynthesis
  if (!synth || !scope.SpeechSynthesisUtterance) return
  return new Promise((resolve) => {
    let line,
      timer,
      ended = false
    function done(cancel = false) {
      if (ended) return
      ended = true
      clearTimeout(timer)
      synth.removeEventListener?.('voiceschanged', tryStart)
      if (line) {
        line.onend = line.onerror = null
        if (cancel) synth.cancel()
      }
      resolve()
    }
    function tryStart() {
      if (ended || line) return
      try {
        const voices = synth
          .getVoices()
          .filter(
            (v) => v.localService === true && v.lang?.split(/[-_]/)[0].toLowerCase() === job.language
          )
          .sort((a, b) => a.name.localeCompare(b.name))
        if (!voices.length) return
        clearTimeout(timer)
        line = new scope.SpeechSynthesisUtterance(job.text)
        line.voice = voices[job.seed % voices.length]
        line.lang = line.voice.lang
        line.rate = 0.94 + ((job.seed >>> 8) % 20) / 100
        line.pitch = 0.88 + ((job.seed >>> 16) % 27) / 100
        line.onend = line.onerror = () => done()
        timer = setTimeout(() => done(true), 18000)
        synth.speak(line)
      } catch {
        done()
      }
    }
    job.cancel = () => done(true)
    timer = setTimeout(() => done(), 1000)
    synth.addEventListener?.('voiceschanged', tryStart)
    tryStart()
  })
}

export function createVoices(scope = window) {
  const native = scope.officeVoice
  const preference = 'hq:voice-off'
  let audible = true,
    active
  const queue = []
  try {
    audible = native ? native.enabled() === true : scope.localStorage?.getItem(preference) !== '1'
  } catch {
    if (native) audible = false
  }
  function stop() {
    queue.length = 0
    const current = active
    active = null
    try {
      current?.cancel?.()
    } catch {}
  }
  function toggle() {
    audible = !audible
    if (!audible) stop()
    try {
      if (native) native.toggle(audible)
      else scope.localStorage?.setItem(preference, audible ? '0' : '1')
    } catch {}
    return audible
  }
  async function drain() {
    if (active || !audible || scope.document.hidden) return
    while (queue.length && queue[0].until <= Date.now()) queue.shift()
    const job = queue.shift()
    if (!job) return
    active = job
    try {
      let state = 'unavailable'
      if (native) {
        job.cancel = () => native.stop()
        state = await native.speak(job.seed, job.text, job.language)
      }
      if (state === 'unavailable' && active === job && !scope.document.hidden)
        await browserSpeech(scope, job)
    } catch {
      // Text bubbles keep working if no local speech engine is available.
    } finally {
      if (active === job) {
        active = null
        drain()
      }
    }
  }
  function speak(worker, value, priority = false) {
    if (!audible || scope.document.hidden) return false
    const text = plain(value)
    if (!text) return false
    if (priority) stop()
    if (queue.length >= 3) queue.shift()
    queue.push({ seed: speakerSeed(worker), text, language: language(text), until: Date.now() + 12000 })
    drain()
    return true
  }
  scope.document.addEventListener('visibilitychange', () => {
    if (scope.document.hidden) stop()
  })
  scope.addEventListener('pagehide', stop)
  return { speak, stop, enabled: () => audible, toggle }
}
