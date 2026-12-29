// The camera samples an office canvas only. UI, text chat and real terminal
// windows never enter this path. The desktop bridge owns the JPEG files.
import { esc, icon } from './format.js'

export const poses = { neutral: 'Relax', peace: 'Peace', flex: 'Flex', wave: 'Wave' }
const views = { '2d': '2D', iso: '3D', first: 'First person', palace: 'Throne room' }
const date = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const label = (p) => (p.selfie ? 'Selfie · ' + poses[p.pose] : 'Office · ' + views[p.view])
export function fitted(width, height, limit = 2560) {
  if (![width, height, limit].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error('No camera frame')
  const ratio = Math.min(1, limit / Math.max(width, height))
  return [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))]
}
function scaled(frame, limit) {
  const [w, h] = fitted(frame.width, frame.height, limit)
  if (w === frame.width && h === frame.height) return frame
  const dst = document.createElement('canvas')
  dst.width = w
  dst.height = h
  const c = dst.getContext('2d', { alpha: false })
  c.imageSmoothingQuality = 'high'
  c.drawImage(frame, 0, 0, w, h)
  return dst
}
// Let Chromium encode away from the animation loop. toBlob snapshots
// the current pixels synchronously even while the court continues to animate.
function encodeFrame(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('Frame unavailable'))
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
      },
      'image/jpeg',
      quality
    )
  })
}
export async function saveFrame(store, frame, meta) {
  if (!(frame instanceof HTMLCanvasElement)) throw new Error('No game frame')
  const src = scaled(frame, 2560)
  let image = await encodeFrame(src, 0.93)
  if (image.length > 6750000) image = await encodeFrame(src, 0.78)
  if (!image.startsWith('data:image/jpeg;base64,') || image.length > 6950000)
    throw new Error('Image unavailable')
  const record = { ...meta, image }
  if (!store.reveal) {
    record.width = src.width
    record.height = src.height
    record.thumbnail = scaled(src, 320).toDataURL('image/jpeg', 0.8)
  }
  return store.save(record)
}

// Browser development builds have no filesystem privileges. Keep their
// gallery in the current origin, separate from the desktop profile.
function browserGallery() {
  let db
  function open() {
    return (db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('sweatsop-camera', 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('album', { keyPath: 'id' })
        req.result.createObjectStore('frames')
      }
      req.onerror = () => reject(req.error)
      req.onsuccess = () => resolve(req.result)
    }))
  }
  async function transaction(mode, op) {
    const client = await open()
    return new Promise((resolve, reject) => {
      const tx = client.transaction(['album', 'frames'], mode)
      tx.onabort = () => reject(tx.error)
      const value = op(tx.objectStore('album'), tx.objectStore('frames'))
      tx.oncomplete = () => resolve(value())
    })
  }
  return {
    save({ image, ...meta }) {
      const at = Date.now(),
        record = { ...meta, at, id: at + '-' + crypto.randomUUID() }
      return transaction('readwrite', (album, frames) => {
        album.add(record)
        frames.add(image, record.id)
        return () => record
      })
    },
    list({ limit = 24, before } = {}) {
      return transaction('readonly', (album) => {
        const req = album.openCursor(before ? IDBKeyRange.upperBound(before, true) : null, 'prev')
        const photos = []
        let next = null
        req.onsuccess = () => {
          const it = req.result
          if (!it) return
          if (photos.length === limit) {
            next = photos.at(-1).id
            return
          }
          photos.push(it.value)
          it.continue()
        }
        return () => ({ photos, next })
      })
    },
    read(id) {
      return transaction('readonly', (_, frames) => {
        const req = frames.get(id)
        return () => req.result
      })
    },
    trash(id) {
      return transaction('readwrite', (album, frames) => {
        album.delete(id)
        frames.delete(id)
        return () => true
      })
    },
  }
}
const btn = (action, art, title, text = '') =>
  '<button class="' +
  (text ? 'secondary' : 'square') +
  '" data-album="' +
  action +
  '" aria-label="' +
  title +
  '" title="' +
  title +
  '">' +
  icon(art, 17) +
  text +
  '</button>'
export function createAlbum({ onPreview, onCamera }) {
  const root = document.getElementById('album')
  const store = window.officePhotos ?? browserGallery()
  let items = [],
    next,
    cursor = -1,
    epoch = 0,
    pending = false,
    previewRequest = 0
  const preview = (photo) => {
    previewRequest++
    onPreview(photo)
  }
  async function refresh() {
    const id = ++previewRequest
    try {
      const { photos } = await store.list({ limit: 1 })
      if (id === previewRequest) onPreview(photos[0])
    } catch {
      /* The shutter and the album surface storage errors when used. */
    }
  }
  function body(html, back = false) {
    root.classList.toggle('view-photo', back)
    root.innerHTML =
      '<div class="modal-head">' +
      (back ? btn('back', 'ArrowLeft', 'Back to album') : icon('Images', 20)) +
      '<h2>' +
      (back ? esc(label(items[cursor])) : 'Photo album') +
      '</h2><div class="spacer"></div>' +
      (back
        ? '<span class="album-index">' +
          (cursor + 1) +
          ' / ' +
          items.length +
          (next ? '+' : '') +
          '</span>'
        : btn('camera', 'Camera', 'Open camera', 'Camera')) +
      btn('close', 'X', 'Close album') +
      '</div>' +
      html +
      '<div class="album-error" role="status"></div>'
  }
  function fail(text) {
    const el = root.querySelector('.album-error')
    if (el) el.textContent = text
  }
  async function grid(load = true, more = false) {
    const token = ++epoch
    cursor = -1
    const scroll = more ? root.scrollTop : 0
    if (load) {
      if (!more) body('<div class="album-empty">Opening album…</div>')
      else root.querySelector('[data-album=more]').disabled = true
      try {
        const page = await store.list({ before: more ? next : null, limit: 24 })
        if (token !== epoch) return
        items = more ? [...items, ...page.photos] : page.photos
        next = page.next
        if (!more) preview(items[0])
      } catch {
        if (token === epoch)
          body(
            '<div class="album-empty">Couldn’t open the album. Check local storage and try again.</div>'
          )
        return
      }
    }
    if (!items.length) {
      body(
        '<div class="album-empty">' +
          icon('Images', 32) +
          '<h2>Your first shot goes here</h2><p>Use the camera to save an office photo or a selfie.</p>' +
          btn('camera', 'Camera', 'Start taking photos', 'Open camera') +
          '</div>'
      )
      return
    }
    body(
      '<div class="album-grid">' +
        items
          .map(
            (p, i) =>
              '<button data-photo="' +
              i +
              '"><img alt="' +
              esc(label(p)) +
              '" src="' +
              esc(p.thumbnail) +
              '"><strong>' +
              esc(label(p)) +
              '</strong><small>' +
              esc(date.format(p.at)) +
              '</small></button>'
          )
          .join('') +
        '</div>' +
        (next
          ? '<div class="more-shots">' + btn('more', 'Plus', 'Load more', 'Load more') + '</div>'
          : '')
    )
    root.scrollTop = scroll
  }
  async function show(i) {
    if (i < 0 || i >= items.length || pending) return
    const token = ++epoch
    cursor = i
    const shot = items[i]
    body(
      '<div class="photo-stage">' +
        btn('prev', 'ChevronLeft', 'Previous photo') +
        '<img alt="Saved office photograph" id="fullShot">' +
        btn('next', 'ChevronRight', 'Next photo') +
        '</div>' +
        '<div class="photo-info"><div><strong>' +
        esc(date.format(shot.at)) +
        '</strong><small>' +
        shot.width +
        ' × ' +
        shot.height +
        ' · ' +
        views[shot.view] +
        '</small></div><div class="spacer"></div>' +
        (store.reveal
          ? btn('reveal', 'Folder', 'Show this photo in Finder', 'Show in Finder')
          : btn('export', 'Download', 'Download JPEG', 'Download')) +
        btn('remove', 'Trash2', 'Delete photo') +
        '</div>' +
        '<div id="confirmTrash" hidden><span>' +
        (store.reveal ? 'Move this photo to the Trash?' : 'Delete this photo from your browser?') +
        '</span><button class="secondary" data-album="cancel">Cancel</button><button class="attention" data-album="trash">' +
        (store.reveal ? 'Move to Trash' : 'Delete') +
        '</button></div>',
      true
    )
    root.querySelector('[data-album=prev]').disabled = !i
    root.querySelector('[data-album=next]').disabled = i === items.length - 1
    const img = root.querySelector('#fullShot')
    img.src = shot.thumbnail
    root.scrollTop = 0
    try {
      const photo = await store.read(shot.id)
      if (token !== epoch) return
      if (!photo?.startsWith('data:image/jpeg;base64,')) throw new Error()
      img.src = photo
    } catch {
      if (token === epoch) fail('This image could not be opened. Try reopening the album.')
    }
  }
  function open() {
    if (!root.open) root.showModal()
    grid()
  }
  function close() {
    epoch++
    root.close()
    root.replaceChildren()
    cursor = -1
    items = []
    root.classList.remove('view-photo')
  }
  root.addEventListener('cancel', (e) => {
    e.preventDefault()
    if (!pending) close()
  })
  root.addEventListener('keydown', (e) => {
    if (cursor < 0 || pending || !root.querySelector('#confirmTrash').hidden) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      show(cursor + (e.key === 'ArrowLeft' ? -1 : 1))
    }
  })
  root.addEventListener('click', async (e) => {
    if (pending) return
    if (e.target === root) {
      const r = root.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
      return
    }
    const b = e.target.closest('button')
    if (!b || b.disabled) return
    if (b.dataset.photo !== undefined) return show(+b.dataset.photo)
    const shot = items[cursor]
    const action = b.dataset.album
    try {
      switch (action) {
        case 'close':
          return close()
        case 'camera':
          close()
          return onCamera()
        case 'back':
          return grid(false)
        case 'more':
          return grid(true, true)
        case 'prev':
          return show(cursor - 1)
        case 'next':
          return show(cursor + 1)
        case 'remove':
          root.querySelector('#confirmTrash').hidden = false
          root.querySelector('[data-album=cancel]').focus()
          break
        case 'cancel':
          root.querySelector('#confirmTrash').hidden = true
          break
        case 'trash':
          pending = true
          await store.trash(shot.id)
          await grid()
          break
        case 'reveal':
          await store.reveal(shot.id)
          break
        case 'export': {
          const el = document.createElement('a')
          el.href = await store.read(shot.id)
          if (!el.href.startsWith('data:image/jpeg;base64,')) throw new Error()
          el.download = 'Sweatshop-' + shot.at + '.jpg'
          el.click()
          break
        }
      }
    } catch {
      fail('Couldn’t complete the photo action. Please try again.')
    } finally {
      pending = false
    }
  })
  return {
    open,
    refresh,
    async save(frame, meta) {
      const shot = await saveFrame(store, frame, meta)
      preview(shot)
      if (root.open && cursor === -1) grid()
      return shot
    },
  }
}
