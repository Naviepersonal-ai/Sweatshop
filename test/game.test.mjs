import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bindGame } from '../desktop/game.cjs'
import * as io from '../server/files.mjs'
import { preferenceId } from '../web/preferences.js'

function tempProfile(t) {
  const profile = mkdtempSync(join(tmpdir(), 'office-game-'))
  t.after(() => rmSync(profile, { recursive: true, force: true }))
  return profile
}

function launch(profile, files = io) {
  const ipcMain = new EventEmitter()
  const sender = {}
  bindGame({ ipcMain, profile, io: files, trusted: (e) => e.sender === sender })
  return {
    read(from = sender) {
      const e = { sender: from }
      ipcMain.emit('game:read', e)
      return e.returnValue
    },
    save(key, value, from = sender) {
      ipcMain.emit('game:save', { sender: from }, key, value)
    },
  }
}

test('only the trusted office can read or change settings in its profile across launches', (t) => {
  const profile = tempProfile(t)
  const game = launch(profile)
  const settings = {
    closedLive: [preferenceId('claude:private-room')],
    closedDemo: [preferenceId('codex:c1')],
    breaks: [preferenceId('claude:private-room:worker:123')],
  }
  assert.deepEqual(game.read(), {})
  for (const [key, value] of Object.entries(settings)) game.save(key, value)
  assert.deepEqual(game.read({}), {})
  game.save('closedLive', [], {})
  assert.deepEqual(game.read(), settings)
  assert.deepEqual(readdirSync(profile), ['game.json'])
  assert.deepEqual(io.readConfig(join(profile, 'game.json')), settings)
  assert.deepEqual(launch(profile).read(), settings)
  assert.deepEqual(launch(tempProfile(t)).read(), {})
})

test('game IPC accepts only bounded lists of opaque IDs', (t) => {
  const profile = tempProfile(t)
  const game = launch(profile)
  const id = preferenceId('codex:private-session')
  for (const [key, value] of [
    ['companion', true],
    ['history', ['private chat']],
    ['__proto__', []],
    [['closedLive'], [id]],
    ['closedLive', id],
    ['closedLive', [id, 'codex:private-session']],
    ['closedDemo', [null]],
    ['breaks', [id.slice(1)]],
    ['breaks', Array(1)],
  ])
    game.save(key, value)
  for (const key of ['closedLive', 'closedDemo', 'breaks']) {
    game.save(key, Array(key === 'breaks' ? 8193 : 513).fill(id))
  }
  assert.deepEqual(game.read(), {})
  assert.deepEqual(readdirSync(profile), [])
  for (const key of ['closedLive', 'closedDemo', 'breaks']) {
    const ids = Array(key === 'breaks' ? 8192 : 512).fill(id)
    game.save(key, ids)
    assert.equal(launch(profile).read()[key].length, ids.length)
  }
})

test('retired and invalid fields are dropped without losing closed tabs or break history', (t) => {
  const profile = tempProfile(t)
  const file = join(profile, 'game.json')
  const settings = {
    closedLive: [preferenceId('claude:private-room')],
    breaks: [preferenceId('claude:private-room:worker:123')],
  }
  io.atomic(
    file,
    io.pretty({
      ...settings,
      companion: true,
      closedDemo: ['codex:private-session'],
      chat: 'private chat',
    })
  )
  const game = launch(profile)
  assert.deepEqual(game.read(), settings)
  game.save('closedDemo', [])
  assert.deepEqual(io.readConfig(file), { ...settings, closedDemo: [] })
})

test('a read-only profile keeps changes in memory and a damaged file is never overwritten', (t) => {
  const profile = tempProfile(t)
  const file = join(profile, 'game.json')
  const closed = [preferenceId('codex:private-session')]
  launch(profile).save('closedLive', closed)
  const game = launch(profile, {
    ...io,
    atomic() {
      throw new Error('read-only')
    },
  })
  assert.deepEqual(game.read(), { closedLive: closed })
  game.save('closedLive', [])
  assert.deepEqual(game.read(), { closedLive: [] })
  assert.deepEqual(launch(profile).read(), { closedLive: closed })

  writeFileSync(file, '{')
  const damaged = launch(profile)
  assert.deepEqual(damaged.read(), {})
  damaged.save('closedLive', closed)
  assert.deepEqual(damaged.read(), { closedLive: closed })
  assert.equal(readFileSync(file, 'utf8'), '{')
})
