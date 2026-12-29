'use strict'

const { BlockList, isIP } = require('node:net')

const restricted = 'Use a public HTTPS website on the standard port.'
const failed = 'This page couldn’t load. Check the address or try again.'
const unavailable = { ok: false, error: 'The desk browser is closed.' }
const ok = { ok: true }

// Accept public DNS names only. URL canonicalizes alternate numeric IPv4 forms.
function destination(value) {
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https:\/\//i.test(value) ||
    /[\\\x00-\x1f\x7f]/.test(value)
  )
    return
  const url = URL.parse(value)
  if (!url || url.username || url.password || url.port) return
  const host = url.hostname.replace(/\.$/, '')
  if (
    host.length > 253 ||
    !host.includes('.') ||
    isIP(host) ||
    !host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    /\.(localhost|local|internal|lan|home|corp|arpa|onion|test|invalid|localdomain)$/.test(host)
  )
    return
  return url
}

// Check all addresses returned by Chromium, including mixed public/private
// answers. Deny local-network and loopback permissions independently below.
const reserved = new BlockList()
for (const subnet of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20',
]) {
  const [address, bits] = subnet.split('/')
  reserved.addSubnet(address, Number(bits), isIP(address) === 4 ? 'ipv4' : 'ipv6')
}
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
function publicAddress({ address }) {
  if (isIP(address) === 4) return !reserved.check(address)
  return isIP(address) === 6 && globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6')
}

function browserBounds(win, bounds) {
  if (!bounds) return
  const { x, y, width, height } = bounds
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 32 || width < 1 || height < 1) return
  const [w, h] = win.getContentSize()
  const scale = win.webContents.getZoomFactor()
  const left = Math.round(x * scale),
    top = Math.round(y * scale)
  const right = Math.round((x + width) * scale),
    bottom = Math.round((y + height) * scale)
  if (left >= w || top >= h || right > w + 1 || bottom > h + 1 || right <= left || bottom <= top) return
  return { x: left, y: top, width: Math.min(w, right) - left, height: Math.min(h, bottom) - top }
}

function isolate(session, current) {
  session.setPermissionCheckHandler(() => false)
  session.setPermissionRequestHandler((_source, _permission, done) => done(false))
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, done) => done(null))
  session.on('will-download', (event) => {
    event.preventDefault()
    current()?.report('Downloads are disabled at this desk.')
  })
  session.webRequest.onBeforeRequest(async (request, done) => {
    const tab = current()
    const url = destination(request.url)
    let allowed = false
    if (
      tab &&
      url &&
      request.resourceType !== 'webSocket' &&
      !request.uploadData?.some((part) => part.file) &&
      (request.webContentsId == null || request.webContentsId === tab.page.id)
    ) {
      try {
        const { endpoints } = await session.resolveHost(url.hostname)
        allowed = endpoints.length > 0 && endpoints.every(publicAddress)
      } catch {
        if (request.resourceType === 'mainFrame') tab.report(failed)
      }
    }
    const cancel = !allowed || tab !== current()
    if (cancel && request.resourceType === 'mainFrame' && tab && !tab.error) tab.report(restricted)
    done({ cancel })
  })
}

function bindDeskBrowser({ win, ipcMain, trusted, session, WebContentsView }) {
  const office = win.webContents
  const network = session.fromPartition('desk-browser', { cache: false })
  let active, clearing
  isolate(network, () => active)

  function close(shortcut) {
    const tab = active
    if (!tab) return
    active = null
    if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
    if (!tab.page.isDestroyed()) tab.page.close({ waitForBeforeUnload: false })
    clearing = network.clearData().catch(() => {})
    if (!office.isDestroyed()) {
      if (!win.isDestroyed() && win.isVisible()) office.focus()
      if (shortcut)
        office.send('desk-browser:state', {
          url: '',
          title: '',
          canBack: false,
          canForward: false,
          loading: false,
          shortcut,
        })
    }
  }

  function create(bounds) {
    const view = new WebContentsView({
      webPreferences: {
        session: network,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        devTools: false,
        spellcheck: false,
        navigateOnDragDrop: false,
        disableDialogs: true,
        disableHtmlFullscreenWindowResize: true,
      },
    })
    const page = view.webContents
    const history = page.navigationHistory
    const tab = (active = { page, view, report })
    function report(error, shortcut) {
      if (active !== tab || page.isDestroyed() || office.isDestroyed()) return
      if (error) tab.error = error
      const current = destination(page.getURL())
      office.send('desk-browser:state', {
        url: current?.href || tab.url || '',
        title: (current ? page.getTitle() : '').replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').slice(0, 160),
        canBack: history.canGoBack(),
        canForward: history.canGoForward(),
        loading: page.isLoadingMainFrame(),
        ...(tab.error && { error: tab.error }),
        ...(shortcut && { shortcut }),
      })
    }
    function lost() {
      if (active === tab) close('close')
    }
    page.once('destroyed', lost)
    page.on('render-process-gone', lost)
    page.on('will-prevent-unload', (event) => event.preventDefault())
    page.on('will-attach-webview', (event) => event.preventDefault())
    page.on('select-client-certificate', (event, _url, _list, done) => {
      event.preventDefault()
      done()
    })
    page.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    page.setWindowOpenHandler(() => {
      report('Pop-ups are disabled. Open the address in this tab.')
      return { action: 'deny' }
    })
    for (const name of ['will-frame-navigate', 'will-navigate', 'will-redirect']) {
      page.on(name, (event) => {
        if (destination(event.url)) return
        event.preventDefault()
        if (event.isMainFrame) report(restricted)
      })
    }
    page.on('before-input-event', (event, input) => {
      if (active !== tab || input.type !== 'keyDown') return
      const key = input.key.toLowerCase()
      if (key === 'escape') {
        event.preventDefault()
        close('home')
      } else if ((input.meta || input.control) && (key === 'l' || key === 'r')) {
        event.preventDefault()
        if (key === 'r') page.reload()
        else {
          office.focus()
          report(undefined, 'address')
        }
      }
    })
    page.on('did-start-navigation', (event) => {
      if (!event.isMainFrame || !destination(event.url)) return
      tab.error = undefined
      tab.url = event.url
      report()
    })
    page.on('did-fail-load', (_event, code, _detail, _url, main) => {
      if (main && code !== -3 && !tab.error) report(failed)
    })
    for (const name of [
      'did-navigate',
      'did-navigate-in-page',
      'did-stop-loading',
      'page-title-updated',
    ])
      page.on(name, () => {
        if (tab.url) report()
      })

    view.setBounds(bounds)
    win.contentView.addChildView(view)
    // The browser-process mode cancels both file input and file system
    // pickers. No debugger command or event is exposed to either renderer.
    tab.ready = (async () => {
      await clearing
      if (active !== tab) return
      await page.loadURL('about:blank')
      if (active !== tab) return
      page.debugger.attach()
      await page.debugger.sendCommand('Page.setInterceptFileChooserDialog', {
        enabled: true,
        mode: 'cancel',
      })
      page.debugger.once('detach', lost)
      // Remove the setup page before publishing the first history update.
      page.prependOnceListener('did-navigate', () => history.clear())
    })()
    return tab
  }

  ipcMain.handle('desk-browser:command', async (event, action, payload) => {
    if (!trusted(event)) return unavailable
    if (action === 'close') {
      close()
      return ok
    }
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) return unavailable
    let tab = active
    try {
      if (['open', 'navigate', 'bounds'].includes(action)) {
        const bounds = browserBounds(win, payload?.bounds)
        if (!bounds) return { ok: false, error: 'The browser does not fit here.' }
        if (action === 'bounds') {
          if (!tab) return unavailable
          tab.view.setBounds(bounds)
          return ok
        }
        const url = destination(payload?.url)
        if (!url) {
          tab?.report(restricted)
          return { ok: false, error: restricted }
        }
        if (tab) tab.view.setBounds(bounds)
        else tab = create(bounds)
        await tab.ready
        if (tab !== active || !trusted(event)) return unavailable
        tab.page.focus()
        tab.page.loadURL(url.href).catch((error) => {
          if (error.code !== 'ERR_ABORTED' && !tab.error && tab.url === url.href) tab.report(failed)
        })
        return ok
      }
      if (!tab?.url) return unavailable
      const { page } = tab
      const history = page.navigationHistory
      if (action === 'back' && history.canGoBack()) history.goBack()
      else if (action === 'forward' && history.canGoForward()) history.goForward()
      else if (action === 'reload') page.reload()
      else if (action === 'stop') page.stop()
      else return unavailable
      return ok
    } catch {
      if (active === tab) close()
      return { ok: false, error: failed }
    }
  })

  for (const name of ['hide', 'minimize', 'close']) win.on(name, () => close('close'))
  for (const name of ['did-start-loading', 'render-process-gone', 'destroyed'])
    office.on(name, () => close())
  return {
    close,
    reloadFocused() {
      if (!active?.page.isFocused()) return false
      active.page.reload()
      return true
    },
  }
}

module.exports = { bindDeskBrowser }
