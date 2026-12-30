import type { Video, Scene, Transition, Visual } from './model'
import { releaseTime } from '../runtime/studio-check.mjs'

export function limitAt(
  v: Video,
  i: number,
  range: (m: NonNullable<NonNullable<Video['cursor']>['motions']>[number]) => { start: number; end: number },
) {
  const s = v.scenes[i],
    next = v.scenes[i + 1]
  if (!s || !next || Math.abs(s.end - next.start) > 1e-8) return 0
  const cut = s.end
  let margin = Math.min(
    cut - s.start - (v.scenes[i - 1]?.transition?.duration ?? 0) / 2,
    next.end - cut - (next.transition?.duration ?? 0) / 2,
  )
  for (const c of v.cursor?.clicks ?? []) {
    const t = Math.ceil(c.at * v.fps - 1e-8) / v.fps
    margin = Math.min(margin, Math.abs(cut - t) - (t <= cut ? 4 / 30 : 1 / v.fps))
  }
  for (const m of v.cursor?.motions ?? []) {
    if (m.type !== 'drag') continue
    const { start, end } = range(m)
    const release = releaseTime(m)
    margin = Math.min(margin, Math.max(start - cut, cut - end - release))
  }
  return Math.max(0, (Math.floor(margin * v.fps + 1e-6) * 2) / v.fps)
}
export function firstPair(left: Visual[], right: Visual[]) {
  for (const old of left) {
    const same = right.find(
      (n) =>
        n.type === old.type &&
        ((n.name && n.name === old.name) ||
          (n.text && n.text === old.text) ||
          (n.asset && n.asset === old.asset) ||
          (n.component && n.component === old.component)),
    )
    if (same) return { source: old.id, target: same.id }
  }
  return { source: left[0]?.id, target: right[0]?.id }
}
export const cutAt = (s: Scene, tr: Transition): [number, number] => [
  s.end - tr.duration / 2,
  s.end + tr.duration / 2,
]
