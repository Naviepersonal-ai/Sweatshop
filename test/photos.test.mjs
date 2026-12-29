import assert from 'node:assert/strict'
import test from 'node:test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { bindPhotos } from '../desktop/photos.cjs'

const prefix = 'data:image/jpeg;base64,'
const asURL = (bytes) => prefix + bytes.toString('base64')
// Only the header is real. This lets tests exercise the pre-decode size
// checks separately from the native JPEG codec in the desktop smoke test.
function frame(width = 1280, height = 720, label = '') {
  const bytes = Buffer.concat([
    Buffer.from('ffd8ffe000040000ffc0000b080000000001011100', 'hex'),
    Buffer.from(label),
    Buffer.from('ffd9', 'hex'),
  ])
  bytes.writeUInt16BE(height, 13)
  bytes.writeUInt16BE(width, 15)
  return bytes
}

function fakeImage(width, height) {
  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize(opts) {
      const scale = opts.width ? opts.width / width : opts.height / height
      return fakeImage(Math.round(scale * width), Math.round(scale * height))
    },
    toJPEG: () => frame(width, height),
  }
}

const fromOffice = {}
const shot = { image: asURL(frame(1280, 720, 'never-retain')), view: 'iso', selfie: true, pose: 'flex' }
async function setup(t) {
  const profile = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'sweatsop-photo-')))
  t.after(() => fs.rm(profile, { recursive: true, force: true }))
  const dir = join(profile, 'Photos')
  const calls = { decode: 0, shown: [], trashed: [] }
  const nativeImage = {
    createFromBuffer(bytes) {
      calls.decode++
      return fakeImage(bytes.readUInt16BE(15), bytes.readUInt16BE(13))
    },
  }
  const shell = {
    showItemInFolder(path) {
      calls.shown.push(path)
    },
    async trashItem(path) {
      calls.trashed.push(path)
      await fs.rename(path, join(profile, 'simulated-trash'))
    },
  }
  function bind() {
    const handlers = new Map()
    const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) }
    bindPhotos({ profile, nativeImage, shell, ipcMain, trusted: (event) => event === fromOffice })
    return (operation, data, sender = fromOffice) => handlers.get('photos:' + operation)(sender, data)
  }
  return { profile, dir, calls, nativeImage, bind, invoke: bind() }
}

test('camera saves private JPEG pixels and bounded previews that survive a restart', async (t) => {
  const { dir, calls, invoke, bind } = await setup(t)
  assert.deepEqual(await invoke('list'), { photos: [], next: null })
  const photo = await invoke('save', { ...shot, path: '/user-supplied-path', project: 'hidden-name' })
  assert.deepEqual(
    [photo.width, photo.height, photo.pose, photo.view, photo.selfie],
    [1280, 720, 'flex', 'iso', true]
  )
  assert.ok(Math.abs(Date.now() - photo.at) < 30000)
  assert.equal(photo.thumbnail, asURL(frame(320, 180)))
  const path = join(dir, photo.id + '.jpg')
  assert.deepEqual(await fs.readdir(dir), [photo.id + '.jpg'])
  assert.deepEqual(await fs.readFile(path), frame())
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700)
    assert.equal((await fs.stat(path)).mode & 0o777, 0o600)
  }
  assert.doesNotMatch(JSON.stringify(photo), /hidden-name|user-supplied-path|Photos\//)
  const restart = bind()
  assert.deepEqual(await restart('list'), { photos: [photo], next: null })
  assert.equal(calls.decode, 2)
  assert.equal(await restart('read', photo.id), asURL(frame()))
  const portrait = await restart('save', { image: asURL(frame(720, 1280)), view: '2d' })
  assert.equal(portrait.thumbnail, asURL(frame(180, 320)))
  assert.equal(portrait.pose, 'neutral')
  assert.equal(portrait.selfie, false)
})

test('gallery pagination uses stable newest-first IDs and distinct files even for burst captures', async (t) => {
  const { invoke, dir, calls } = await setup(t)
  const saved = await Promise.all(
    ['neutral', 'peace', 'flex', 'wave'].map((pose) => invoke('save', { ...shot, pose, view: 'first' }))
  )
  assert.equal(new Set(saved.map((p) => p.id)).size, 4)
  const first = await invoke('list', { limit: 2 })
  assert.deepEqual(first.photos, saved.slice(2).reverse())
  assert.equal(first.next, saved[2].id)
  await invoke('save', shot)
  assert.deepEqual(await invoke('list', { before: first.next, limit: 2 }), {
    photos: saved.slice(0, 2).reverse(),
    next: null,
  })
  assert.equal(calls.decode, 5, 'thumbnail cache avoids repeated native decoding')
  assert.equal((await fs.readdir(dir)).length, 5)
  for (const options of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { before: '/tmp/photo.jpg' }]) {
    await assert.rejects(invoke('list', options))
  }
})

test('photo IPC rejects untrusted senders and invalid data before decoding', async (t) => {
  const { invoke, nativeImage, calls, dir } = await setup(t)
  for (const action of ['save', 'list', 'read', 'reveal', 'trash']) {
    await assert.rejects(invoke(action, shot, {}), /unavailable/)
  }
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' })
  for (const bad of [
    { pose: '../../other' },
    { pose: 'wave\n' },
    { view: '2d/other' },
    { selfie: 1 },
    { image: 'data:image/png;base64,iVBORw0KGgo=' },
    { image: 'https://example.org/picture.jpg' },
    { image: prefix + 'A'.repeat(7100000) },
    { image: asURL(frame()) + '!' },
    { image: asURL(Buffer.alloc(20)) },
    { image: asURL(frame(2561, 5)) },
    { image: asURL(frame(0, 720)) },
    { image: asURL(frame(640, 65535)) },
  ]) {
    await assert.rejects(invoke('save', { ...shot, ...bad }), /Could not save/)
  }
  assert.equal(calls.decode, 0)
  nativeImage.createFromBuffer = () => fakeImage(9000, 9000)
  await assert.rejects(invoke('save', shot))
  nativeImage.createFromBuffer = () => {
    throw Error('hidden-sensitive-errors')
  }
  await assert.rejects(invoke('save', shot), (e) => !e.message.includes('hidden-sensitive-errors'))
  assert.deepEqual(await fs.readdir(dir), [])
})

test('only a selected existing picture can be revealed or moved to Trash', async (t) => {
  const { invoke, dir, calls } = await setup(t)
  const keep = await invoke('save', shot)
  const selected = await invoke('save', shot)
  const path = join(dir, selected.id + '.jpg')
  assert.equal(await invoke('reveal', selected.id), true)
  assert.deepEqual(calls.shown, [path])
  assert.equal(await invoke('trash', selected.id), true)
  assert.deepEqual(calls.trashed, [path])
  for (const action of ['read', 'reveal', 'trash']) {
    for (const id of ['../other.jpg', null, { id: keep.id }, keep.id + '\n', path, selected.id])
      await assert.rejects(invoke(action, id))
  }
  assert.deepEqual(calls.shown, [path])
  assert.deepEqual(calls.trashed, [path])
  assert.deepEqual(await invoke('list'), { photos: [keep], next: null })
})

test('replaced images, symlinks and unrelated files are isolated without breaking other photos', async (t) => {
  const { profile, dir, invoke, calls } = await setup(t)
  const keep = await invoke('save', shot)
  const altered = await invoke('save', shot)
  const linked = await invoke('save', shot)
  const external = join(profile, 'outside.jpg')
  await fs.writeFile(external, frame())
  await fs.writeFile(join(dir, 'unrelated.jpg'), frame())
  await fs.writeFile(join(dir, altered.id + '.jpg'), frame(24, 24))
  await fs.unlink(join(dir, linked.id + '.jpg'))
  await fs.link(external, join(dir, linked.id + '.jpg'))
  const rejected = [linked.id, altered.id]
  if (process.platform !== 'win32') {
    const redirect = await invoke('save', shot)
    await fs.unlink(join(dir, redirect.id + '.jpg'))
    await fs.symlink(external, join(dir, redirect.id + '.jpg'))
    rejected.push(redirect.id)
  }
  for (const id of rejected) {
    for (const action of ['read', 'reveal', 'trash']) await assert.rejects(invoke(action, id))
  }
  assert.deepEqual(await invoke('list'), { photos: [keep], next: null })
  assert.equal(calls.shown.length + calls.trashed.length, 0)
  assert.deepEqual(await fs.readFile(external), frame())
})

test(
  'a redirected Photos directory cannot receive captures',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { profile, dir, invoke } = await setup(t)
    const other = join(profile, 'other')
    await fs.mkdir(other)
    await fs.symlink(other, dir)
    await assert.rejects(invoke('save', shot))
    await assert.rejects(invoke('list'))
    assert.deepEqual(await fs.readdir(other), [])
  }
)

test('throne room photographs reopen alongside existing desk photographs', async (t) => {
  const { invoke, bind } = await setup(t)
  const old = await invoke('save', shot)
  const palace = await invoke('save', { view: 'palace', image: shot.image })
  const again = bind()
  assert.equal(palace.view, 'palace')
  assert.deepEqual((await again('list')).photos, [palace, old])
  assert.equal(await again('read', palace.id), asURL(frame()))
})
