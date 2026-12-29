const fragment = location.hash.slice(1)
if (fragment) {
  sessionStorage.setItem('hq-session', fragment)
  history.replaceState(null, '', location.pathname)
}
const headers = {
  Authorization: 'Bearer ' + (sessionStorage.getItem('hq-session') || ''),
  'Content-Type': 'application/json',
}
export async function api(path, data) {
  const res = await fetch('/api/' + path, {
    headers,
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(14000),
  })
  const result = await res.json()
  if (!res.ok) throw new Error(result.error || 'Local service unavailable.')
  return result
}
export async function watch(refresh, signal) {
  let delay = 800
  for (;;) {
    try {
      const res = await fetch('/api/events', { headers })
      if (!res.ok) throw new Error()
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      let heartbeat
      try {
        while (true) {
          heartbeat = setTimeout(() => reader.cancel().catch(() => {}), 35000)
          const { done, value } = await reader.read()
          clearTimeout(heartbeat)
          if (done) break
          signal(true)
          delay = 800
          buffer += value
          const records = buffer.split('\n\n')
          buffer = records.pop()
          if (records.some((record) => record.includes('event: change'))) refresh()
        }
      } finally {
        clearTimeout(heartbeat)
        reader.releaseLock()
      }
    } catch {}
    signal(false)
    await new Promise((resolve) => setTimeout(resolve, delay))
    delay = Math.min(10000, delay * 1.8)
  }
}
