// This is a local video sink only. Never send a stream, track label, frame or
// picker error to the office service, the game camera or the worker feed.
export function createWindowShare({ video, changed }) {
  const doc = video.ownerDocument
  const scope = doc.defaultView
  let current

  function release(stream) {
    for (const track of stream.getTracks()) track.stop()
  }

  function finish(job, message) {
    if (!job || current !== job) return
    current = null
    job.listeners.abort()
    if (job.stream) release(job.stream)
    else scope.officeShare?.cancel()
    video.pause()
    video.srcObject = null
    changed(message ? { state: 'error', message } : { state: 'idle' })
  }

  function stop() {
    finish(current)
  }

  async function start() {
    if (current || doc.hidden) return
    const media = scope.navigator.mediaDevices
    if (!media?.getDisplayMedia || scope.officeShare?.supported === false) {
      changed({ state: 'error', message: 'Open Sweatshop on Mac or in a browser with window sharing.' })
      return
    }

    const job = (current = { listeners: new AbortController(), stream: null })
    const options = { signal: job.listeners.signal }
    doc.addEventListener(
      'visibilitychange',
      () => {
        if (doc.hidden) stop()
      },
      options
    )
    scope.addEventListener('pagehide', stop, options)
    scope.addEventListener('office-share-stop', stop, options)
    changed({ state: 'picking' })
    if (current !== job) return
    try {
      // Keep focus on the office when the browser would otherwise switch to
      // a selected tab. Picker hints alone cannot restrict capture surfaces.
      const controller = scope.CaptureController && new scope.CaptureController()
      controller?.setFocusBehavior?.('no-focus-change')
      const stream = await media.getDisplayMedia({
        controller,
        audio: false,
        video: { displaySurface: 'window', frameRate: { max: 24 } },
        monitorTypeSurfaces: 'exclude',
        surfaceSwitching: 'exclude',
        selfBrowserSurface: 'exclude',
        systemAudio: 'exclude',
      })
      // The user may have left this desk while the picker was open.
      if (current !== job) return release(stream)
      job.stream = stream
      if (doc.hidden) return stop()
      const tracks = stream.getTracks()
      const track = tracks[0]
      if (
        tracks.length !== 1 ||
        track.kind !== 'video' ||
        !['window', 'browser'].includes(track.getSettings().displaySurface)
      )
        return finish(job, 'Choose a single app window or browser tab.')
      if (track.readyState === 'ended') return stop()
      track.addEventListener('ended', stop, options)
      stream.addEventListener('inactive', stop, options)
      video.addEventListener('error', () => finish(job, 'This window cannot be played.'), options)
      video.muted = true
      video.playsInline = true
      video.disablePictureInPicture = true
      video.disableRemotePlayback = true
      video.srcObject = stream
      await video.play()
      if (current === job) changed({ state: 'live' })
    } catch {
      finish(job, 'No window shared. Choose an open window or check screen sharing permissions.')
    }
  }
  return { start, stop }
}
