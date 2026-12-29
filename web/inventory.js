import { icon } from './format.js'
import { createAlbum, poses } from './photos.js'

// Three small pieces of pixel art for the equipment belt.
const palette = {
  o: '#231f33',
  s: '#9c5836',
  t: '#df9351',
  y: '#ffd57c',
  r: '#f76756',
  m: '#70ecc2',
  d: '#2b7868',
  b: '#56668b',
  n: '#343950',
  w: '#fff3db',
  v: '#af94ef',
  p: '#8b76cc',
  a: '#79c8ff',
}
const art = {
  whip: [
    '     ooooooo',
    '   ooyttttttoo',
    '  oytsooooostto',
    ' oytso ottto st o',
    ' ots  otsooto oto',
    ' oto  oto  otooto',
    ' oto  otosso osto',
    ' ostoo ootto oto',
    '  osttooooo ott o',
    '   oosttttttso',
    '     ooooosoo',
    '        oyo  ot',
    '       oro    os',
    '      oro      or',
    '     oyo       or',
    '    ono',
    '    oo',
  ],
  camera: [
    '      oooooo',
    ' oooo owwwbo  oo',
    ' orroowbbbbo oymo',
    'owwwwwwwwwwwwwwwwo',
    'owbbbwwooooowommoo',
    'owwwwooaaaaboowwbo',
    'odddoabnoonbbooddo',
    'ommoabowoonnboobmo',
    'ommoabooooonboobmo',
    'oddooabnnonbaoobdo',
    'onnoooabbbbaoonnno',
    'onnnnoooooooonnnno',
    ' oooooooooooooooo',
  ],
  album: [
    '   ooooooooooo',
    '   ovvvvvvvvvooo',
    ' ooooooooooooowo',
    ' owwwwwwwwwwwoao',
    ' owabaaaaaaywoao',
    ' owaaaaavayawobo',
    ' owaaaavvpaawobo',
    ' owdaavvvvppwobo',
    ' owmddvvppppwobo',
    ' owdmmddpdppwono',
    ' owddmmmddddwowo',
    ' owwwwwwwwwwwowo',
    ' owwwbbwwwwwwobo',
    ' owwwwwwwwwwwooo',
    ' ooooooooooooo',
  ],
}
function tile(key) {
  const paths = {}
  for (const [y, row] of art[key].entries())
    for (const [x, color] of [...row].entries()) {
      if (!palette[color]) continue
      paths[color] = (paths[color] || '') + 'M' + x + ' ' + y + 'h1v1h-1z'
    }
  return (
    '<svg aria-hidden="true" class="item-art" viewBox="-1 -1 20 19" shape-rendering="crispEdges">' +
    Object.entries(paths)
      .map(([k, d]) => '<path fill="' + palette[k] + '" d="' + d + '"/>')
      .join('') +
    '</svg>'
  )
}
const $ = (id) => document.getElementById(id)
const poseIcon = { neutral: 'Smile', peace: 'HandMetal', flex: 'BicepsFlexed', wave: 'Hand' }
const names = { whip: 'Whip', camera: 'Camera', album: 'Album' }
const orders = Object.keys(names)
const flipButton = (name, action, label) =>
  '<button class="opt" data-kit="' +
  action +
  '" title="' +
  label +
  '" aria-label="' +
  label +
  '">' +
  icon(name, 18) +
  '</button>'
function build() {
  $('inventory').innerHTML = orders
    .map(
      (key, i) =>
        '<button class="slot" id="slot-' +
        key +
        '" data-kit="' +
        key +
        '" aria-label="' +
        names[key] +
        '" title="' +
        (i + 1) +
        ' · ' +
        names[key] +
        '"><kbd>' +
        (i + 1) +
        '</kbd>' +
        tile(key) +
        '<b>' +
        names[key] +
        '</b></button>'
    )
    .join('')
  $('whipHud').innerHTML =
    '<button type="button" data-kit="swing" title="Swing whip (Q)">' +
    tile('whip') +
    '<span id="whipStatus" role="status"></span><kbd>Q</kbd></button>' +
    flipButton('Volume2', 'audio', 'Mute equipment sounds') +
    flipButton('X', 'away', 'Put away whip (Esc)')
  $('viewfinder').innerHTML =
    '<div class="finder-corners" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div id="thirds" hidden></div>' +
    '<div class="finder-top"><div class="lens-badge">' +
    icon('Camera', 16) +
    '<b id="lensLabel"></b></div><div class="spacer"></div>' +
    flipButton('Volume2', 'audio', 'Mute equipment sounds') +
    flipButton('Grid3x3', 'grid', 'Toggle guide grid') +
    '<button class="opt" id="camTimer" data-kit="timer" title="Cycle shutter timer">' +
    icon('Timer', 17) +
    '<span>Off</span></button>' +
    flipButton('X', 'away', 'Put camera away (Esc)') +
    '</div>' +
    '<div id="poses" role="group" aria-label="Selfie poses" hidden><span>POSE <kbd>P</kbd></span>' +
    Object.entries(poses)
      .map(
        ([key, label]) =>
          '<button data-pose="' + key + '">' + icon(poseIcon[key], 18) + label + '</button>'
      )
      .join('') +
    '</div><div class="cam-side">' +
    '<button id="flipLens" title="Switch camera (R)" data-kit="flip">' +
    icon('SwitchCamera', 23) +
    '<span></span></button>' +
    '<button id="shutter" aria-label="Take photo" data-kit="shutter" title="Take photo (Space)"><i></i></button>' +
    '<button id="recentShot" data-kit="album" title="Photo album (3)" aria-label="Open photo album">' +
    icon('Images', 22) +
    '</button></div>' +
    '<div id="camZoom" role="group" aria-label="Selfie zoom">' +
    [1, 1.3, 1.6].map((n) => '<button data-lens="' + n + '">' + n + '×</button>').join('') +
    '</div>' +
    '<div id="countdown" hidden></div><div id="cameraFlash"></div><div id="photoStatus" role="status" hidden></div>'
}

function createSounds() {
  let audio
  let muted = false
  try {
    muted = localStorage.getItem('hq:quiet-tools') === '1'
  } catch {}
  function prepare() {
    if (muted) return
    try {
      audio ??= new AudioContext()
      if (audio.state === 'suspended') audio.resume().catch(() => {})
    } catch {}
  }
  // Short noise transients for the leather snap and mechanical shutter.
  function play(camera) {
    if (muted || audio?.state !== 'running') return
    const click = (offset, freq, length, volume) => {
      const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * length), audio.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      const source = audio.createBufferSource(),
        filter = audio.createBiquadFilter(),
        gain = audio.createGain()
      source.buffer = buffer
      const at = audio.currentTime + offset
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(freq, at)
      filter.frequency.exponentialRampToValueAtTime(freq * 0.34, at + length)
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(volume, at + 0.003)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length)
      source.connect(filter).connect(gain).connect(audio.destination)
      source.start(at)
    }
    if (camera) {
      click(0, 2600, 0.055, 0.18)
      click(0.079, 1550, 0.084, 0.15)
    } else {
      click(0, 5500, 0.083, 0.23)
      click(0.009, 1360, 0.17, 0.22)
    }
  }
  function update() {
    for (const b of document.querySelectorAll('[data-kit=audio]')) {
      b.innerHTML = icon(muted ? 'VolumeX' : 'Volume2', 17)
      b.title = muted ? 'Enable equipment sounds' : 'Mute equipment sounds'
      b.setAttribute('aria-label', b.title)
    }
  }
  update()
  return {
    play,
    enabled: () => !muted,
    prepare,
    toggle() {
      muted = !muted
      try {
        localStorage.setItem('hq:quiet-tools', muted ? '1' : '0')
      } catch {}
      update()
      prepare()
    },
  }
}

export function createInventory({ scene, view, prepare, changed, target, lookup }) {
  build()
  const sound = createSounds()
  let item = null,
    selfie = false,
    pose = 'neutral',
    zoom = 1,
    timer = 0,
    grid = false
  let countTimer,
    statusTimer,
    whipTimer,
    remaining = 0,
    saving = false,
    switching = false,
    generation = 0
  const state = () => ({ item, selfie: item === 'camera' && selfie, pose, zoom })
  const album = createAlbum({
    onPreview(p) {
      const b = $('recentShot')
      if (!p) {
        b.innerHTML = icon('Images', 22)
        return
      }
      const img = document.createElement('img')
      img.src = p.thumbnail
      img.alt = 'Most recent photo'
      b.replaceChildren(img)
    },
    onCamera() {
      if (item !== 'camera') equip('camera')
    },
  })
  function sync() {
    const cam = item === 'camera'
    document.body.classList.toggle('shooting', cam)
    $('whipHud').hidden = item !== 'whip'
    $('viewfinder').hidden = !cam
    for (const key of orders) {
      const active = key === 'album' ? $('album').open : key === item
      $('slot-' + key).setAttribute('aria-pressed', String(active))
    }
    $('lensLabel').textContent = selfie ? 'SELFIE' : 'OFFICE'
    $('flipLens').querySelector('span').textContent = selfie ? 'Office' : 'Selfie'
    $('camTimer').querySelector('span').textContent = timer ? timer + 's' : 'Off'
    $('camTimer').setAttribute('aria-pressed', String(!!timer))
    $('thirds').hidden = !grid
    $('viewfinder').querySelector('[data-kit=grid]').setAttribute('aria-pressed', String(grid))
    $('poses').hidden = $('camZoom').hidden = !selfie
    for (const b of $('poses').querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.pose === pose))
    for (const b of $('camZoom').querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(+b.dataset.lens === zoom))
    $('shutter').disabled = saving || switching
    $('shutter').setAttribute('aria-label', remaining ? 'Cancel timer' : 'Take photo')
    $('countdown').hidden = !remaining
    $('countdown').textContent = remaining || ''
  }
  function status(label) {
    const el = $('photoStatus')
    el.textContent = label
    el.hidden = false
    clearTimeout(statusTimer)
    statusTimer = setTimeout(() => (el.hidden = true), 2300)
  }
  function whipNote(label = '', duration = 2400) {
    const el = $('whipStatus')
    clearTimeout(whipTimer)
    el.textContent = label || 'Click a worker or swing'
    if (label) whipTimer = setTimeout(() => whipNote(), duration)
  }
  function cancelTimer() {
    clearTimeout(countTimer)
    remaining = 0
    sync()
  }
  function equip(next) {
    if (item === next) next = null
    cancelTimer()
    generation++
    if (next) {
      prepare(next)
      sound.prepare()
    }
    item = next
    selfie = false
    zoom = 1
    whipNote()
    $('photoStatus').hidden = true
    sync()
    changed()
    scene()?.resize?.()
    if (item === 'camera') album.refresh()
  }
  function away() {
    if (item) equip(null)
  }
  function swing(a = target()) {
    if (a?.dismissed) return false
    if (item !== 'whip') equip('whip')
    sound.prepare()
    const res = scene()?.whip?.(a ? a.seat % 20 : undefined)
    if (res === 'approach') whipNote('Walking to ' + (a?.name || 'the desk'), 6500)
    if (res === 'miss') whipNote(view() === 'first' ? 'Move closer to a worker' : 'No worker in reach')
    if (res === 'swing') whipNote('Swing!')
    return res === 'swing' || res === 'approach'
  }
  function impact(i, key) {
    const a = lookup(i)
    if (item !== 'whip' || a?.key !== key) return
    sound.play(false)
    $('whipHud').animate?.(
      [{ transform: 'translateX(3px)' }, { transform: 'translateX(-2px)' }, { transform: 'none' }],
      { duration: 125 }
    )
    whipNote('Hit · ' + a.name, 1600)
  }
  async function capture() {
    if (saving || switching || item !== 'camera') return
    const id = generation
    const current = scene()
    if (!current) return
    const meta = { view: view(), selfie, pose: selfie ? pose : 'neutral' }
    saving = true
    sync()
    try {
      // Let the viewfinder resize and updated camera pose reach the renderer.
      await new Promise(requestAnimationFrame)
      if (current !== scene() || id !== generation || document.hidden) return
      const frame = await current.capture()
      if (current !== scene() || id !== generation) return
      sound.play(true)
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        $('cameraFlash').animate([{ opacity: 0.25 }, { opacity: 0 }], { duration: 210 })
      await album.save(frame, meta)
      if (id === generation) status('Saved to album')
    } catch {
      if (id === generation && !document.hidden) status('Couldn’t save the photo. Try again.')
    } finally {
      saving = false
      sync()
    }
  }
  function shutter() {
    if (saving || switching || item !== 'camera') return
    sound.prepare()
    if (remaining) return cancelTimer()
    if (!timer) return capture()
    remaining = timer
    const tick = () => {
      sync()
      if (!remaining) return capture()
      countTimer = setTimeout(() => {
        remaining--
        tick()
      }, 1000)
    }
    tick()
  }
  function openAlbum() {
    cancelTimer()
    album.open()
    sync()
  }
  function setPose(value) {
    if (saving) return
    if (!Object.hasOwn(poses, value)) return
    selfie = true
    pose = value
    sync()
    changed()
  }
  function zoomBy(delta) {
    if (saving || switching) return
    if (item !== 'camera' || !selfie) return scene()?.zoom(delta)
    zoom = !delta ? 1 : Math.round(Math.max(1, Math.min(1.6, zoom + delta * 0.3)) * 10) / 10
    sync()
    changed()
  }
  const handlers = {
    whip: () => equip('whip'),
    camera: () => equip('camera'),
    album: openAlbum,
    away,
    audio: sound.toggle,
    swing: () => swing(),
    shutter,
    flip() {
      if (saving) return
      selfie = !selfie
      sync()
      changed()
    },
    pose() {
      const keys = Object.keys(poses)
      setPose(keys[(keys.indexOf(pose) + 1) % keys.length])
    },
    grid() {
      grid = !grid
      sync()
    },
    timer() {
      cancelTimer()
      timer = timer === 0 ? 3 : timer === 3 ? 10 : 0
      sync()
    },
  }
  function key(k) {
    if (k === 'Escape') {
      if (!item) return false
      if (remaining) cancelTimer()
      else away()
      return true
    }
    const action = { 1: 'whip', 2: 'camera', 3: 'album', q: 'swing' }[k]
    if (action) {
      handlers[action]()
      return true
    }
    if (item === 'camera') {
      const shortcut = { r: 'flip', p: 'pose', ' ': 'shutter' }[k]
      if (shortcut) {
        handlers[shortcut]()
        return true
      }
    }
    if (k === ' ' && item === 'whip') {
      swing()
      return true
    }
    return false
  }
  function click(e) {
    const btn = e.target.closest('button')
    if (!btn || btn.disabled) return
    const { kit, pose: choice, lens } = btn.dataset
    if (kit) handlers[kit]?.()
    if (choice) setPose(choice)
    if (lens && !saving) {
      zoom = +lens
      sync()
      changed()
    }
  }
  for (const id of ['inventory', 'viewfinder', 'whipHud']) $(id).addEventListener('click', click)
  $('album').addEventListener('close', sync)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      generation++
      cancelTimer()
    }
  })
  sync()
  return {
    state,
    swing,
    impact,
    soundEnabled: sound.enabled,
    prepareSound: sound.prepare,
    snapWhip: () => sound.play(false),
    key,
    away,
    zoomBy,
    async saveOffice(frame) {
      sound.prepare()
      sound.play(true)
      return album.save(frame, { view: 'palace', selfie: false, pose: 'neutral' })
    },
    viewReady() {
      switching = false
      sync()
    },
    changeView() {
      switching = true
      generation++
      cancelTimer()
    },
    isCamera: () => item === 'camera',
    isWhip: () => item === 'whip',
  }
}
