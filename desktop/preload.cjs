// The page gets narrow office methods. It receives no general IPC access.
const { ipcRenderer, contextBridge } = require('electron')
// Only an actual click in the office can open the window chooser. Do not
// expose an IPC method that lets the page grant itself capture permission.
const shareSupported = process.platform === 'darwin'
if (shareSupported) {
  window.addEventListener(
    'click',
    (event) => {
      if (
        event.isTrusted &&
        !document.hidden &&
        event.target.closest?.('button[data-share-window]:enabled')
      )
        ipcRenderer.sendSync('share:click')
    },
    true
  )
  ipcRenderer.on('share:stop', () => window.dispatchEvent(new Event('office-share-stop')))
}
contextBridge.exposeInMainWorld('officeShare', {
  supported: shareSupported,
  cancel: () => ipcRenderer.send('share:cancel'),
  outcome: () => ipcRenderer.invoke('share:outcome'),
  isShown: () => ipcRenderer.invoke('share:shown'),
})
contextBridge.exposeInMainWorld('deskBrowser', {
  command: (action, payload) => ipcRenderer.invoke('desk-browser:command', action, payload),
  onState(callback) {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('desk-browser:state', listener)
    return () => ipcRenderer.removeListener('desk-browser:state', listener)
  },
})
contextBridge.exposeInMainWorld('characterChat', {
  status: () => ipcRenderer.invoke('character:status'),
  reply: (data) => ipcRenderer.invoke('character:reply', data),
  cancel: () => ipcRenderer.send('character:cancel'),
})
contextBridge.exposeInMainWorld('officeGame', {
  read: () => ipcRenderer.sendSync('game:read'),
  save: (key, value) => ipcRenderer.send('game:save', key, value),
})
contextBridge.exposeInMainWorld('officeVoice', {
  enabled: () => ipcRenderer.sendSync('voice:enabled'),
  toggle: (state) => ipcRenderer.send('voice:toggle', state),
  speak: (seed, text, language) => ipcRenderer.invoke('voice:speak', seed, text, language),
  stop: () => ipcRenderer.send('voice:stop'),
})
contextBridge.exposeInMainWorld('officePhotos', {
  save: (photo) => ipcRenderer.invoke('photos:save', photo),
  list: (options) => ipcRenderer.invoke('photos:list', options),
  read: (id) => ipcRenderer.invoke('photos:read', id),
  reveal: (id) => ipcRenderer.invoke('photos:reveal', id),
  trash: (id) => ipcRenderer.invoke('photos:trash', id),
})
const actions = {
  connections: '[data-action="setup"]',
  keys: '[data-action="help"]',
  two: '[data-view="2d"]',
  three: '[data-view="iso"]',
  walkthrough: '[data-view="first"]',
}
ipcRenderer.on('office-menu', (_event, name) => {
  if (!Object.hasOwn(actions, name) || document.querySelector('dialog[open]')) return
  document.querySelector(actions[name])?.click()
})
