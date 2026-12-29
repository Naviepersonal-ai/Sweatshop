import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { bindDeskBrowser } from '../desktop/browser.cjs'

const bounds = { x: 14, y: 80, width: 520, height: 360 }
const url = 'https://example.com/'
const address = '93.184.216.34'

function fixture() {
  let invoke,
    current,
    focus,
    clearCount = 0
  const states = []
  const network = Object.assign(new EventEmitter(), {
    webRequest: {
      onBeforeRequest(fn) {
        network.request = fn
      },
    },
    setPermissionCheckHandler(fn) {
      this.check = fn
    },
    setPermissionRequestHandler(fn) {
      this.ask = fn
    },
    setDisplayMediaRequestHandler(fn) {
      this.capture = fn
    },
    setDevicePermissionHandler(fn) {
      this.device = fn
    },
    resolveHost: async () => ({ endpoints: [{ address }] }),
    clearData: async () => {
      clearCount++
    },
  })
  const office = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getZoomFactor: () => 1.25,
    focus: () => {
      focus = office
    },
    send(channel, state) {
      assert.equal(channel, 'desk-browser:state')
      states.push(state)
    },
  })
  const win = Object.assign(new EventEmitter(), {
    webContents: office,
    isVisible: () => true,
    isMinimized: () => false,
    isDestroyed: () => false,
    getContentSize: () => [900, 650],
    contentView: {
      addChildView(view) {
        current = view
      },
      removeChildView(view) {
        assert.equal(current, view)
        current = null
      },
    },
  })
  class View {
    constructor({ webPreferences }) {
      this.prefs = webPreferences
      this.webContents = Object.assign(new EventEmitter(), {
        id: 42,
        isDestroyed() {
          return Boolean(this.closed)
        },
        isFocused() {
          return focus === this
        },
        focus() {
          focus = this
        },
        close(options) {
          this.closed = options
          this.emit('destroyed')
        },
        setWindowOpenHandler(fn) {
          this.popup = fn
        },
        setWebRTCIPHandlingPolicy(value) {
          this.policy = value
        },
        reload() {
          this.reloaded = true
        },
        getTitle: () => 'Example',
        getURL() {
          return this.url
        },
        isLoadingMainFrame: () => false,
        async loadURL(url) {
          this.url = url
          this.emit('did-start-navigation', { url, isMainFrame: true })
          this.emit('did-navigate')
        },
        debugger: Object.assign(new EventEmitter(), {
          attach() {},
          async sendCommand(method, options) {
            this.intercept = { method, options }
          },
        }),
        navigationHistory: { clear() {}, canGoBack: () => false, canGoForward: () => false },
      })
    }
    setBounds(value) {
      this.bounds = value
    }
  }
  const browser = bindDeskBrowser({
    win,
    WebContentsView: View,
    session: {
      fromPartition(name) {
        assert.equal(name, 'desk-browser')
        return network
      },
    },
    ipcMain: {
      handle(name, fn) {
        assert.equal(name, 'desk-browser:command')
        invoke = fn
      },
    },
    trusted: (sender) => sender === office,
  })
  return {
    win,
    network,
    states,
    browser,
    get view() {
      return current
    },
    get clears() {
      return clearCount
    },
    send: (action = 'open', payload = { bounds, url }, sender = office) =>
      invoke(sender, action, payload),
    request: (options = {}) =>
      new Promise((done) =>
        network.request({ url, resourceType: 'image', webContentsId: 42, ...options }, ({ cancel }) =>
          done(cancel)
        )
      ),
  }
}
function event(props) {
  return {
    ...props,
    preventDefault() {
      this.prevented = true
    },
  }
}

test('only the trusted visible office can open a correctly bounded HTTPS page', async () => {
  const f = fixture()
  assert.equal((await f.send('open', { bounds, url }, {})).ok, false)
  f.win.isVisible = () => false
  assert.equal((await f.send()).ok, false)
  f.win.isVisible = () => true
  for (const bad of [
    { width: NaN },
    { x: -1 },
    { width: 1e99 },
    { height: 0 },
    { y: 0 },
    { height: 500 },
  ])
    assert.equal((await f.send('open', { url, bounds: { ...bounds, ...bad } })).ok, false)
  for (const bad of [
    'file:///etc',
    'about:blank',
    'http://example.com',
    'https://intranet',
    'https://name@example.com',
    'https://example.com:444',
    'https://127.1',
    'https://0x7f000001',
    'https://[::1]/',
    'https://a.local',
    'https://foo.test/',
    'https://host.invalid.',
    'https://private.localdomain',
    'https://host.example\\relative',
    'https://localhost.',
    'javascript:void(0)',
  ])
    assert.equal((await f.send('open', { url: bad, bounds })).ok, false, bad)
  assert.equal(f.view, undefined)
  assert.equal((await f.send()).ok, true)
  assert.deepEqual(f.view.bounds, { x: 18, y: 100, width: 650, height: 450 })
  const { prefs, webContents: page } = f.view
  assert.equal(prefs.session, f.network)
  for (const name of ['sandbox', 'contextIsolation', 'webSecurity', 'disableDialogs'])
    assert.equal(prefs[name], true)
  for (const name of ['webviewTag', 'nodeIntegration', 'devTools', 'allowRunningInsecureContent'])
    assert.equal(prefs[name], false)
  assert.equal(prefs.preload, undefined)
  assert.deepEqual(page.debugger.intercept, {
    method: 'Page.setInterceptFileChooserDialog',
    options: { enabled: true, mode: 'cancel' },
  })
  assert.equal((await f.send('bounds', { bounds: { ...bounds, width: 380 } })).ok, true)
  assert.equal(f.view.bounds.width, 475)
  assert.equal((await f.send('executeJavaScript')).ok, false)
})

test('block subrequests, file uploads, WebSockets and private or mixed DNS answers', async () => {
  const f = fixture()
  assert.equal(await f.request(), true)
  await f.send()
  assert.equal(await f.request(), false)
  for (const options of [
    { webContentsId: 43 },
    { url: 'http://127.0.0.1:9000/' },
    { url: 'wss://example.com/' },
    { resourceType: 'webSocket' },
    { url: 'blob:https://example.com/image' },
    { uploadData: [{ file: 'private' }] },
  ])
    assert.equal(await f.request(options), true)
  for (const bad of [
    '192.168.1.3',
    '169.254.169.254',
    '127.0.0.1',
    '10.1.2.3',
    '172.19.10.1',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    'fd00::1',
    'fe80::a',
    '2001:db8::1',
  ]) {
    f.network.resolveHost = async () => ({ endpoints: [{ address }, { address: bad }] })
    assert.equal(await f.request({ resourceType: 'mainFrame' }), true, bad)
  }
  assert.match(f.states.at(-1).error, /public HTTPS/)
  f.network.resolveHost = async () => ({ endpoints: [{ address: '2606:4700:4700::1111' }] })
  assert.equal(await f.request(), false)
  const pending = Promise.withResolvers()
  f.network.resolveHost = () => pending.promise
  const request = f.request()
  await f.send('close')
  pending.resolve({ endpoints: [{ address }] })
  assert.equal(await request, true)
})

test('permissions, downloads, webviews, popups, redirects and external schemes stay blocked', async () => {
  const f = fixture()
  await f.send()
  const page = f.view.webContents
  assert.equal(f.network.check(), false)
  assert.equal(f.network.device(), false)
  assert.equal(await new Promise((done) => f.network.ask(page, 'display-capture', done)), false)
  assert.equal(await new Promise((done) => f.network.capture({}, done)), null)
  const download = event()
  f.network.emit('will-download', download)
  assert.ok(download.prevented)
  assert.equal(page.popup().action, 'deny')
  for (const name of [
    'will-navigate',
    'will-frame-navigate',
    'will-redirect',
    'will-attach-webview',
    'will-prevent-unload',
  ]) {
    const e = event({ url: 'custom-app:open', isMainFrame: true })
    page.emit(name, e)
    assert.ok(e.prevented, name)
  }
  assert.match(f.states.at(-1).error, /public HTTPS/)
  page.emit('did-start-navigation', { url, isMainFrame: true })
  page.emit('did-fail-load', {}, -101, 'sensitive', url, true)
  assert.match(f.states.at(-1).error, /load/)
  assert.doesNotMatch(JSON.stringify(f.states), /sensitive/)
})

test('shortcuts, hiding, reloading or losing the page release the native view and restore focus', async () => {
  const f = fixture()
  await f.send()
  const page = f.view.webContents
  page.emit('before-input-event', event(), { type: 'keyDown', key: 'r', meta: true })
  assert.equal(page.reloaded, true)
  page.emit('before-input-event', event(), { type: 'keyDown', key: 'L', control: true })
  assert.equal(f.states.at(-1).shortcut, 'address')
  assert.equal(page.isFocused(), false)
  page.emit('before-input-event', event(), { type: 'keyDown', key: 'Escape' })
  assert.equal(f.states.at(-1).shortcut, 'home')
  assert.deepEqual(page.closed, { waitForBeforeUnload: false })
  assert.equal(f.view, null)
  for (const why of [
    'minimize',
    'hide',
    'close',
    'did-start-loading',
    'render-process-gone',
    'destroyed',
  ]) {
    await f.send()
    const guest = f.view.webContents
    if (why === 'destroyed') guest.emit(why)
    else if (why.startsWith('did') || why.startsWith('render')) f.win.webContents.emit(why)
    else f.win.emit(why)
    assert.equal(f.view, null, why)
    assert.equal(guest.isDestroyed(), true)
  }
  assert.equal(f.clears, 7)
})
