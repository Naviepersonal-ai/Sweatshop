'use strict'

const handoffMs = 1500

// Electron 45's macOS system picker reports screens as windows. Use a native
// menu restricted to windows, with no thumbnails or source list sent to JS in
// the page. Only the selected ID goes back to Chromium.
function bindWindowPicker({ win, origin, ipcMain, Menu, desktopCapturer }) {
  const contents = win.webContents
  const local = (url) => url === origin || url?.startsWith(origin + '/')
  const active = () =>
    !win.isDestroyed() &&
    !contents.isDestroyed() &&
    win.isVisible() &&
    !win.isMinimized() &&
    local(contents.getURL())
  const trusted = (event) =>
    !contents.isDestroyed() && event.sender === contents && event.senderFrame === contents.mainFrame

  let clickUntil = 0,
    pending,
    selected
  function cancel() {
    clickUntil = 0
    selected = null
    pending?.cancel()
  }
  ipcMain.on('share:click', (event) => {
    const valid = trusted(event) && active() && win.isFocused() && !pending
    if (valid) clickUntil = performance.now() + handoffMs
    event.returnValue = valid
  })
  ipcMain.on('share:cancel', (event) => {
    if (trusted(event)) cancel()
  })
  for (const event of ['hide', 'minimize', 'close'])
    win.on(event, () => {
      cancel()
      if (!contents.isDestroyed()) contents.send('share:stop')
    })
  contents.on('did-start-loading', cancel)
  contents.on('render-process-gone', cancel)

  // Permission requests also cover legacy capture APIs. Never grant a
  // standing permission, even to the office. One click opens one menu and
  // one choice authorizes one display-media request for this frame.
  contents.session.setDisplayMediaRequestHandler((request, done) => {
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
    done(allowed ? { video: { id: pick.id, name: 'Selected window' } } : null)
  })

  return async function pickWindow(source, details, decide) {
    const clicked = performance.now() < clickUntil
    clickUntil = 0
    if (
      !clicked ||
      source !== contents ||
      !active() ||
      !win.isFocused() ||
      pending ||
      !details?.isMainFrame ||
      !local(details.requestingUrl) ||
      !local(details.securityOrigin) ||
      details.mediaTypes?.length !== 1 ||
      details.mediaTypes[0] !== 'video'
    )
      return decide(false)
    const frame = contents.mainFrame
    let menu
    function finish(id) {
      if (pending !== job) return
      pending = null
      const allow = !!id && active() && frame === contents.mainFrame && win.isFocused()
      if (allow) {
        const pick = (selected = { id, frame, until: performance.now() + handoffMs })
        setTimeout(() => {
          if (selected === pick) selected = null
        }, handoffMs).unref()
      }
      decide(allow)
    }
    const job = (pending = {
      cancel() {
        finish()
        if (!win.isDestroyed()) menu?.closePopup(win)
      },
    })
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: true,
      })
      if (pending !== job || !active() || !win.isFocused()) return finish()
      const own = win.getMediaSourceId().split(':')[1]
      const items = []
      for (const { id, name, appIcon } of sources) {
        // Third field 1 identifies a window in this process. Check the
        // office's actual window handle as well.
        if (!/^window:[1-9]\d*:0$/.test(id) || id.split(':')[1] === own) continue
        const title = name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim()
        if (!title) continue
        items.push({
          label: items.length + 1 + '   ' + (title.length > 100 ? title.slice(0, 98) + '…' : title),
          ...(appIcon && !appIcon.isEmpty() ? { icon: appIcon.resize({ width: 18, height: 18 }) } : {}),
          click: () => finish(id),
        })
      }
      if (!items.length) return finish()
      menu = Menu.buildFromTemplate([
        { label: 'View one window locally', enabled: false },
        { type: 'separator' },
        ...items,
        { type: 'separator' },
        { label: 'Cancel', click: () => finish() },
      ])
      // Cocoa can close the menu before delivering the item's click.
      menu.popup({ window: win, callback: () => setImmediate(() => finish()) })
    } catch {
      finish()
    }
  }
}

module.exports = { bindWindowPicker }
