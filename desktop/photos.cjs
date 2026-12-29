'use strict'
// The renderer can submit an in-game frame or a gallery ID. Paths, formats,
// filesystem operations and native shell commands are chosen only here.
const { createHash, randomBytes } = require('node:crypto')
const { constants, promises: fs } = require('node:fs')
const { join } = require('node:path')

const prefix = 'data:image/jpeg;base64,'
const maxBytes = 5 * 1024 * 1024
const maxSide = 2560
const pattern =
  /^(\d{13})-[0-9a-f]{16}-(2d|iso|first|palace)-(selfie|photo)-(neutral|peace|flex|wave)-([0-9a-f]{24})$/

function details(id) {
  if (typeof id !== 'string' || id.length > 90) return null
  const match = pattern.exec(id)
  if (!match || match[0] !== id) return null
  return { id, at: Number(match[1]), view: match[2], selfie: match[3] === 'selfie', pose: match[4] }
}

function fingerprint(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 24)
}

// Reject oversized JPEG frames before asking a native decoder for pixels.
// Canvas exports baseline JPEG. Progressive JPEG is also safe to pass through.
function sizeOf(bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 16 ||
    bytes.length > maxBytes ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    return null
  let i = 2
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    while (bytes[i] === 0xff) i++
    const tag = bytes[i++]
    if (i + 2 > bytes.length || tag === 0xda || tag === 0xd9) return null
    const length = bytes.readUInt16BE(i)
    if (length < 2 || i + length > bytes.length) return null
    if (tag === 0xc0 || tag === 0xc1 || tag === 0xc2) {
      if (length < 11) return null
      const height = bytes.readUInt16BE(i + 3)
      const width = bytes.readUInt16BE(i + 5)
      return width && height && width <= maxSide && height <= maxSide ? { width, height } : null
    }
    i += length
  }
  return null
}

function decode(nativeImage, bytes) {
  const size = sizeOf(bytes)
  if (!size) throw new Error()
  const image = nativeImage.createFromBuffer(bytes)
  const { width, height } = image.getSize()
  if (image.isEmpty() || width !== size.width || height !== size.height) throw new Error()
  return image
}

function photoData(image) {
  if (
    typeof image !== 'string' ||
    image.length > prefix.length + Math.ceil(maxBytes / 3) * 4 ||
    !image.startsWith(prefix)
  )
    throw new Error()
  const base64 = image.slice(prefix.length)
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.toString('base64') !== base64) throw new Error()
  return bytes
}

function preview(meta, image) {
  const { width, height } = image.getSize()
  const thumb =
    Math.max(width, height) <= 320
      ? image
      : image.resize({ [width >= height ? 'width' : 'height']: 320, quality: 'good' })
  const bytes = thumb.toJPEG(78)
  if (!bytes.length || bytes.length > 192 * 1024) throw new Error()
  return { ...meta, width, height, thumbnail: prefix + bytes.toString('base64') }
}

async function directory(profile) {
  const dir = join(await fs.realpath(profile), 'Photos')
  try {
    await fs.mkdir(dir, { mode: 0o700 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error()
  return dir
}

// IDs identify the exact saved image. A replaced file, symlink, hardlink,
// unrelated photo or damaged capture is never read back to the renderer.
async function load(dir, id) {
  const meta = details(id)
  if (!meta) throw new Error()
  const path = join(dir, id + '.jpg')
  const file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) throw new Error()
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw new Error()
      offset += bytesRead
    }
    if (!id.endsWith('-' + fingerprint(bytes)) || !sizeOf(bytes)) throw new Error()
    return { meta, bytes, path }
  } finally {
    await file.close()
  }
}

function bindPhotos({ ipcMain, nativeImage, shell, profile, trusted }) {
  const thumbnails = new Map()
  const cache = (photo) => {
    thumbnails.set(photo.id, photo)
    if (thumbnails.size > 96) thumbnails.delete(thumbnails.keys().next().value)
    return photo
  }
  let newest = 0

  async function save(dir, input) {
    const { image, view, pose = 'neutral', selfie = false } = input
    if (
      !['2d', 'iso', 'first', 'palace'].includes(view) ||
      !['neutral', 'peace', 'flex', 'wave'].includes(pose) ||
      typeof selfie !== 'boolean'
    )
      throw new Error()
    const frame = decode(nativeImage, photoData(image))
    // Re-encode the pixels so only the frame is stored, without comments or EXIF.
    const bytes = frame.toJPEG(94)
    if (!sizeOf(bytes)) throw new Error()
    newest = Math.max(Date.now(), newest + 1)
    const id = [
      newest,
      randomBytes(8).toString('hex'),
      view,
      selfie ? 'selfie' : 'photo',
      pose,
      fingerprint(bytes),
    ].join('-')
    const photo = preview(details(id), frame)
    await fs.writeFile(join(dir, id + '.jpg'), bytes, { mode: 0o600, flag: 'wx' })
    return cache(photo)
  }
  async function list(dir, { before = null, limit = 24 } = {}) {
    if ((before !== null && !details(before)) || !Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new Error()
    const ids = (await fs.readdir(dir))
      .filter((name) => name.endsWith('.jpg'))
      .map((name) => name.slice(0, -4))
      .filter((id) => details(id) && (!before || id < before))
      .sort()
      .reverse()
    const photos = []
    for (const id of ids) {
      try {
        const { meta, bytes } = await load(dir, id)
        if (photos.length === limit) return { photos, next: photos.at(-1).id }
        photos.push(thumbnails.get(id) || cache(preview(meta, decode(nativeImage, bytes))))
      } catch {
        // A missing or damaged picture must not break the rest of the gallery.
      }
    }
    return { photos, next: null }
  }

  // Serialize gallery changes and cap outstanding captures, including the
  // memory retained by queued image data URLs.
  let queue = Promise.resolve(),
    pending = 0
  function handle(action, run) {
    ipcMain.handle('photos:' + action, async (event, data) => {
      if (!trusted(event) || pending >= 6) throw new Error('Camera unavailable.')
      pending++
      const job = queue.then(async () => {
        if (!trusted(event)) throw new Error()
        return run(await directory(profile), data)
      })
      queue = job.catch(() => {})
      try {
        return await job
      } catch {
        throw new Error('Could not ' + action + ' this office photo.')
      } finally {
        pending--
      }
    })
  }
  handle('save', save)
  handle('list', list)
  handle('read', async (dir, id) => prefix + (await load(dir, id)).bytes.toString('base64'))
  handle('reveal', async (dir, id) => {
    shell.showItemInFolder((await load(dir, id)).path)
    return true
  })
  handle('trash', async (dir, id) => {
    await shell.trashItem((await load(dir, id)).path)
    thumbnails.delete(id)
    return true
  })
}

module.exports = { bindPhotos }
