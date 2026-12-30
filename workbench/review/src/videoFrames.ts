import type { Images, Video, Anchor, Visual } from './model'
import { capture } from './model'

// A shared decoder would make the comparison panes seek each other.
// Only the visible boards and explicit snapshot requests need moving pixels.
export function videoFrames(
  refresh: () => void,
  sync?: (stream: HTMLVideoElement, sceneTime: number, mediaTime: number) => void,
) {
  const pool = new Map<string, HTMLVideoElement>()
  let last: Images | undefined,
    result: Images = {}
  let disposed = false
  function redraw() {
    if (!disposed) refresh()
  }
  function sources(images: Images) {
    if (last === images) return result
    last = images
    result = { ...images }
    for (const [key, value] of Object.entries(images))
      if (value instanceof HTMLVideoElement) {
        result[key] = (el: Visual, sceneTime, mediaTime) => {
          const id = key + '|' + el.id
          let stream = pool.get(id)
          if (!stream) {
            stream = document.createElement('video')
            stream.muted = true
            stream.playsInline = true
            stream.preload = 'auto'
            stream.onloadeddata = stream.onseeked = redraw
            if (sync) stream.onerror = redraw
            stream.src = value.src
            pool.set(id, stream)
          }
          sync?.(stream, sceneTime, mediaTime)
          return stream
        }
      }
    return result
  }
  function dispose() {
    disposed = true
    for (const film of pool.values()) {
      film.onseeked = film.onloadeddata = film.onerror = null
      film.removeAttribute('src')
      film.load()
    }
    pool.clear()
  }
  async function ready() {
    await Promise.all(
      [...pool.values()].map(
        (stream) =>
          new Promise<void>((resolve, reject) => {
            if (!stream.seeking && stream.readyState >= 2) return resolve()
            const timer = window.setTimeout(() => finish(true), 10000)
            function finish(error = false) {
              clearTimeout(timer)
              stream.removeEventListener('loadeddata', onframe)
              stream.removeEventListener('seeked', onframe)
              if (error) reject(Error('视频帧不可用，请核对素材后重试'))
              else resolve()
            }
            function onframe() {
              if (!stream.seeking && stream.readyState >= 2) finish()
            }
            stream.addEventListener('loadeddata', onframe)
            stream.addEventListener('seeked', onframe)
            stream.onerror = () => finish(true)
          }),
      ),
    )
  }
  return { sources, dispose, ready }
}

// Only interactive boards play media. Captures and thumbnails use their own
// paused decoders and wait for exact frames via ready().
export function videoPreview(refresh: () => void) {
  let time = 0
  let speed = 0
  let buffer: HTMLCanvasElement | undefined
  const visible = new Set<HTMLVideoElement>()
  const playing = new Set<HTMLVideoElement>()
  const blocked = new WeakSet<HTMLVideoElement>()
  const frames = videoFrames(refresh, (stream, sceneTime, mediaTime) => {
    visible.add(stream)
    // A transition holds the incoming first frame or outgoing last frame.
    // Seek those frames and paused edits independently of the playback clock.
    if (!speed || sceneTime !== time || stream.error || blocked.has(stream)) {
      const seek = !stream.paused || Math.abs(stream.currentTime - mediaTime) > 0.001
      if (!stream.paused) stream.pause()
      // Fractional frame boundaries can round down to the previous frame in
      // the decoder. Stay just inside the frame and within the player's 1 ms tolerance.
      if (seek && !stream.error) stream.currentTime = mediaTime + 0.0001
      return
    }
    if (stream.playbackRate !== speed) stream.playbackRate = speed
    if (!stream.seeking && Math.abs(stream.currentTime - mediaTime) > 0.1)
      stream.currentTime = mediaTime
    if (stream.paused && !stream.ended) {
      void stream.play().catch((error) => {
        if (error.name !== 'AbortError') blocked.add(stream)
      })
    }
    playing.add(stream)
  })

  function draw(canvas: HTMLCanvasElement, video: Video, images: Images, t: number, rate: number) {
    time = t
    speed = rate
    visible.clear()
    const ctx = canvas.getContext('2d')!
    const hasVideo = video.assets?.some((asset) => asset.type === 'video')
    if (hasVideo) {
      buffer ??= document.createElement('canvas')
      if (buffer.width !== video.width) buffer.width = video.width
      if (buffer.height !== video.height) buffer.height = video.height
    } else buffer = undefined
    window.ReviewPlayer.draw(buffer?.getContext('2d') ?? ctx, video, t, frames.sources(images))
    for (const stream of playing) {
      if (!visible.has(stream)) stream.pause()
      if (stream.paused) playing.delete(stream)
    }
    // Commit a whole composite, including its overlays, only after decoding.
    // A failed source must still show the player's missing-media placeholder.
    if (!buffer) return
    for (const stream of visible) {
      if (!stream.error && (stream.seeking || stream.readyState < 2)) return
    }
    ctx.drawImage(buffer, 0, 0)
  }
  return { draw, dispose: frames.dispose }
}

export async function frameCapture(video: Video, a: Anchor, images: Images) {
  if (!video.assets?.some((x) => x.type === 'video')) return capture(video, a, images)
  const frames = videoFrames(() => {})
  try {
    const draw = () => capture(video, a, frames.sources(images))
    draw()
    await frames.ready()
    draw()
    await frames.ready()
    return draw()
  } finally {
    frames.dispose()
  }
}
