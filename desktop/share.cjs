'use strict'

const { join } = require('node:path')
const handoffMs = 1500

// Keep the titles in a separate, short-lived sheet. The office, desk browser
// and server never receive the list or a method to request an arbitrary ID.
function openSheet(BrowserWindow, win, { choose, refresh, cancel }) {
  const sheet = new BrowserWindow({
    parent: win,
    modal: true,
    show: false,
    width: 536,
    height: 462,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    fullscreenable: false,
    title: 'Watch my window',
    backgroundColor: '#191c25',
    webPreferences: {
      partition: 'window-picker',
      preload: join(__dirname, 'window-picker.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
      spellcheck: false,
      navigateOnDragDrop: false,
    },
  })
  const page = sheet.webContents
  page.session.setPermissionRequestHandler((_source, _name, decide) => decide(false))
  page.session.setPermissionCheckHandler(() => false)
  page.setWindowOpenHandler(() => ({ action: 'deny' }))
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview'])
    page.on(event, (e) => e.preventDefault())
  const listen = (channel, action) =>
    page.ipc.on(channel, (event, ...args) => {
      if (
        !sheet.isDestroyed() &&
        sheet.isVisible() &&
        sheet.isFocused() &&
        event.sender === page &&
        event.senderFrame === page.mainFrame
      )
        action(...args)
    })
  listen('picker:choose', choose)
  listen('picker:refresh', refresh)
  listen('picker:cancel', cancel)
  sheet.once('closed', () => cancel())
  page.once('render-process-gone', () => cancel('unavailable'))
  const ready = sheet.loadFile(join(__dirname, 'window-picker.html')).then(() => {
    if (!sheet.isDestroyed()) sheet.show()
  })
  return {
    ready,
    update(data) {
      if (!sheet.isDestroyed()) page.send('picker:update', data)
    },
    close() {
      if (!sheet.isDestroyed()) sheet.destroy()
    },
  }
}

// Electron 45 labels every system selection as a window, even a display.
// Only use that route after reading back a single-window-only configuration
// from the shared macOS picker in Electron's main process.
function loadMacPicker(packaged) {
  try {
    const dir = packaged ? process.resourcesPath : join(__dirname, '..', '.local', 'native')
    return require(join(dir, 'window-picker.node'))
  } catch {
    return null
  }
}

function windowAccess(systemPreferences, macPicker) {
  const screen = systemPreferences?.getMediaAccessStatus('screen') ?? 'unknown'
  const native = macPicker?.configure() === true
  const route = native && screen !== 'granted' && screen !== 'restricted' ? 'system' : 'list'
  return { screen, native, route }
}

function bindWindowPicker({
  win,
  origin,
  ipcMain,
  BrowserWindow,
  desktopCapturer,
  systemPreferences,
  app,
  macPicker,
  createSheet = (actions) => openSheet(BrowserWindow, win, actions),
}) {
  const contents = win.webContents
  const local = (url) => url === origin || url?.startsWith(origin + '/')
  const active = () =>
    !win.isDestroyed() &&
    !contents.isDestroyed() &&
    !app?.isHidden() &&
    win.isVisible() &&
    !win.isMinimized() &&
    local(contents.getURL())
  const trusted = (event) =>
    !contents.isDestroyed() && event.sender === contents && event.senderFrame === contents.mainFrame

  let clickUntil = 0,
    pending,
    selected,
    outcome
  function cancel() {
    clickUntil = 0
    selected = null
    pending?.cancel()
  }
  ipcMain.on('share:click', (event) => {
    const fromOffice = trusted(event)
    const valid = fromOffice && active() && win.isFocused() && !pending
    if (fromOffice && !pending) {
      clickUntil = valid ? performance.now() + handoffMs : 0
      outcome = 'request'
    }
    event.returnValue = valid
  })
  ipcMain.on('share:cancel', (event) => {
    if (trusted(event)) cancel()
  })
  ipcMain.handle('share:shown', (event) => trusted(event) && active())
  ipcMain.handle('share:outcome', (event) => (trusted(event) ? outcome : undefined))
  for (const event of ['hide', 'minimize', 'close'])
    win.on(event, () => {
      cancel()
      if (!contents.isDestroyed()) contents.send('share:stop')
    })
  contents.on('did-start-loading', cancel)
  contents.on('render-process-gone', cancel)

  // Legacy capture APIs also ask for display-capture. The renderer gets no
  // standing permission. Validate the same frame and one-use handoff again.
  function selectedWindow(request, done) {
    const pick = selected
    selected = null
    const allowed =
      pick &&
      performance.now() < pick.until &&
      active() &&
      request.frame === contents.mainFrame &&
      request.frame === pick.frame &&
      local(request.securityOrigin) &&
      request.userGesture &&
      request.videoRequested &&
      !request.audioRequested
    if (allowed) outcome = 'capture'
    done(allowed ? { video: { id: pick.id, name: 'Selected window' } } : null)
  }
  const session = contents.session
  session.setDisplayMediaRequestHandler(selectedWindow)
  function askMac(decide) {
    // On macOS the OS presents its own consent UI. If Electron cannot
    // present it, the fallback handler must never choose a source.
    selected = null
    outcome = 'system'
    session.setDisplayMediaRequestHandler((_request, done) => done(null), { useSystemPicker: true })
    decide(true)
  }

  return async function pickWindow(source, details, decide) {
    const clicked = performance.now() < clickUntil
    clickUntil = 0
    if (
      !clicked ||
      source !== contents ||
      !active() ||
      pending ||
      !details?.isMainFrame ||
      !local(details.requestingUrl) ||
      !local(details.securityOrigin) ||
      details.mediaTypes?.length !== 1 ||
      details.mediaTypes[0] !== 'video'
    )
      return decide(false)
    const access = windowAccess(systemPreferences, macPicker)
    if (access.screen === 'restricted') {
      outcome = 'restricted'
      return decide(false)
    }
    if (access.route === 'system') return askMac(decide)

    session.setDisplayMediaRequestHandler(selectedWindow)
    const frame = contents.mainFrame
    let sheet,
      revision = 0,
      choices = []
    const valid = () => pending === job && active() && frame === contents.mainFrame
    function finish(id, reason = 'cancel') {
      if (pending !== job) return
      const allow = !!id && valid()
      pending = null
      choices = []
      sheet?.close()
      outcome = allow ? 'request' : reason
      if (allow) {
        const pick = (selected = { id, frame, until: performance.now() + handoffMs })
        setTimeout(() => {
          if (selected === pick) selected = null
        }, handoffMs).unref()
      }
      decide(allow)
    }
    async function refresh() {
      if (!valid()) return finish()
      const ticket = ++revision
      choices = []
      sheet.update({ state: 'loading', titles: [], revision })
      let state = 'empty'
      try {
        const sources = await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: 0, height: 0 },
          fetchWindowIcons: false,
        })
        // A macOS permission prompt can take focus here. Keep the sheet
        // open. Only a focused, trusted click in that sheet can choose.
        if (ticket !== revision || !valid()) return
        const own = new Set(
          (BrowserWindow?.getAllWindows() ?? [win]).map((w) => w.getMediaSourceId().split(':')[1])
        )
        for (const { id, name } of sources) {
          if (!/^window:[1-9]\d*:0$/.test(id) || own.has(id.split(':')[1]) || typeof name !== 'string')
            continue
          const title = name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim()
          if (title) choices.push({ id, title: title.slice(0, 512) })
        }
        if (choices.length) state = 'ready'
      } catch {
        state = 'error'
      }
      if (ticket !== revision || !valid()) return
      if (state !== 'ready') {
        const fallback = windowAccess(systemPreferences, macPicker)
        // Even after a grant the window list can be empty (e.g. another
        // Space). Let the user select directly in the system picker.
        if (fallback.native && fallback.screen !== 'restricted') {
          pending = null
          choices = []
          sheet.close()
          return askMac(decide)
        }
        if (['denied', 'restricted', 'not-determined'].includes(fallback.screen)) state = 'access'
      }
      sheet.update({ state, titles: choices.map((c) => c.title), revision })
    }
    const job = (pending = {
      cancel: (reason) => finish(null, reason),
      refresh,
      choose(ticket, index) {
        if (ticket === revision && Number.isInteger(index) && choices[index]) finish(choices[index].id)
      },
    })
    try {
      sheet = createSheet(job)
      await sheet.ready
      if (valid()) await refresh()
      else finish()
    } catch {
      finish(null, 'unavailable')
    }
  }
}

module.exports = { bindWindowPicker, loadMacPicker, windowAccess }
