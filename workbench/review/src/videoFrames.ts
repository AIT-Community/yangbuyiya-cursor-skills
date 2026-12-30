import type { Images, Video, Anchor, Visual } from './model'
import { capture } from './model'

// A shared decoder would make the comparison panes seek each other.
// Only the visible boards and explicit snapshot requests need moving pixels.
export function videoFrames(refresh: () => void) {
  const pool = new Map<string, HTMLVideoElement>()
  let last: Images | undefined,
    result: Images = {}
  let disposed = false
  function sources(images: Images) {
    if (last === images) return result
    last = images
    result = { ...images }
    for (const [key, value] of Object.entries(images))
      if (value instanceof HTMLVideoElement) {
        result[key] = (el: Visual) => {
          const id = key + '|' + el.id
          let stream = pool.get(id)
          if (!stream) {
            stream = document.createElement('video')
            stream.muted = true
            stream.playsInline = true
            stream.preload = 'auto'
            stream.onloadeddata = stream.onseeked = () => {
              if (!disposed) refresh()
            }
            stream.src = value.src
            pool.set(id, stream)
          }
          return stream
        }
      }
    return result
  }
  function dispose() {
    disposed = true
    for (const film of pool.values()) {
      film.onseeked = film.onloadeddata = null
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
