import type { Video } from './model'
import { musicEnvelope } from '../runtime/mix.mjs'
type Track = {
  audio: HTMLAudioElement
  start: number
  end: number
  offset: number
  gain: (time: number) => number
  click: boolean
  blocked?: boolean
  started: boolean
}
export class Soundtrack {
  tracks: Track[] = []
  private last?: number
  constructor(private warn: (msg: string) => void) {}
  load(v?: Video) {
    this.stop()
    this.tracks = []
    if (!v) return
    const add = (
      id: string,
      start: number,
      end: number,
      offset: number,
      gain: Track['gain'],
      click = false,
    ) => {
      const audio = new Audio('./media?id=' + encodeURIComponent(id))
      audio.preload = 'auto'
      this.tracks.push({ audio, start, end, offset, gain, click, started: false })
    }
    if (v.audio) {
      const clip = v.audioClip
      add(v.audio, clip?.start || 0, clip?.end ?? v.duration, clip?.inPoint || 0, () => v.audioVolume ?? 1)
    }
    if (v.music) {
      const m = v.music
      add(m.asset, m.start, m.end, m.inPoint ?? 0, musicEnvelope(v))
    }
    for (const click of v.cursor?.clicks || [])
      if (click.sound) {
        add(
          click.sound,
          Math.ceil(click.at * v.fps - 1e-8) / v.fps + (click.soundOffset || 0),
          v.duration,
          0,
          () => v.effectsVolume ?? 1,
          true,
        )
      }
  }
  stop() {
    this.last = undefined
    for (const t of this.tracks) {
      t.audio.pause()
      t.started = false
      t.blocked = false
    }
  }
  sync(time: number, speed: number, muted: boolean) {
    let active = 0,
      paused = 0,
      blocked = 0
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
      const volume = track.gain(time)
      if (volume !== audio.volume) audio.volume = Math.min(1, Math.max(volume, 0))
      // A click may last less than one refresh. Keep its attack on a natural
      // crossing, but never replay an old click after seeking forward.
      const crossing = track.click && this.last != null && this.last < start && time - start < 0.08
      const local = crossing ? 0 : time - start + offset
      if (!track.started) {
        track.started = true
        if (local >= audio.duration) continue
        audio.currentTime = local
        audio.playbackRate = speed
        void audio.play().catch((e) => {
          if (e.name !== 'AbortError' && track.started) {
            track.blocked = true
            this.warn(
              e.name === 'NotAllowedError' ? '浏览器阻止了声音，请点击播放重试' : '音频无法播放，请检查文件',
            )
          }
        })
      } else if (!audio.paused && Math.abs(audio.currentTime - local) > 0.12) audio.currentTime = local
      if (track.blocked || audio.error) blocked++
      else if (volume > 0 && !audio.ended) {
        if (audio.paused || audio.readyState < 2) paused++
        else active++
      }
    }
    this.last = time
    if (muted) return '已静音'
    if (blocked) return '音频受阻'
    if (active) return '音频播放中'
    if (paused) return '音频加载中'
    return '当前无声'
  }
}
