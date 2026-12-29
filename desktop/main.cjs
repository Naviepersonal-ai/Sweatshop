'use strict'
const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  Menu,
  Tray,
  screen,
  nativeImage,
  dialog,
  ipcMain,
  desktopCapturer,
  shell,
} = require('electron')
const { join, resolve } = require('node:path')
const { homedir } = require('node:os')
const { mkdirSync } = require('node:fs')
const { icon } = require('./icon.cjs')
const { createLocalModel } = require('./local-model.cjs')
const { bindPhotos } = require('./photos.cjs')
const { bindGame } = require('./game.cjs')
const { bindVoices } = require('./voice.cjs')
const { bindWindowPicker } = require('./share.cjs')
const { bindDeskBrowser } = require('./browser.cjs')
const { createOffline } = require('./offline.cjs')
const mac = process.platform === 'darwin'
const profile = resolve(process.env.AGENT_HQ_HOME || join(homedir(), '.agent-hq'))
const chromium = join(profile, 'desktop')
const boundsPath = join(profile, 'window.json')
const title = 'Sweatshop'
app.setName(title)
mkdirSync(chromium, { recursive: true, mode: 0o700 })
app.setPath('userData', chromium)
app.setPath('sessionData', chromium)
app.enableSandbox()
if (process.platform === 'win32') app.setAppUserModelId('local.sweatsop.studio')

let win,
  tray,
  office,
  io,
  boundsTimer,
  quitting = false
const alive = () => win && !win.isDestroyed()
const clamp = (n, low, high) => Math.max(low, Math.min(n, high))
function placement(saved = {}, target) {
  const valid = ['x', 'y', 'width', 'height'].every(
    (k) => Number.isInteger(saved[k]) && Math.abs(saved[k]) < 100000
  )
  const display = target || (valid ? screen.getDisplayMatching(saved) : screen.getPrimaryDisplay())
  const r = display.workArea
  const width = Math.min(r.width, valid ? Math.max(750, saved.width) : 1440)
  const height = Math.min(r.height, valid ? Math.max(530, saved.height) : 920)
  const x = valid && !target ? saved.x : r.x + Math.round((r.width - width) / 2)
  const y = valid && !target ? saved.y : r.y + Math.round((r.height - height) / 2)
  return {
    width,
    height,
    x: clamp(x, r.x, r.x + r.width - width),
    y: clamp(y, r.y, r.y + r.height - height),
  }
}
function remember() {
  clearTimeout(boundsTimer)
  if (!alive() || win.isMinimized() || win.isFullScreen()) return
  try {
    io.atomic(boundsPath, io.pretty(win.getNormalBounds()))
  } catch {
    /* Nonessential. */
  }
}
function show() {
  if (!alive() || quitting) return
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
}
function park() {
  if (!alive()) return
  remember()
  if (tray && !tray.isDestroyed()) win.hide()
  else win.minimize()
}
function recoverDisplay() {
  if (!alive() || win.isFullScreen() || win.isMaximized()) return
  win.setBounds(placement(win.getNormalBounds()))
}
function nextDisplay() {
  if (!alive()) return
  show()
  const move = () => {
    if (win.isMaximized()) win.unmaximize()
    const all = screen.getAllDisplays(),
      bounds = win.getBounds()
    const current = screen.getDisplayMatching(bounds)
    const next = all[(all.findIndex((d) => d.id === current.id) + 1) % all.length]
    win.setBounds(placement(bounds, next), true)
  }
  if (win.isFullScreen()) {
    win.once('leave-full-screen', move)
    win.setFullScreen(false)
  } else move()
}
function command(name) {
  return () => {
    show()
    if (alive() && !win.webContents.isDestroyed()) win.webContents.send('office-menu', name)
  }
}
function menus(browser) {
  const connections = {
    label: 'Connections…',
    accelerator: 'CmdOrCtrl+,',
    click: command('connections'),
  }
  const help = { label: 'Keyboard controls', accelerator: 'CmdOrCtrl+/', click: command('keys') }
  const quit = { label: 'Quit ' + title, accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }
  const hide = {
    label: mac ? 'Hide to menu bar' : 'Hide to system tray',
    accelerator: 'CmdOrCtrl+W',
    click: park,
  }
  const sep = { type: 'separator' }
  const menu = Menu.buildFromTemplate([
    ...(mac
      ? [
          {
            label: title,
            submenu: [
              { role: 'about' },
              connections,
              sep,
              { role: 'services' },
              sep,
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              sep,
              quit,
            ],
          },
        ]
      : []),
    {
      label: 'Office',
      submenu: [
        { label: 'Show office', accelerator: 'CmdOrCtrl+O', click: show },
        ...(!mac ? [connections] : []),
        hide,
        ...(!mac ? [sep, quit] : []),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: '2D floor', accelerator: 'CmdOrCtrl+1', click: command('two') },
        { label: '3D overview', accelerator: 'CmdOrCtrl+2', click: command('three') },
        { label: 'First person', accelerator: 'CmdOrCtrl+3', click: command('walkthrough') },
        sep,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
        sep,
        {
          label: 'Reload office',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (alive() && !browser.reloadFocused()) win.loadURL(office.url).catch(fatal)
          },
        },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { label: 'Move to next display', accelerator: 'CmdOrCtrl+Shift+M', click: nextDisplay },
        ...(mac ? [sep, { role: 'front' }] : []),
      ],
    },
    { role: 'help', submenu: [help, ...(!mac ? [{ role: 'about' }] : [])] },
  ])
  Menu.setApplicationMenu(menu)
  try {
    const image = nativeImage.createFromBuffer(icon(mac ? 18 : 32, mac))
    image.addRepresentation({ scaleFactor: 2, buffer: icon(mac ? 36 : 64, mac) })
    if (mac) image.setTemplateImage(true)
    tray = new Tray(image)
    tray.setToolTip(title + ' · Local office')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Show ' + title, click: show },
        { label: 'Hide office', click: park },
        { label: 'Connections…', click: command('connections') },
        sep,
        quit,
      ])
    )
    if (!mac) tray.on('click', show)
  } catch {
    if (tray && !tray.isDestroyed()) tray.destroy()
    tray = null
  }
}
function isolate(contents) {
  const session = contents.session
  // The office partition can only reach this process's loopback origin.
  session.webRequest.onBeforeRequest((request, done) => {
    try {
      const url = new URL(request.url)
      done({ cancel: url.origin !== office.origin && !['blob:', 'data:'].includes(url.protocol) })
    } catch {
      done({ cancel: true })
    }
  })
  const permission = (source, requested) =>
    source === contents &&
    requested === 'clipboard-sanitized-write' &&
    source.getURL().startsWith(office.origin + '/')
  const pick = mac && bindWindowPicker({ win, origin: office.origin, ipcMain, Menu, desktopCapturer })
  session.setPermissionRequestHandler((source, requested, cb, details) => {
    if (requested === 'display-capture' && pick && !quitting) return pick(source, details, cb)
    cb(permission(source, requested))
  })
  session.setPermissionCheckHandler(permission)
  session.on('will-download', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
    contents.on(event, (e) => e.preventDefault())
  }
}
function bindOfficeFeatures(contents) {
  const options = { packaged: app.isPackaged }
  const apple = createLocalModel(options)
  const offline = createOffline(options)
  let engine
  const trusted = (e) =>
    !quitting &&
    !contents.isDestroyed() &&
    e.sender === contents &&
    e.senderFrame === contents.mainFrame &&
    contents.getURL().startsWith(office.origin + '/')
  bindGame({ ipcMain, trusted, profile, io })
  const browser = bindDeskBrowser({ win, ipcMain, trusted, session, WebContentsView })
  bindPhotos({ ipcMain, nativeImage, shell, profile, trusted })
  const voices = bindVoices({
    ipcMain,
    trusted,
    profile,
    io,
    canSpeak: () => alive() && win.isVisible() && !win.isMinimized() && !contents.isAudioMuted(),
  })
  win.on('hide', voices.stop)
  win.on('minimize', voices.stop)
  contents.on('did-start-loading', voices.stop)
  contents.on('render-process-gone', voices.stop)
  const cancel = () => {
    offline.cancel()
    apple.cancel()
  }
  const status = async () => {
    if (offline.status().available) {
      engine = offline
      return offline.status()
    }
    const state = await apple.status()
    engine = state.available ? apple : null
    return { ...state, engine: state.available ? 'Apple' : null }
  }
  ipcMain.handle('character:status', (e) => (trusted(e) ? status() : { available: false }))
  ipcMain.handle('character:reply', async (e, input) => {
    if (!trusted(e) || !engine) return { reason: 'unavailable' }
    try {
      return await engine.reply(input)
    } catch {
      return { reason: 'unavailable' }
    }
  })
  ipcMain.on('character:cancel', (e) => {
    if (trusted(e)) cancel()
  })
  contents.on('did-start-loading', cancel)
  contents.on('render-process-gone', cancel)
  app.once('before-quit', () => {
    browser.close()
    voices.close()
    offline.close()
    apple.close()
  })
  return browser
}
function fatal() {
  if (quitting) return
  dialog.showErrorBox(
    'Sweatshop couldn’t open',
    'Check that the local Sweatshop data folder is writable, the office files are installed and loopback connections are allowed. Your provider configuration has not been changed.'
  )
  app.quit()
}
async function open() {
  io = await import('../server/files.mjs')
  const { startServer } = await import('../server/index.mjs')
  office = await startServer({ dataDir: profile })
  if (quitting) {
    await office.close()
    return
  }
  let saved
  try {
    saved = io.readConfig(boundsPath)
  } catch {}
  const logo = nativeImage.createFromBuffer(icon(256))
  if (mac && !app.isPackaged) app.dock.setIcon(logo)
  app.setAboutPanelOptions({
    applicationName: title,
    applicationVersion: app.getVersion(),
    copyright: 'A local office for coding agents.',
  })
  win = new BrowserWindow({
    title,
    icon: logo,
    show: false,
    backgroundColor: '#191c25',
    minWidth: 750,
    minHeight: 530,
    ...placement(saved),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      partition: 'office',
      preload: join(__dirname, 'preload.cjs'),
      webviewTag: false,
      devTools: !app.isPackaged,
      spellcheck: false,
      navigateOnDragDrop: false,
    },
  })
  isolate(win.webContents)
  const browser = bindOfficeFeatures(win.webContents)
  menus(browser)
  for (const event of ['move', 'resize'])
    win.on(event, () => {
      clearTimeout(boundsTimer)
      boundsTimer = setTimeout(remember, 350)
    })
  win.on('minimize', () => {
    if (tray && !quitting) win.hide()
  })
  win.on('close', (e) => {
    if (quitting) return
    if (tray) {
      e.preventDefault()
      park()
    } else {
      remember()
      app.quit()
    }
  })
  win.on('closed', () => {
    win = null
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    if (!quitting && alive() && details.reason !== 'clean-exit') {
      const outcome = dialog.showMessageBoxSync(win, {
        type: 'error',
        message: 'The office window stopped responding.',
        detail: 'The local event service is still running.',
        buttons: ['Reload office', 'Quit'],
        defaultId: 0,
        cancelId: 1,
      })
      if (outcome === 0) win.loadURL(office.url).catch(fatal)
      else app.quit()
    }
  })
  for (const event of ['display-removed', 'display-metrics-changed']) screen.on(event, recoverDisplay)
  await win.loadURL(office.url)
  show()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', show)
  app.on('activate', show)
  app.on('window-all-closed', () => {
    if (!quitting && !tray) app.quit()
  })
  app.on('before-quit', (event) => {
    if (quitting) return
    remember()
    quitting = true
    if (tray && !tray.isDestroyed()) tray.destroy()
    if (office) {
      event.preventDefault()
      office
        .close()
        .catch(() => {})
        .finally(() => app.quit())
    }
  })
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.quit())
  app.whenReady().then(open).catch(fatal)
}
