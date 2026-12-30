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
function desktop(getSources = async () => windows, access = 'granted', macPicker = null) {
  const ipcMain = new EventEmitter()
  const handlers = {}
  ipcMain.handle = (name, fn) => {
    handlers[name] = fn
  }
  const calls = [],
    sheets = [],
    decisions = [],
    events = []
  const session = {
    setDisplayMediaRequestHandler(fn, options) {
      this.system = options?.useSystemPicker === true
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
    systemPreferences: { getMediaAccessStatus: () => access },
    macPicker,
    createSheet(actions) {
      const sheet = {
        ...actions,
        states: [],
        update(state) {
          this.states.push(state)
        },
        close() {
          this.closed = true
          this.cancel()
        },
      }
      sheets.push(sheet)
      return sheet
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
    sheets,
    session,
    outcome: (args) => handlers['share:outcome']({ ...event, ...args }),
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
  assert.deepEqual(Object.keys(window.officeShare).sort(), ['cancel', 'isShown', 'outcome', 'supported'])
})

test('a single native choice grants one window without its title, audio or thumbnails', async () => {
  const d = desktop()
  d.click()
  await d.request()
  assert.deepEqual(d.calls, [
    {
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    },
  ])
  const sheet = d.sheets[0]
  assert.deepEqual(sheet.states.at(-1), { state: 'ready', titles: ['Editor', 'Terminal'], revision: 1 })
  assert.deepEqual(d.decisions, [])
  assert.equal(d.display(), null)
  sheet.choose(1, 1)
  assert.equal(sheet.closed, true)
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
    d.sheets[0].choose(1, 0)
    assert.equal(d.display(options), null)
    assert.equal(d.display(), null)
  }
})

test('dismissing a sheet, switching desks or hiding during enumeration revokes the request', async () => {
  const d = desktop()
  d.click()
  await d.request()
  d.sheets[0].cancel()
  assert.equal(d.outcome(), 'cancel')
  assert.equal(d.outcome({ senderFrame: {} }), undefined)
  await setImmediate()
  d.click()
  await d.request()
  d.cancel()
  d.sheets[1].choose(1, 0)
  assert.deepEqual(d.decisions, [false, false])
  assert.equal(d.display(), null)

  const deferred = Promise.withResolvers()
  const late = desktop(() => deferred.promise)
  late.click()
  const opening = late.request()
  await setImmediate()
  late.win.emit('minimize')
  deferred.resolve(windows)
  await opening
  assert.equal(late.sheets[0].closed, true)
  assert.deepEqual(
    late.sheets[0].states.map((s) => s.state),
    ['loading']
  )
  assert.deepEqual(late.events, ['share:stop'])
  assert.deepEqual(late.decisions, [false])
})

test('focus passing to a macOS prompt leaves the choice open but a background click cannot open one', async () => {
  const deferred = Promise.withResolvers()
  const d = desktop(() => deferred.promise)
  d.win.isFocused = () => false
  d.click()
  await d.request()
  assert.equal(d.sheets.length, 0)
  d.win.isFocused = () => true
  d.click()
  const open = d.request()
  await setImmediate()
  d.win.isFocused = () => false
  deferred.resolve(windows)
  await open
  assert.deepEqual(d.sheets[0].states.at(-1).titles, ['Editor', 'Terminal'])
  d.sheets[0].choose(1, 0)
  assert.deepEqual(d.decisions, [false, true])
  assert.equal(d.display().video.id, 'window:45:0')
  assert.equal(d.outcome(), 'capture')
})

test('refresh recovers empty, denied and failed scans without selecting stale or invalid entries', async () => {
  for (const reason of ['access', 'empty', 'error']) {
    let available = false
    const d = desktop(
      async () => {
        if (available) return windows
        if (reason === 'error') throw Error('PRIVATE ERROR')
        return []
      },
      reason === 'access' ? 'denied' : 'granted'
    )
    d.click()
    await d.request()
    const sheet = d.sheets[0]
    assert.deepEqual(sheet.states.at(-1), { state: reason, titles: [], revision: 1 })
    available = true
    await sheet.refresh()
    assert.deepEqual(sheet.states.at(-1), {
      state: 'ready',
      titles: ['Editor', 'Terminal'],
      revision: 2,
    })
    sheet.choose(1, 0)
    sheet.choose(2, -1)
    sheet.choose(2, '1')
    sheet.choose(2, 2)
    assert.deepEqual(d.decisions, [])
    sheet.choose(2, 1)
    assert.equal(d.display().video.id, 'window:95:0')
  }
})

test('an out of order window list cannot replace fresh choices', async () => {
  const deferred = Promise.withResolvers()
  let calls = 0
  const d = desktop(async () => (++calls === 1 ? deferred.promise : [windows.at(-1)]))
  d.click()
  const opening = d.request()
  await setImmediate()
  const sheet = d.sheets[0]
  await sheet.refresh()
  deferred.resolve(windows)
  await opening
  assert.deepEqual(sheet.states.at(-1), { state: 'ready', titles: ['Terminal'], revision: 2 })
  sheet.choose(2, 0)
  assert.equal(d.display().video.id, 'window:95:0')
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
    assert.equal(v.states.at(-1).state, why === 'ended' ? 'error' : 'idle')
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

test('picker dismissal returns to activity and capture failures explain the next step without source details', async () => {
  for (const [outcome, expected] of [
    ['cancel', null],
    ['unavailable', /chooser/],
    ['capture', /read that window/],
    ['request', /front/],
  ]) {
    const v = viewer(() => Promise.reject(new DOMException('PRIVATE WINDOW', 'NotAllowedError')))
    v.scope.officeShare = { outcome: async () => outcome, cancel() {} }
    await v.start()
    if (expected) assert.match(v.states.at(-1).message, expected)
    else assert.deepEqual(v.states.at(-1), { state: 'idle' })
    assert.doesNotMatch(JSON.stringify(v.states), /PRIVATE/)
  }
})

test('trusted video-only requests can use single-window Mac consent without a standing grant', async () => {
  for (const status of ['denied', 'not-determined', 'unknown']) {
    const d = desktop(undefined, status, { configure: () => true })
    await d.request()
    d.click()
    await d.request({ mediaTypes: ['video', 'audio'] })
    d.click()
    await d.request({ isMainFrame: false })
    d.click()
    await d.request({ securityOrigin: 'https://example.org/' })
    assert.deepEqual(d.decisions, [false, false, false, false])
    assert.equal(d.session.system, false)
    d.click()
    await d.request()
    assert.equal(d.decisions.at(-1), true)
    assert.equal(d.session.system, true)
    assert.equal(d.display(), null) // No implicit selection if system picker unavailable.
    assert.equal(d.outcome(), 'system')
    assert.equal(d.calls.length, 0)
    assert.equal(d.sheets.length, 0)
    await d.request()
    assert.equal(d.decisions.at(-1), false)
  }
})

test('a restricted Mac, or a picker that cannot enforce one window, cannot start native sharing', async () => {
  const blocked = desktop(undefined, 'restricted', { configure: () => true })
  blocked.click()
  await blocked.request()
  assert.deepEqual(blocked.decisions, [false])
  assert.equal(blocked.outcome(), 'restricted')
  assert.equal(blocked.calls.length, 0)
  const unsafe = desktop(async () => [], 'denied', { configure: () => false })
  unsafe.click()
  await unsafe.request()
  assert.equal(unsafe.session.system, false)
  assert.equal(unsafe.sheets[0].states.at(-1).state, 'access')
  assert.deepEqual(unsafe.decisions, [])
  unsafe.cancel()
})

test('an empty granted list switches to system selection once and the next list uses normal one-shot grants', async () => {
  let empty = true
  const d = desktop(async () => (empty ? [] : windows), 'granted', { configure: () => true })
  d.click()
  await d.request()
  assert.equal(d.sheets[0].closed, true)
  assert.equal(d.session.system, true)
  assert.deepEqual(d.decisions, [true])
  assert.equal(d.display(), null)
  empty = false
  d.click()
  await d.request()
  assert.equal(d.session.system, false)
  d.sheets[1].choose(1, 0)
  assert.equal(d.display().video.id, 'window:45:0')
  assert.equal(d.display(), null)
})

test('cancelled scans cannot present the system picker after the worker was closed', async () => {
  const later = Promise.withResolvers()
  const d = desktop(() => later.promise, 'granted', { configure: () => true })
  d.click()
  const opening = d.request()
  await setImmediate()
  d.cancel()
  later.resolve([])
  await opening
  assert.deepEqual(d.decisions, [false])
  assert.equal(d.session.system, false)
})

test('a covering window during the macOS picker can be selected and played when the office reappears', async () => {
  const source = media('window')
  const track = source.getTracks()[0]
  const deferred = Promise.withResolvers()
  const v = viewer(() => deferred.promise)
  v.scope.officeShare = { isShown: async () => true, cancel() {} }
  const opening = v.start()
  const cover = (hidden) => {
    v.doc.hidden = hidden
    v.doc.dispatchEvent(new Event('visibilitychange'))
  }
  cover(true)
  deferred.resolve(source)
  await opening
  assert.equal(track.enabled, false)
  assert.equal(track.stopped, 0)
  assert.equal(v.states.at(-1).state, 'picking')
  assert.ok(!v.video.srcObject)
  cover(false)
  await setImmediate()
  assert.equal(track.enabled, true)
  assert.equal(v.video.srcObject, source)
  assert.equal(v.states.at(-1).state, 'live')
  cover(true)
  assert.equal(track.enabled, false)
  cover(false)
  await setImmediate()
  assert.equal(track.enabled, true)
  assert.equal(track.stopped, 0)
  v.stop()
  assert.equal(track.stopped, 1)
})
test('native hide, minimize and closing a worker during occlusion all release the stream', async () => {
  for (const why of ['hidden', 'office-share-stop', 'close']) {
    const source = media('window')
    const v = viewer(() => source)
    v.scope.officeShare = { isShown: async () => why !== 'hidden', cancel() {} }
    await v.start()
    v.doc.hidden = true
    v.doc.dispatchEvent(new Event('visibilitychange'))
    if (why === 'close') v.stop()
    if (why === 'office-share-stop') v.scope.dispatchEvent(new Event(why))
    await setImmediate()
    v.doc.hidden = false
    v.doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal(source.getTracks()[0].stopped, 1)
    assert.equal(v.video.srcObject, null)
    assert.equal(v.states.at(-1).state, 'idle')
  }
})
test('a source ending unexpectedly leaves a visible reconnect reason', async () => {
  const source = media('window')
  const v = viewer(() => source)
  await v.start()
  source.dispatchEvent(new Event('inactive'))
  assert.match(v.states.at(-1).message, /reconnect/)
  assert.equal(source.getTracks()[0].stopped, 1)
})
test('late native visibility replies cannot stop a newer visibility state', async () => {
  const source = media('window')
  const check = Promise.withResolvers()
  const v = viewer(() => source)
  v.scope.officeShare = { isShown: () => check.promise, cancel() {} }
  await v.start()
  v.doc.hidden = true
  v.doc.dispatchEvent(new Event('visibilitychange'))
  v.doc.hidden = false
  v.doc.dispatchEvent(new Event('visibilitychange'))
  check.resolve(false)
  await setImmediate()
  assert.equal(v.states.at(-1).state, 'live')
  assert.equal(source.getTracks()[0].stopped, 0)
  v.stop()
})
