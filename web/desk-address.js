// The address bar never sends a query until the user submits it. Keep
// malformed URLs, local paths and credentials out of the search engine.
export function deskAddress(raw) {
  const input = raw.trim()
  if (!input || input.length > 2048 || /[\x00-\x1f\x7f]/.test(input)) return null
  const full = /^https:\/\//i.test(input)
  if (!full && (/^[a-z][a-z0-9+.-]*:/i.test(input) || /^[~./\\@]|^[^\s]*@|^localhost\b/i.test(input)))
    return null
  if (!full && !/^[^\s./\\?#]+\.[^\s/\\?#]+([/?#]|$)/.test(input)) {
    return 'https://www.google.com/search?q=' + encodeURIComponent(input.toWellFormed())
  }
  try {
    const url = new URL(full ? input : 'https://' + input)
    const host = url.hostname.replace(/\.$/, '')
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      !host.includes('.') ||
      /(^|\.)(localhost|local|internal|home|lan|corp|arpa|test|invalid|onion|localdomain)$|^\d+([.]\d+){3}$/i.test(
        host
      ) ||
      input.includes('\\')
    )
      return null
    return url.href
  } catch {
    return null
  }
}
