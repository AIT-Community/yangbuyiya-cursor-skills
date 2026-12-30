import { shallowRef, watch } from 'vue'
import type { Images, Video } from './model'
import { videoFrames } from './videoFrames'

// Seek a separate set of decoders, so sampling the strip can never move the live preview.
export function useFilm(
  source: () => Video | undefined,
  media: () => Images,
  times: (video: Video) => number[],
  width: number,
  density: () => number = () => 1,
) {
  const previews = shallowRef<string[]>([])
  watch(
    [source, media, density],
    ([video, images], _, cleanup) => {
      if (!video) {
        previews.value = []
        return
      }
      const stamps = times(video)
      const canvas = document.createElement('canvas')
      const scale = Math.min(width / video.width, (width * 1.35) / video.height)
      canvas.width = Math.max(1, Math.round(video.width * scale))
      canvas.height = Math.max(1, Math.round(video.height * scale))
      const ctx = canvas.getContext('2d')!
      ctx.scale(canvas.width / video.width, canvas.height / video.height)
      const placeholders = Object.fromEntries(
        Object.entries(images).filter(([, v]) => !(v instanceof HTMLVideoElement)),
      )
      function render(v: Video, t: number, src: Images) {
        window.ReviewPlayer.draw(ctx, v, t, src)
        return canvas.toDataURL('image/jpeg', 0.9)
      }
      const stills = stamps.map((t) => render(video, t, placeholders))
      previews.value = stills
      if (!video.assets?.some((a) => a.type === 'video' && images[a.id])) return
      const pool = videoFrames(() => {})
      let closed = false
      const timer = setTimeout(async () => {
        const src = pool.sources(images)
        try {
          for (const [i, t] of stamps.entries()) {
            if (closed) return
            window.ReviewPlayer.draw(ctx, video, t, src)
            await pool.ready()
            if (closed) return
            window.ReviewPlayer.draw(ctx, video, t, src)
            await pool.ready()
            if (closed) return
            stills[i] = render(video, t, src)
            previews.value = stills.slice()
          }
        } catch {
          // The normal asset check reports failures. Keep any successfully rendered thumbnails.
        } finally {
          pool.dispose()
        }
      }, 160)
      cleanup(() => {
        closed = true
        clearTimeout(timer)
        pool.dispose()
      })
    },
    { immediate: true },
  )
  return previews
}
