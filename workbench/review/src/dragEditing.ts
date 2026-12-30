import type { Box, DragEffect, Gesture, Motion, Physics, Scene, Video } from './model'
export type Pair = [number, number]
export type Direction = 'left' | 'right' | 'up' | 'down'
export const directions: Record<Direction, string> = { left: '左侧', right: '右侧', up: '顶部', down: '底部' }
export const effects: Record<DragEffect, string> = {
  move: '移动并放下',
  enter: '拖入',
  exit: '拖出',
  throw: '甩出',
  discard: '丢弃',
  snap: '吸附',
}
export const physics: Record<Physics, string> = { rigid: '精准', elastic: '弹性', swing: '悬挂' }
export const gestures: Record<Gesture, string> = {
  auto: '智能切换',
  classic: '经典动作',
  arrow: '箭头',
  point: '食指',
  open: '张掌',
  half: '半握',
  fist: '握拳',
  pinch: '捏合',
  direct: '指示',
  pen: '握笔',
}
export const strengths = { subtle: '轻柔', natural: '自然', lively: '活泼' }
export const flightTypes = { straight: '平直', arc: '抛物线', spin: '旋转' }
const tail: Record<DragEffect, number> = {
  move: 0.25,
  enter: 0.25,
  exit: 0,
  throw: 0.55,
  discard: 0.36,
  snap: 0.28,
}
const normalized = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000
export function relativeGrip(box: Box, point: Pair): Pair {
  return [normalized((point[0] - box.x) / box.w), normalized((point[1] - box.y) / box.h)]
}
export function absoluteGrip(box: Box, grip: Pair): Pair {
  return [box.x + grip[0] * box.w, box.y + grip[1] * box.h]
}
export function inferSide(v: Video, point?: Motion['from']): Direction {
  if (Array.isArray(point)) {
    if (point[0] < 0) return 'left'
    if (point[0] > v.width) return 'right'
    if (point[1] < 0) return 'up'
    if (point[1] > v.height) return 'down'
  }
  return 'right'
}
export function beyond(v: Video, b: Box, grip: Pair, side: Direction): Pair {
  const [x, y] = absoluteGrip(b, grip)
  // A hanging corner can be farther from the pin than the object's width.
  const margin = Math.hypot(b.w, b.h) + Math.max(20, v.cursor?.size ?? 0)
  if (side === 'left' || side === 'right') return [side === 'left' ? -margin : v.width + margin, y]
  return [x, side === 'up' ? -margin : v.height + margin]
}

export interface Slot {
  start: number
  duration: number
  max: number
}
// Only plain, untimed movements can be bound in place. Keep the original
// duration, endpoints and sequence so adjacent clicks remain unchanged.
export function canBind(v: Video, m: Motion) {
  if ((m.type && m.type !== 'move') || m.via?.length || m.bends?.length || m.fixed?.length || m.path === 's')
    return false
  const { start, end } = window.ReviewPlayer.motionRange(m)
  const s = v.scenes.findIndex((scene) => scene.start <= start && end <= scene.end + 1e-8)
  if (s < 0) return false
  const scene = v.scenes[s]
  if (
    start < scene.start + (v.scenes[s - 1]?.transition?.duration ?? 0) / 2 ||
    end > scene.end - (scene.transition?.duration ?? 0) / 2
  )
    return false
  return !v.cursor?.clicks?.some((c) => {
    const t = window.ReviewPlayer.eventTime(c.at, v.fps)
    return t >= start && t < end
  })
}
// Fit a new drag in an existing gap. Never shift a neighbouring action or
// shorten a click's press. Between two motions a click uses the preceding
// endpoint, so wait until the final click in the gap has finished.
export function dragSlots(video: Video, scene: Scene, ids: string[], t: number, effect: DragEffect): Slot[] {
  const clock = window.ReviewPlayer,
    fps = video.fps
  const targets = scene.elements.filter((el) => ids.includes(el.id))
  const index = video.scenes.indexOf(scene)
  const prior = video.scenes[index - 1]?.transition
  const first = Math.max(
    scene.start + (prior?.duration ?? 0) / 2,
    ...targets.map((el) => el.start ?? scene.start),
  )
  const last =
    Math.min(scene.end - (scene.transition?.duration ?? 0) / 2, ...targets.map((el) => el.end ?? scene.end)) -
    tail[effect]
  const moves = video.cursor?.motions ?? []
  const slots: Slot[] = []
  let previous = 0
  for (let i = 0; i <= moves.length; i++) {
    const next = moves[i] && clock.motionRange(moves[i])
    const boundary = next?.start ?? video.duration
    const clicks = (video.cursor?.clicks ?? [])
      .map((c) => clock.eventTime(c.at, fps))
      .filter((at) => at >= previous - 1e-7 && at < boundary)
    const after = Math.max(i ? previous + 0.18 : 0, ...clicks.map((at) => at + 0.36))
    const end = Math.floor(Math.min(last, boundary - (next ? 0.18 : 0)) * fps + 1e-7)
    const begin = Math.ceil(Math.max(first, after) * fps - 1e-7)
    const minimum = Math.max(2, Math.ceil(fps * 0.32))
    if (end - begin >= minimum) {
      const playhead = Math.ceil(t * fps - 1e-7)
      const start = playhead > begin && end - playhead >= minimum ? playhead : begin
      slots.push({
        start: start / fps,
        duration: Math.min(end - start, Math.max(2, Math.round(0.88 * fps))) / fps,
        max: (end - start) / fps,
      })
    }
    if (next) previous = next.end
  }
  const distance = (slot: Slot) => (slot.start >= t - 1e-7 ? slot.start - t : video.duration + t - slot.start)
  return slots.sort((a, b) => distance(a) - distance(b))
}

export interface DragPlan {
  target: string
  grip: Pair
  effect: DragEffect
  physics: Physics
  side: Direction
  landing?: string
  release: Pair
  slot: number
  seconds?: number
}

export function defaultRelease(v: Video, box: Box, grip: Pair): Pair {
  const [x, y] = absoluteGrip(box, grip)
  const deltaX = (v.width / 4) * (x < v.width / 2 ? 1 : -1)
  const deltaY = (v.height / 10) * (y < v.height / 2 ? 1 : -1)
  return [x + deltaX, y + deltaY]
}

export function suggestDrag(v: Video, box: Box, id: string): DragPlan {
  const grip: Pair = [0.5, 0.16]
  return {
    target: id,
    grip,
    slot: 0,
    effect: 'move',
    physics: 'swing',
    side: 'right',
    release: defaultRelease(v, box, grip),
  }
}

export function appendDrag(v: Video, box: Box, plan: DragPlan, slot: Slot) {
  const { target, grip, effect, physics, side } = plan
  const duration = plan.seconds ?? slot.duration
  if (!Number.isFinite(duration) || duration <= 0 || duration > slot.max + 1e-6)
    throw Error('动作时长超出可用时间')
  if (v.cursor?.locked) throw Error('请先解锁指针')
  const cursor = (v.cursor ??= {
    id: 'pointer-' + crypto.randomUUID(),
    size: Math.round(v.height * 0.075),
    gesture: 'auto',
  })
  const motions = (cursor.motions ??= [])
  const from = effect === 'enter' ? beyond(v, box, grip, side) : absoluteGrip(box, grip)
  const to = effect === 'exit' ? beyond(v, box, grip, side) : plan.release
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 1) throw Error('请拖动指针设置不同的落点')
  const m: Motion = {
    id: 'drag-' + crypto.randomUUID(),
    type: 'drag',
    target,
    start: slot.start,
    duration,
    grip,
    from,
    to,
    effect,
    physics,
  }
  if (plan.landing && (effect === 'snap' || effect === 'discard')) m.landing = plan.landing
  const index = motions.findIndex((a) => (a.at ?? a.start) > slot.start)
  motions.splice(index < 0 ? motions.length : index, 0, m)
  return m
}

export function setSide(v: Video, m: Motion, box: Box, side: Direction) {
  if (!m.grip) return
  if (m.effect === 'enter') m.from = beyond(v, box, m.grip, side)
  if (m.effect === 'exit') m.to = beyond(v, box, m.grip, side)
}

export function updateEffect(v: Video, m: Motion, box: Box, effect: DragEffect) {
  if (!m.grip || effect === m.effect) return
  if (effect === 'exit' && typeof m.to === 'string') throw Error('请先解除终点绑定，再拖出画面')
  if (effect === 'enter' && typeof m.from === 'string') throw Error('请先解除起点绑定，再从画面外拖入')
  if (m.effect === 'exit' && effect !== 'exit') m.to = defaultRelease(v, box, m.grip)
  if (m.effect === 'enter' && effect !== 'enter') m.from = absoluteGrip(box, m.grip)
  m.effect = effect
  if (effect !== 'throw') delete m.flight
  if (effect !== 'snap' && effect !== 'discard') delete m.landing
  if (effect === 'enter' || effect === 'exit') {
    const side = effect === 'enter' ? 'left' : 'right'
    setSide(v, m, box, side)
  }
}
