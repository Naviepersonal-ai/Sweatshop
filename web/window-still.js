// Snapshot only a frame already playing in the user's chosen local window.
// The caller owns the resulting canvas and the lifetime of the video stream.
export function captureWindowStill(video) {
  const doc = video?.ownerDocument
  const tracks = video?.srcObject?.getTracks?.() ?? []
  const track = tracks[0]
  if (
    !doc ||
    doc.hidden ||
    video.hidden ||
    video.paused ||
    video.ended ||
    video.error ||
    !(video.readyState >= 2) ||
    tracks.length !== 1 ||
    track.kind !== 'video' ||
    track.readyState !== 'live' ||
    !track.enabled ||
    track.muted ||
    !['window', 'browser'].includes(track.getSettings().displaySurface)
  )
    throw Error('Wait for your shared window to start playing.')

  const { videoWidth: width, videoHeight: height } = video
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error('The shared window has no picture yet.')

  const scale = Math.min(1, 1920 / width, 1080 / height)
  const canvas = doc.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  try {
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx || ctx.isContextLost?.()) throw Error()
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas
  } catch {
    disposeWindowStill(canvas)
    throw Error('Couldn’t capture this frame. Try again.')
  }
}

export function disposeWindowStill(canvas) {
  if (!canvas) return
  canvas.width = canvas.height = 0
  canvas.remove()
}
