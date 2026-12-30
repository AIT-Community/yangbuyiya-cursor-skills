import type { Video } from './model'
type Track = { audio: HTMLAudioElement; start: number; end: number; offset: number; started: boolean }
export class Soundtrack {
  tracks: Track[] = []
  constructor(private warn: (msg: string) => void) {}
  load(v?: Video) {
    this.stop()
    this.tracks = []
    if (!v) return
    const add = (id: string, start: number, end: number, offset: number) => {
      const audio = new Audio('./media?id=' + encodeURIComponent(id))
      audio.preload = 'auto'
      this.tracks.push({ audio, start, end, offset, started: false })
    }
    if (v.audio) {
      const clip = v.audioClip
      add(v.audio, clip?.start || 0, clip?.end ?? v.duration, clip?.inPoint || 0)
    }
    for (const click of v.cursor?.clicks || [])
      if (click.sound) {
        add(click.sound, Math.ceil(click.at * v.fps - 1e-8) / v.fps + (click.soundOffset || 0), v.duration, 0)
      }
  }
  stop() {
    for (const t of this.tracks) {
      t.audio.pause()
      t.started = false
    }
  }
  sync(time: number, speed: number, muted: boolean) {
    for (const track of this.tracks) {
      const { audio, start, end, offset } = track
      if (time < start || time >= end) {
        if (track.started) {
          audio.pause()
          track.started = false
        }
        continue
      }
      audio.muted = muted
      const local = time - start + offset
      if (!track.started) {
        track.started = true
        if (local >= audio.duration) continue
        audio.currentTime = local
        audio.playbackRate = speed
        void audio.play().catch((e) => {
          if (e.name !== 'AbortError') this.warn('音频无法播放，请检查文件')
        })
      } else if (!audio.paused && Math.abs(audio.currentTime - local) > 0.12) audio.currentTime = local
    }
  }
}
