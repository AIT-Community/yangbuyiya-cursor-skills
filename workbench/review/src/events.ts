import type { Video, Transition, Motion } from './model'

export type ActionEntry = {
  id: string
  kind: 'move' | 'click' | 'grab' | 'release' | 'cut' | 'camera'
  name: string
  time: number
  end: number
}
export const transitionNames: Record<Transition['type'], string> = {
  slide: '平移',
  reveal: '拉幕',
  card: '卡片',
  throw: '甩出',
  cover: '覆盖',
  shared: '共享元素',
}
export function subject(v: Video, id?: string | null) {
  if (!id) return ''
  for (const scene of v.scenes) {
    const group = scene.groups?.find((g) => g.id === id)
    if (group) return group.name
    const obj = scene.elements.find((o) => o.id === id)
    if (obj) return obj.name || obj.text || id
  }
  return id
}
export function movement(v: Video, m: Motion) {
  if (m.name) return m.name
  if (m.type === 'drag')
    return (
      { move: '拖动', enter: '拖入', exit: '拖出', throw: '甩出', discard: '丢弃', snap: '吸附' }[
        m.effect || 'move'
      ] +
      ' ' +
      subject(v, m.target)
    )
  if (m.type === 'figureEight') return '八字环绕'
  if (typeof m.to === 'string') return '移至 ' + subject(v, m.to)
  if (m.curve === 'exit') return '离开画面'
  if (m.via?.length || m.bends?.length) return '沿曲线移动'
  if (m.gesture === 'pen') return '画笔指引'
  return '移动指针'
}
export function actionEntries(v: Video): ActionEntry[] {
  const rows: ActionEntry[] = []
  for (const m of v.cursor?.motions ?? []) {
    const { start, end } = window.ReviewPlayer.motionRange(m)
    const name = movement(v, m)
    rows.push({ id: m.id, name, kind: m.type === 'drag' ? 'grab' : 'move', time: start, end })
    if (m.type === 'drag')
      rows.push({
        id: m.id,
        name: '松开 ' + (subject(v, m.target) || '抓手'),
        kind: 'release',
        time: end,
        end,
      })
  }
  for (const c of v.cursor?.clicks ?? []) {
    const t = window.ReviewPlayer.eventTime(c.at, v.fps)
    rows.push({
      id: c.id,
      name: c.name || '点击 ' + (subject(v, c.target) || '画面'),
      kind: 'click',
      time: t,
      end: t,
    })
  }
  for (const s of v.scenes) {
    if (s.transition)
      rows.push({
        id: s.id,
        kind: 'cut',
        name: transitionNames[s.transition.type] + '转场',
        time: s.end - s.transition.duration / 2,
        end: s.end + s.transition.duration / 2,
      })
    const keys = s.camera?.keyframes
    if (keys) {
      const times = Object.values(keys).flatMap((track) => track?.map((k) => k.time) ?? [])
      if (times.length)
        rows.push({
          id: s.id,
          kind: 'camera',
          name: '运镜 · ' + s.name,
          time: Math.min(...times),
          end: Math.max(...times),
        })
    }
  }
  // A point event belongs to its first visible frame. Rounding down here
  // used to open the frame before a grab or a release.
  const frame = (t: number) =>
    Math.min(Math.ceil(t * v.fps - 1e-8), Math.ceil(v.duration * v.fps) - 1) / v.fps
  for (const row of rows) row.time = frame(row.time)
  return rows.sort((a, b) => a.time - b.time)
}
