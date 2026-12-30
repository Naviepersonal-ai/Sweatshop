// A local, muted sink. Never send a track, frame, window name or exception
// text to the office service, worker feed, model or game camera.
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
    clearTimeout(job.playbackTimeout)
    clearTimeout(job.coverTimeout)
    clearTimeout(job.pickTimeout)
    if (job.stream) release(job.stream)
    else scope.officeShare?.cancel()
    video.pause()
    video.srcObject = null
    changed(message ? { state: 'error', message } : { state: 'idle' })
  }

  function stop() {
    finish(current)
  }

  // An overlapping editor makes Electron report the office document as
  // hidden on Mac, even while the OS picker is waiting for a selection.
  // Only the native host can distinguish this from Cmd-H or minimizing.
  async function visibility(job) {
    if (current !== job) return
    const revision = ++job.revision
    clearTimeout(job.coverTimeout)
    if (!doc.hidden) {
      if (job.track) {
        job.track.enabled = true
        play(job)
      }
      return
    }
    const desktop = scope.officeShare
    if (!desktop?.isShown) return stop()
    if (job.track) {
      job.track.enabled = false
      video.pause()
      clearTimeout(job.playbackTimeout)
      job.coverTimeout = setTimeout(() => {
        finish(job, 'Sharing stopped while Sweatshop was covered. Choose Watch my window to reconnect.')
      }, 30000)
    }
    let shown = false
    try {
      shown = await desktop.isShown()
    } catch {}
    if (current === job && job.revision === revision && !shown) stop()
  }

  async function play(job) {
    const revision = job.revision
    const active = () => current === job && job.revision === revision && !doc.hidden
    try {
      if (video.srcObject !== job.stream) video.srcObject = job.stream
      clearTimeout(job.playbackTimeout)
      job.playbackTimeout = setTimeout(() => {
        if (active()) finish(job, 'No video arrived. Restore the window and choose it again.')
      }, 10000)
      await video.play()
      if (!active()) return
      clearTimeout(job.playbackTimeout)
      changed({ state: 'live' })
    } catch {
      if (active()) finish(job, 'Video playback failed. Restore the window and try again.')
    }
  }

  async function start() {
    if (current || doc.hidden) return
    const desktop = scope.officeShare
    const media = scope.navigator.mediaDevices
    if (!media?.getDisplayMedia || desktop?.supported === false) {
      changed({ state: 'error', message: 'Open Sweatshop on Mac or in a browser with window sharing.' })
      return
    }

    const job = (current = { listeners: new AbortController(), revision: 0, stream: null })
    const options = { signal: job.listeners.signal }
    doc.addEventListener('visibilitychange', () => visibility(job), options)
    scope.addEventListener('pagehide', stop, options)
    scope.addEventListener('office-share-stop', stop, options)
    changed({ state: 'picking' })
    if (current !== job) return
    job.pickTimeout = setTimeout(() => {
      finish(job, 'No window was selected. Close the picker and try Watch my window again.')
    }, 90000)
    try {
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
      if (current !== job) return release(stream)
      clearTimeout(job.pickTimeout)
      job.stream = stream
      const tracks = stream.getTracks()
      const track = tracks[0]
      if (
        tracks.length !== 1 ||
        track.kind !== 'video' ||
        !['window', 'browser'].includes(track.getSettings().displaySurface)
      )
        return finish(job, 'Choose a single app window or browser tab.')
      const ended = () => finish(job, 'Window sharing ended. Choose Watch my window to reconnect.')
      if (track.readyState === 'ended') return ended()
      job.track = track
      track.addEventListener('ended', ended, options)
      stream.addEventListener('inactive', ended, options)
      video.addEventListener('error', () => finish(job, 'This window cannot be played.'), options)
      video.muted = true
      video.playsInline = true
      video.disablePictureInPicture = true
      video.disableRemotePlayback = true
      if (doc.hidden) return visibility(job)
      await play(job)
    } catch (error) {
      if (current !== job) return
      if (job.stream) return finish(job, 'Video playback failed. Restore the window and try again.')
      let outcome
      try {
        outcome = await desktop?.outcome()
      } catch {}
      if (outcome === 'cancel') return finish(job)
      if (outcome === 'restricted')
        return finish(
          job,
          'macOS restricts window sharing on this Mac. Worker activity is still available.'
        )
      if (outcome === 'system')
        return finish(
          job,
          'No window video. Select the editor and confirm Share, or check Office → Window sharing.'
        )
      if (outcome === 'capture' || error?.name === 'NotReadableError')
        return finish(job, 'Couldn’t read that window. Restore it or choose a different window.')
      if (outcome === 'unavailable')
        return finish(job, 'The window chooser couldn’t open. Reopen Sweatshop and try again.')
      if (outcome === 'request' || error?.name === 'InvalidStateError')
        return finish(job, 'Bring Sweatshop to the front and click Watch my window again.')
      if (error?.name === 'NotAllowedError')
        return finish(job, 'No window selected. Click Watch my window to try again.')
      finish(job, 'Couldn’t start video. Choose an open window and try again.')
    }
  }
  return { start, stop }
}
