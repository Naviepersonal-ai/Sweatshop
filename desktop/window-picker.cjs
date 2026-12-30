'use strict'

// This preload belongs only to the modal sheet. The office never receives
// the list, and the sheet never receives a native capture ID.
const { ipcRenderer } = require('electron')
const notices = {
  loading: 'Looking for open windows…',
  empty:
    'Open a regular window on this desktop, make sure it’s visible and unminimized, then click Refresh.',
  error: 'Couldn’t load the window list. Click Refresh to try again.',
  access:
    'Enable Sweatshop in System Settings → Privacy & Security → Screen & System Audio Recording. Click Refresh. If needed, quit and reopen Sweatshop.',
  ready: 'No matching windows. Try a different filter.',
}
let list = { state: 'loading', titles: [] }
let render
ipcRenderer.on('picker:update', (_event, update) => {
  list = update
  render?.()
})

window.addEventListener('DOMContentLoaded', () => {
  const filter = document.getElementById('filter')
  const windows = document.getElementById('windows')
  const notice = document.getElementById('notice')
  const count = document.getElementById('count')
  const refresh = document.getElementById('refresh')
  const cancel = document.getElementById('cancel')
  render = () => {
    const { state, titles, revision } = list
    const query = filter.value.trim().toLocaleLowerCase()
    refresh.disabled = state === 'loading'
    windows.replaceChildren()
    if (state === 'ready') {
      titles.forEach((title, index) => {
        if (!title.toLocaleLowerCase().includes(query)) return
        const button = document.createElement('button')
        const label = document.createElement('span')
        label.dir = 'auto'
        label.textContent = title
        button.append(label)
        button.onclick = (event) => {
          if (event.isTrusted && button.isConnected && revision === list.revision)
            ipcRenderer.send('picker:choose', revision, index)
        }
        windows.append(button)
      })
    }
    const matches = windows.childElementCount
    count.textContent = state === 'ready' ? matches + (matches === 1 ? ' window' : ' windows') : ''
    notice.hidden = !!matches
    notice.textContent = notices[state]
  }
  filter.oninput = render
  refresh.onclick = (event) => {
    if (!event.isTrusted || refresh.disabled) return
    list = { state: 'loading', titles: [] }
    render()
    ipcRenderer.send('picker:refresh')
  }
  cancel.onclick = (event) => {
    if (event.isTrusted) ipcRenderer.send('picker:cancel')
  }
  window.addEventListener('keydown', (event) => {
    if (!event.isTrusted || event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      ipcRenderer.send('picker:cancel')
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    const down = event.key === 'ArrowDown'
    if (event.target === filter && down) windows.firstElementChild?.focus()
    else if (windows.contains(event.target)) {
      if (down) event.target.nextElementSibling?.focus()
      else (event.target.previousElementSibling || filter).focus()
    } else return
    event.preventDefault()
  })
  render()
})
