import type { Video, Motion, Span } from './model'
export type Kind = '画面' | '鼠标' | '字幕' | '音频' | '音乐' | '点击'
export type Item = {
  kind: Kind
  id: string
  index: number
  title: string
  start: number
  end: number
  locked?: boolean
}
export type Edge = 'left' | 'move' | 'right'
const round = (x: number) => Math.round(x * 1e7) / 1e7
export function moveTiming(m: Motion, from: Span, to: Span) {
  const [start, end] = from,
    [a, b] = to
  const duration = end - start
  const drag = m.type === 'drag'
  if (drag && Math.abs(b - a - duration) > 1e-6) throw Error('惯性拖拽含停留和摆动，请在动作面板调整每程时间')
  const fixed = [
    0,
    ...(m.via || []).filter((p) => !Array.isArray(p) && p.fixed).map((p) => (Array.isArray(p) ? 0 : p.at!)),
    duration,
  ]
  const dest = [0, ...fixed.slice(1, -1).map((t) => t + start - a), b - a]
  if (dest.some((x, i) => i && !(x > dest[i - 1]))) throw Error('调整会越过固定途经点，请缩小范围')
  function map(t: number) {
    const i = Math.max(
      1,
      fixed.findIndex((x) => x >= t - 1e-8),
    )
    return round(dest[i - 1] + ((t - fixed[i - 1]) * (dest[i] - dest[i - 1])) / (fixed[i] - fixed[i - 1]))
  }
  if (!drag) {
    m.duration = round(b - a)
    for (const point of m.via || []) {
      if (Array.isArray(point)) {
        if (point[2] != null) point[2] = map(point[2])
      } else if (point.at != null) point.at = map(point.at)
    }
    for (const bend of m.bends || [])
      for (const key of ['at', 'from', 'to'] as const) bend[key] = map(bend[key])
  }
  if (drag && m.at != null) m.at = a
  if (!drag || m.start != null) m.start = a
}

export function adjust(video: Video, item: Item, edge: Edge, delta: number): Video {
  if (item.locked) throw Error('片段已锁定')
  const v = structuredClone(video)
  const { index: i, start, end } = item
  const a = edge === 'right' ? start : round(start + delta),
    b = edge === 'left' ? end : round(end + delta)
  if (a < 0 || b > v.duration + 1e-7 || (item.kind !== '点击' && b - a < 1 / v.fps - 1e-7))
    throw Error('片段超出时间范围或不足一帧')
  function trim(source: { inPoint?: number }, id?: string) {
    const offset = (source.inPoint ?? 0) + (edge === 'left' ? a - start : 0)
    const length = v.assets?.find((x) => x.id === id)?.duration
    if (offset < -1e-8 || (length != null && offset + b - a > length + 1e-8))
      throw Error('裁剪超出原始素材长度')
    return Math.max(0, Math.round(offset * 1e9) / 1e9)
  }
  switch (item.kind) {
    case '点击':
      v.cursor!.clicks![i].at = a
      break
    case '鼠标':
      moveTiming(v.cursor!.motions![i], [start, end], [a, b])
      break
    case '字幕':
      Object.assign(v.cues![i], { start: a, end: b })
      break
    case '音频': {
      const clip = v.audioClip ?? { start, end, inPoint: 0 }
      clip.inPoint = trim(clip, v.audio)
      v.audioClip = { ...clip, start: a, end: b }
      break
    }
    case '音乐': {
      const music = v.music
      if (!music || music.asset !== item.id) throw Error('配乐已更换，请重新选取')
      const inPoint = trim(music, music.asset)
      if (edge === 'left') music.inPoint = inPoint
      music.start = a
      music.end = b
      // Preserve the untouched end first when a trim no longer fits both fades.
      const fades = edge === 'left' ? (['fadeOut', 'fadeIn'] as const) : (['fadeIn', 'fadeOut'] as const)
      let remaining = round(b - a)
      for (const key of fades) {
        const fade = music[key]
        if (fade === undefined) continue
        music[key] = Math.min(fade, remaining)
        remaining = Math.max(0, Math.round((remaining - music[key]) * 1e9) / 1e9)
      }
      break
    }
    case '画面': {
      const scene = v.scenes[i],
        el = scene.elements.find((e) => e.id === item.id)!
      if (a < scene.start || b > scene.end + 1e-6) throw Error('画面元素不能超出所属分镜')
      if (el.type === 'video') el.inPoint = trim(el, el.asset)
      for (const sequence of Object.values(el.keyframes || {})) {
        let prev = -Infinity
        for (const k of sequence) {
          if (!k.fixed) k.time = round(a + ((k.time - start) * (b - a)) / (end - start))
          if (k.time < a - 1e-6 || k.time > b + 1e-6 || k.time <= prev) throw Error('调整会越过固定关键帧')
          prev = k.time
        }
      }
      el.start = a
      el.end = b
      break
    }
  }
  return v
}
