import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { bindWindowPicker } from '../desktop/share.cjs'
import { createWindowShare } from '../web/share.js'

// Synthetic sources and media only. Never enumerate actual windows in tests.
const origin = 'http://127.0.0.1:8345'
const windows = [
  { id: 'screen:123:0', name: 'Desktop' },
  { id: 'window:83:0', name: 'Office' },
  { id: 'window:33:1', name: 'Our dialog' },
  { id: 'window:45:0', name: 'Editor' },
  { id: 'window:95:0', name: 'Terminal' },
]
function desktop(getSources = async () => windows) {
  const ipcMain = new EventEmitter()
  const calls = [],
    menus = [],
    decisions = [],
    events = []
  const session = {
    setDisplayMediaRequestHandler(fn) {
      this.display = fn
    },
  }
  const contents = Object.assign(new EventEmitter(), {
    session,
    mainFrame: {},
    isDestroyed: () => false,
    getURL: () => origin + '/',
    send(event) {
      events.push(event)
    },
  })
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    getMediaSourceId: () => 'window:83:1',
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => true,
  })
  const pick = bindWindowPicker({
    win,
    origin,
    ipcMain,
    desktopCapturer: {
      getSources(options) {
        calls.push(options)
        return getSources()
      },
    },
    Menu: {
      buildFromTemplate: (items) => ({
        popup({ callback }) {
          menus.push({ items, callback })
        },
        closePopup() {
          menus.at(-1).callback()
        },
      }),
    },
  })
  const event = { sender: contents, senderFrame: contents.mainFrame }
  const request = (options, sender = contents) =>
    pick(
      sender,
      {
        securityOrigin: origin + '/',
        requestingUrl: origin + '/',
        mediaTypes: ['video'],
        isMainFrame: true,
        ...options,
      },
      (allowed) => decisions.push(allowed)
    )
  const display = (options) => {
    let response
    session.display(
      {
        frame: contents.mainFrame,
        securityOrigin: origin,
        videoRequested: true,
        audioRequested: false,
        userGesture: true,
        ...options,
      },
      (grant) => {
        response = grant
      }
    )
    return response
  }
  return {
    win,
    menus,
    decisions,
    events,
    calls,
    request,
    display,
    click: (overrides) => ipcMain.emit('share:click', { ...event, ...overrides }),
    cancel: () => ipcMain.emit('share:cancel', event),
  }
}

test('preload forwards only a trusted click on an enabled chooser button', () => {
  let click
  const sent = []
  const window = {
    addEventListener(type, fn) {
      if (type === 'click') click = fn
    },
  }
  const document = { hidden: false }
  runInNewContext(readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8'), {
    process: { platform: 'darwin' },
    window,
    document,
    require: () => ({
      ipcRenderer: { sendSync: (channel) => sent.push(channel), on() {} },
      contextBridge: {
        exposeInMainWorld: (key, value) => {
          window[key] = value
        },
      },
    }),
  })
  const target = { closest: (selector) => selector === 'button[data-share-window]:enabled' }
  click({ isTrusted: false, target })
  click({ isTrusted: true, target: { closest: () => null } })
  document.hidden = true
  click({ isTrusted: true, target })
  assert.deepEqual(sent, [])
  document.hidden = false
  click({ isTrusted: true, target })
  assert.deepEqual(sent, ['share:click'])
  assert.deepEqual(Object.keys(window.officeShare).sort(), ['cancel', 'supported'])
})

test('a single native choice grants one window without its title, audio or thumbnails', async () => {
  const d = desktop()
  d.click()
  await d.request()
  assert.deepEqual(d.calls, [
    {
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: true,
    },
  ])
  const { items, callback } = d.menus[0]
  assert.deepEqual(
    items.filter((x) => x.click).map((x) => x.label),
    ['1   Editor', '2   Terminal', 'Cancel']
  )
  assert.deepEqual(d.decisions, [])
  assert.equal(d.display(), null)
  callback()
  items.find((x) => x.label?.includes('Terminal')).click()
  await setImmediate()
  assert.deepEqual(d.decisions, [true])
  assert.deepEqual(d.display(), { video: { id: 'window:95:0', name: 'Selected window' } })
  assert.equal(d.display(), null)
  await d.request()
  assert.equal(d.calls.length, 1)
  assert.deepEqual(d.decisions, [true, false])
})

test('an untrusted, hidden, cross-origin or audio request cannot enumerate windows', async () => {
  const d = desktop()
  await d.request()
  d.click({ senderFrame: {} })
  await d.request()
  d.click()
  await d.request({}, {})
  for (const invalid of [
    { isMainFrame: false },
    { securityOrigin: origin + '1' },
    { requestingUrl: 'https://example.com/' },
    { mediaTypes: ['audio', 'video'] },
  ]) {
    d.click()
    await d.request(invalid)
  }
  d.click()
  d.win.isVisible = () => false
  await d.request()
  assert.deepEqual(d.decisions, Array(8).fill(false))
  assert.equal(d.calls.length, 0)
})

test('reject a mismatched frame, gesture, origin or media after a native selection', async () => {
  for (const options of [
    { frame: {} },
    { userGesture: false },
    { securityOrigin: 'https://example.com/' },
    { audioRequested: true },
    { videoRequested: false },
  ]) {
    const d = desktop()
    d.click()
    await d.request()
    d.menus[0].items[2].click()
    assert.equal(d.display(options), null)
    assert.equal(d.display(), null)
  }
})

test('dismissing a menu, switching desks or hiding during enumeration revokes the request', async () => {
  const d = desktop()
  d.click()
  await d.request()
  d.menus[0].callback()
  await setImmediate()
  d.click()
  await d.request()
  d.cancel()
  d.menus[1].items[2].click()
  assert.deepEqual(d.decisions, [false, false])
  assert.equal(d.display(), null)

  const deferred = Promise.withResolvers()
  const late = desktop(() => deferred.promise)
  late.click()
  const opening = late.request()
  late.win.emit('minimize')
  deferred.resolve(windows)
  await opening
  assert.deepEqual(late.menus, [])
  assert.deepEqual(late.events, ['share:stop'])
  assert.deepEqual(late.decisions, [false])
})

function media(...surfaces) {
  const tracks = surfaces.map((displaySurface) =>
    Object.assign(new EventTarget(), {
      kind: displaySurface === 'audio' ? 'audio' : 'video',
      label: 'PRIVATE TITLE',
      getSettings: () => ({ displaySurface }),
      stopped: 0,
      stop() {
        this.stopped++
      },
    })
  )
  return Object.assign(new EventTarget(), { getTracks: () => tracks })
}
function viewer(getDisplayMedia) {
  const states = []
  const scope = Object.assign(new EventTarget(), { navigator: { mediaDevices: { getDisplayMedia } } })
  const doc = Object.assign(new EventTarget(), { defaultView: scope, hidden: false })
  const video = Object.assign(new EventTarget(), { ownerDocument: doc, pause() {}, play() {} })
  const share = createWindowShare({ video, changed: (state) => states.push(state) })
  return { scope, doc, video, states, ...share }
}

test('play locally while visible and release on browser, office or source stop', async () => {
  for (const why of ['explicit', 'hidden', 'ended', 'pagehide', 'office-share-stop']) {
    const stream = media(why === 'explicit' ? 'browser' : 'window')
    const track = stream.getTracks()[0]
    let request
    const v = viewer((options) => {
      request = options
      return stream
    })
    await v.start()
    assert.equal(request.audio, false)
    assert.equal(request.video.displaySurface, 'window')
    assert.equal(request.monitorTypeSurfaces, 'exclude')
    assert.equal(request.selfBrowserSurface, 'exclude')
    assert.equal(v.video.srcObject, stream)
    assert.equal(v.video.muted, true)
    v.scope.dispatchEvent(new Event('blur'))
    assert.deepEqual(v.states, [{ state: 'picking' }, { state: 'live' }])
    if (why === 'explicit') v.stop()
    else if (why === 'hidden') {
      v.doc.hidden = true
      v.doc.dispatchEvent(new Event('visibilitychange'))
    } else if (why === 'ended') track.dispatchEvent(new Event('ended'))
    else v.scope.dispatchEvent(new Event(why))
    assert.equal(v.states.at(-1).state, 'idle')
    assert.equal(v.video.srcObject, null)
    assert.equal(track.stopped, 1)
    v.stop()
    assert.equal(track.stopped, 1)
  }
})

test('reject entire screens, unknown surfaces, extra tracks and playback errors', async () => {
  for (const surfaces of [
    ['monitor'],
    [undefined],
    ['window', 'audio'],
    ['window', 'window'],
    ['window'],
  ]) {
    const stream = media(...surfaces)
    const v = viewer(() => stream)
    let played = false
    v.video.play = () => {
      played = true
      throw Error('PRIVATE PLAYBACK ERROR')
    }
    await v.start()
    assert.equal(played, surfaces.length === 1 && surfaces[0] === 'window')
    assert.equal(v.video.srcObject, null)
    assert.equal(v.states.at(-1).state, 'error')
    assert.doesNotMatch(JSON.stringify(v.states), /PRIVATE/)
    for (const track of stream.getTracks()) assert.equal(track.stopped, 1)
  }
})

test('a late picker result cannot replace a new window, restart sharing or leak a stale error', async () => {
  const first = Promise.withResolvers()
  const old = media('window'),
    next = media('window')
  let attempts = 0
  const v = viewer(() => (++attempts === 1 ? first.promise : next))
  const picking = v.start()
  await v.start()
  assert.equal(attempts, 1)
  v.stop()
  await v.start()
  first.resolve(old)
  await picking
  assert.equal(old.getTracks()[0].stopped, 1)
  assert.equal(v.video.srcObject, next)
  assert.equal(v.states.at(-1).state, 'live')
  v.stop()
  const denied = viewer(() => Promise.reject(Error('PRIVATE DENIAL')))
  await denied.start()
  assert.equal(denied.states.at(-1).state, 'error')
  assert.doesNotMatch(JSON.stringify(denied.states), /PRIVATE/)
})
