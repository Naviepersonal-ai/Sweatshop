import assert from 'node:assert/strict'
import { test } from 'node:test'
import { captureWindowStill, disposeWindowStill } from '../web/window-still.js'

function player(surface = 'window') {
  const draws = []
  const canvas = {
    getContext: () => ({ drawImage: (...args) => draws.push(args) }),
    remove() {
      this.removed = true
    },
  }
  const track = {
    kind: 'video',
    enabled: true,
    readyState: 'live',
    getSettings: () => ({ displaySurface: surface }),
  }
  const video = {
    ownerDocument: {
      createElement(tag) {
        assert.equal(tag, 'canvas')
        return canvas
      },
    },
    srcObject: { getTracks: () => [track] },
    readyState: 2,
    videoWidth: 640,
    videoHeight: 360,
  }
  return { video, track, canvas, draws }
}

test('one local frame fits inside 1920 × 1080 without cropping or upscaling', () => {
  for (const [width, height, w, h] of [
    [640, 360, 640, 360],
    [3840, 2160, 1920, 1080],
    [3840, 1600, 1920, 800],
    [1200, 2400, 540, 1080],
    [1, 8192, 1, 1080],
  ]) {
    const { video, draws, canvas } = player()
    video.videoWidth = width
    video.videoHeight = height
    assert.equal(captureWindowStill(video), canvas)
    assert.deepEqual([canvas.width, canvas.height], [w, h])
    assert.deepEqual(draws, [[video, 0, 0, w, h]])
  }
})

test('disposal releases the tab still without disturbing the original track', () => {
  const { video, track } = player('browser')
  const still = captureWindowStill(video)
  disposeWindowStill(still)
  disposeWindowStill(still)
  assert.deepEqual([still.width, still.height, still.removed], [0, 0, true])
  assert.equal(track.enabled, true)
  assert.equal(video.srcObject.getTracks()[0], track)
})

test('reject missing, hidden, unready or ended video and invalid frame sizes', () => {
  assert.throws(() => captureWindowStill(null))
  for (const change of [
    { srcObject: null },
    { ownerDocument: { hidden: true } },
    { hidden: true },
    { readyState: 1 },
    { paused: true },
    { ended: true },
    { error: true },
    { videoWidth: 0 },
    { videoHeight: NaN },
    { videoHeight: Infinity },
  ]) {
    const { video, draws } = player()
    assert.throws(() => captureWindowStill({ ...video, ...change }), /shared window/)
    assert.equal(draws.length, 0)
  }
})

test('reject whole screens, extra tracks and unavailable capture sources', () => {
  for (const change of [
    { getSettings: () => ({ displaySurface: 'monitor' }) },
    { getSettings: () => ({}) },
    { kind: 'audio' },
    { enabled: false },
    { muted: true },
    { readyState: 'ended' },
  ]) {
    const { track, video, draws } = player()
    Object.assign(track, change)
    assert.throws(() => captureWindowStill(video), /shared window/)
    assert.equal(draws.length, 0)
  }
  const { video, track } = player()
  video.srcObject.getTracks = () => [track, { kind: 'audio' }]
  assert.throws(() => captureWindowStill(video), /shared window/)
})

test('drawing failures release the backing pixels and expose no system error details', () => {
  const { video, canvas } = player()
  canvas.getContext = () => ({
    drawImage() {
      throw Error('PRIVATE SOURCE TITLE')
    },
  })
  assert.throws(() => captureWindowStill(video), { message: 'Couldn’t capture this frame. Try again.' })
  assert.deepEqual([canvas.width, canvas.height, canvas.removed], [0, 0, true])
})
