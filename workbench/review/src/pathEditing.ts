import type { Motion, Video } from './model'

export type Point = { x: number; y: number }
export type Sample = Point & { t: number }
export type Hit = Sample & { ambiguous: boolean }
export type End = 'from' | 'to' | 'origin'
export type Handle = Point & {
  key: End | 'via' | 'pin' | 'span' | 'arc' | 'grip' | 'bend'
  label: string
  index?: number
  time?: number
  guides?: [Point, Point]
}
type Via = NonNullable<Motion['via']>[number]
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const normal = (m: Motion) => !m.type || m.type === 'move'
export const ends = (m: Motion): End[] => (m.type === 'figureEight' ? ['origin'] : ['from', 'to'])
export const viaPoint = (v: Via) => (Array.isArray(v) ? { x: v[0], y: v[1] } : v)
export const viaTime = (m: Motion, v: Via) => (Array.isArray(v) ? v[2] : m.type === 'drag' ? v.hold : v.at)
export const getMotion = (video: Video, id: string) => video.cursor?.motions?.find((m) => m.id === id)
export const currentMotion = (v: Video, t: number, id?: string) => {
  const list = v.cursor?.motions ?? []
  return list.find((m) => m.id === id) ?? [...list].reverse().find((m) => (m.at ?? m.start) <= t) ?? list[0]
}

function project(p: Point, a: Point, b: Point) {
  const x = b.x - a.x,
    y = b.y - a.y
  const u = Math.min(1, Math.max(0, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)))
  return { u, x: a.x + x * u, y: a.y + y * u }
}

// Find the closest point on each distinct pass through the hit radius.
// Timing breaks spatial ties; never jump to a different pass once dragging starts.
export function branchAt(path: Sample[], p: Point, t: number, radius: number): Hit | undefined {
  const passes: Sample[] = []
  let best: Sample | undefined,
    min = Infinity
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      q = project(p, a, b),
      d = distance(p, q)
    if (d <= radius && d < min) {
      min = d
      best = { x: q.x, y: q.y, t: a.t + q.u * (b.t - a.t) }
    }
    if (best && (distance(p, b) > radius || i === path.length - 1)) {
      passes.push(best)
      best = undefined
      min = Infinity
    }
  }
  if (!passes.length) return
  const gap = (s: Sample) => Math.abs(s.t - t)
  passes.sort((a, b) => gap(a) - gap(b))
  return { ...passes[0], ambiguous: passes.length > 1 && Math.abs(gap(passes[0]) - gap(passes[1])) < 1e-6 }
}

export function samplePath(video: Video, m: Motion) {
  const player = window.ReviewPlayer
  const { start, end } = player.motionRange(m)
  const at = player.path(video, m)
  const count = Math.max(160, Math.min(640, Math.ceil((end - start) * video.fps * 3)))
  const times = Array.from({ length: count + 1 }, (_, i) => start + ((end - start) * i) / count)
  if (normal(m)) {
    for (const v of m.via ?? []) {
      const t = viaTime(m, v)
      if (t != null) times.push(start + t)
    }
    for (const bend of m.bends ?? []) times.push(start + bend.from, start + bend.at, start + bend.to)
  }
  return [...new Set(times)]
    .sort((a, b) => a - b)
    .map((t) => {
      const { x, y } = at(t)
      return { x, y, t }
    })
}

export function handles(m: Motion, path: Sample[]): Handle[] {
  const a = path[0],
    b = path[path.length - 1]
  if (m.type === 'figureEight')
    return [
      { ...a, key: 'origin', label: '心' },
      { x: a.x + (m.span ?? 220) / 2, y: a.y, key: 'span', label: '宽' },
    ]
  const grip = m.type === 'drag' && m.grip && m.effect !== 'enter'
  const points: Handle[] = [
    { ...a, key: grip ? 'grip' : 'from', label: grip ? '抓' : '起', time: a.t },
    { ...b, key: 'to', label: m.type === 'drag' ? '放' : '终', time: b.t },
  ]
  const times = viaTimes(m, path)
  for (const [index, v] of (m.via ?? []).entries())
    points.push({ ...viaPoint(v), key: 'via', index, label: String(index + 1), time: times[index] })
  if (m.type === 'drag' && !m.grip) {
    const [x, y] = m.pin ?? [0, -80]
    points.push({ key: 'pin', x: a.x - x, y: a.y - y, label: '挂' })
  } else if (
    !m.via?.length &&
    distance(a, b) > 1 &&
    (m.arc ?? (m.physics === 'rigid' ? 0 : 1)) !== 0 &&
    m.path !== 's'
  ) {
    const bend = m.arc ?? (m.type === 'drag' ? -0.09 : 0.16)
    points.push({
      key: 'arc',
      x: (a.x + b.x) / 2 - (b.y - a.y) * bend,
      y: (a.y + b.y) / 2 + (b.x - a.x) * bend,
      label: '弧',
    })
  }
  // A pulled section is independent of its timed neighbours. Give it
  // its own handle instead of re-fitting the entire trajectory.
  const nearest = (t: number) => path.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p))
  for (const [index, bend] of (m.bends ?? []).entries()) {
    const at = a.t + bend.at
    points.push({
      ...nearest(at),
      key: 'bend',
      index,
      label: '调',
      time: at,
      guides: [nearest(a.t + bend.from), nearest(a.t + bend.to)],
    })
  }
  return points
}

// Times are absolute while hit testing. Only persisted move.via and bends use local seconds.
function viaTimes(m: Motion, path: Sample[]) {
  let previous = path[0].t
  return (m.via ?? []).map((v) => {
    const at = viaTime(m, v)
    if (m.type === 'drag') {
      const arrival = previous + m.duration
      previous = arrival + (at ?? 0)
      return arrival
    }
    if (at != null) previous = path[0].t + at
    else {
      const tail = path.filter((s) => s.t > previous)
      const q = viaPoint(v)
      const best =
        branchAt(tail, q, previous, 2) ??
        tail.reduce((a, b) => (distance(q, b) < distance(q, a) ? b : a), tail[0])
      if (best) previous = best.t
    }
    return previous
  })
}

export function limits(v: Video, m: Motion, path: Sample[], t: number) {
  const start = path[0].t,
    end = path[path.length - 1].t
  const times = [
    start,
    end,
    ...viaTimes(m, path),
    ...(v.cursor?.clicks ?? []).map((c) => window.ReviewPlayer.eventTime(c.at, v.fps)),
    ...(m.bends ?? []).map((b) => start + b.at),
  ]
  return {
    from: Math.max(start, ...times.filter((x) => x < t - 1e-7)),
    to: Math.min(end, ...times.filter((x) => x > t + 1e-7)),
  }
}

export function pull(v: Video, m: Motion, path: Sample[], t: number, dx: number, dy: number) {
  if (
    v.cursor?.clicks?.some(
      (c) =>
        (c.target || c.fixed || c.locked) && Math.abs(window.ReviewPlayer.eventTime(c.at, v.fps) - t) < 1e-7,
    )
  )
    throw Error('该帧已有点击，请调整锚点或解除绑定')
  // A single drag leg has a quadratic bow. Project the pointer onto the
  // perpendicular through the original point. Changing the bow preserves
  // the grab, release, timing and physics of the bound object.
  if (m.type === 'drag' && m.grip && !m.via?.length) {
    const a = path[0],
      b = path[path.length - 1],
      x = b.x - a.x,
      y = b.y - a.y
    const lengthSquared = x * x + y * y
    if (lengthSquared < 1) throw Error('请先将抓点和落点分开')
    const q = window.ReviewPlayer.path(v, m)(t)
    const u = ((q.x - a.x) * x + (q.y - a.y) * y) / lengthSquared
    if (u < 0.025 || u > 0.975) throw Error('请拖动抓取点或落点，或在轨迹中间拉线')
    const offset = ((q.y + dy - a.y) * x - (q.x + dx - a.x) * y) / lengthSquared
    m.arc = Math.min(0.8, Math.max(-0.8, offset / (2 * u * (1 - u))))
    return
  }
  if (!normal(m)) throw Error('请使用此动作的专用手柄或参数')
  const start = path[0].t,
    end = path[path.length - 1].t
  if (t <= start + 1e-7 || t >= end - 1e-7) throw Error('请拖动起点或终点手柄')
  if (viaTimes(m, path).some((time) => Math.abs(time - t) < 1e-7))
    throw Error('请直接拖动编号点，其他时刻可拉动路径')
  const { from, to } = limits(v, m, path, t)
  const bend = m.bends?.find((b) => Math.abs(b.at - (t - start)) < 1e-7)
  if (bend) {
    bend.dx += dx
    bend.dy += dy
  } else
    (m.bends ??= []).push({ from: from - start, at: t - start, to: Math.min(m.duration, to - start), dx, dy })
}

export function setEndpoint(
  v: Video,
  m: Motion,
  key: End,
  value: string | [number, number],
  explicit = false,
) {
  const old = m[key]
  if (typeof old === 'string' && !explicit) throw Error('落点已绑定，请先调整锚点或解除绑定')
  const list = v.cursor!.motions!
  m[key] = value
  // A bound drag has a generated approach and release. An accidental
  // coordinate match must not move a neighbouring action or its click.
  if (m.grip) return
  for (const direction of [-1, 1]) {
    if ((key === 'from' && direction > 0) || (key === 'to' && direction < 0)) continue
    for (let i = list.indexOf(m) + direction; list[i]; i += direction) {
      const next = list[i]
      if (next.grip) break
      const side = next.type === 'figureEight' ? 'origin' : direction < 0 ? 'to' : 'from'
      const prior = next[side]
      if (
        Array.isArray(prior) && Array.isArray(old)
          ? distance(viaPoint(prior), viaPoint(old)) > 0.01
          : prior !== old
      )
        break
      if (next.locked) throw Error('相邻动作已锁定，无法同步交接点')
      next[side] = value
      if (side !== 'origin') break
    }
  }
}

export function editVia(m: Motion, i: number, p: Point, t?: number) {
  const old = m.via![i]
  if (!Array.isArray(old) && old.fixed && viaTime(m, old) !== t) throw Error('请先解除途经点的固定时刻')
  if (Array.isArray(old)) m.via![i] = t == null ? [p.x, p.y] : [p.x, p.y, t]
  else {
    Object.assign(old, { x: p.x, y: p.y })
    const key = m.type === 'drag' ? 'hold' : 'at'
    if (t == null) delete old[key]
    else old[key] = t
  }
}

export function dragHandle(v: Video, m: Motion, path: Sample[], handle: Handle, dx: number, dy: number) {
  const key = handle.key,
    x = handle.x + dx,
    y = handle.y + dy
  const a = path[0],
    b = path[path.length - 1]
  if (key === 'via') {
    const i = handle.index!
    editVia(m, i, { x, y }, viaTime(m, m.via![i]))
  } else if (key === 'grip') {
    if (!m.target) throw Error('请先指定抓取对象')
    const box = window.ReviewPlayer.gripBox(v, m.target, m.id)
    if (!box || box.w <= 0 || box.h <= 0) throw Error('抓取对象在起始帧不可见')
    const u = (n: number) => Math.max(0, Math.min(1, n))
    m.grip = [u((x - box.x) / box.w), u((y - box.y) / box.h)]
    if (Array.isArray(m.from)) m.from = [box.x + m.grip[0] * box.w, box.y + m.grip[1] * box.h]
  } else if (key === 'bend') {
    const bend = m.bends![handle.index!]
    bend.dx += dx
    bend.dy += dy
  } else if (key === 'pin') m.pin = [a.x - x, a.y - y]
  else if (key === 'span') m.span = Math.max(1, 2 * Math.abs(x - a.x))
  else if (key === 'arc') {
    const amount = ((y - a.y) * (b.x - a.x) - (x - a.x) * (b.y - a.y)) / distance(a, b) ** 2
    m.arc = Math.min(0.8, Math.max(-0.8, amount))
  } else setEndpoint(v, m, key, [x, y])
}

export function addPoint(m: Motion, path: Sample[], point?: Sample) {
  if (!normal(m)) throw Error('请使用专用动作参数')
  const times = [path[0].t, ...viaTimes(m, path), path[path.length - 1].t]
  let index = 0
  if (point) {
    const { t } = point
    if (times.some((time) => Math.abs(time - t) < 1e-5)) throw Error('这里已有控制点')
    index = times.findIndex((time) => time > t) - 1
  } else {
    for (let i = 1; i < times.length - 1; i++)
      if (times[i + 1] - times[i] > times[index + 1] - times[index]) index = i
    const mid = (times[index] + times[index + 1]) / 2
    point = path.reduce((a, b) => (Math.abs(a.t - mid) < Math.abs(b.t - mid) ? a : b))
  }
  if (index < 0) throw Error('请在动作内添加途经点')
  m.motion = 'route'
  delete m.path
  // Switching to an explicit spline keeps the high points of previous pulls
  // at their original times. Do not apply the same offsets a second time.
  if (m.bends?.length) {
    const nodes = (m.via ?? []).map((v, i) => ({ t: times[i + 1], v }))
    for (const bend of m.bends) {
      const peak = path.find((s) => Math.abs(s.t - path[0].t - bend.at) < 1e-8)
      if (!peak) throw Error('无法定位拉线偏移，请重新选择动作')
      if (Math.abs(peak.t - point.t) > 1e-5) nodes.push({ t: peak.t, v: [peak.x, peak.y, bend.at] })
    }
    nodes.push({ t: point.t, v: [point.x, point.y, point.t - path[0].t] })
    m.via = nodes.sort((a, b) => a.t - b.t).map((n) => n.v)
    delete m.bends
    return
  }
  ;(m.via ??= []).splice(index, 0, [point.x, point.y])
}

export function preset(m: Motion, mode: 'line' | 'arc' | 's' | 'route', points: Point[] = []) {
  if (!normal(m)) throw Error('请使用专用动作参数')
  if (m.via?.some((point) => !Array.isArray(point) && point.fixed))
    throw Error('请先解除固定途经点，再替换路径')
  delete m.bends
  delete m.via
  delete m.path
  if (mode === 'route' && points.length) {
    m.motion = 'route'
    m.via = points.map((q) => [q.x, q.y])
  } else {
    m.motion = mode === 's' ? 'flight' : 'classic'
    m.arc = mode === 'line' ? 0 : mode === 's' ? 0.23 : 0.16
    if (mode === 's') m.path = 's'
  }
}

// Same maximum-error subdivision as the original workbench sketch tool.
// Work in logical pixels, orient a reversed stroke and leave both endpoints intact.
export function simplifyStroke(a: Point, b: Point, ink: Point[], tolerance: number) {
  if (!ink.some((p) => distance(p, ink[0]) > tolerance * 1.5)) throw Error('笔画太短，原轨迹已保留')
  const stroke = ink.filter((p) => distance(p, a) > tolerance && distance(p, b) > tolerance)
  const first = ink[0],
    last = ink[ink.length - 1]
  if (distance(a, last) + distance(b, first) < distance(a, first) + distance(b, last)) stroke.reverse()
  const all = [a, ...stroke, b],
    keep = [0, all.length - 1]
  while (keep.length < 14) {
    let max = tolerance,
      slot = 0,
      index = 0
    for (let j = 1; j < keep.length; j++) {
      for (let i = keep[j - 1] + 1; i < keep[j]; i++) {
        const d = distance(all[i], project(all[i], all[keep[j - 1]], all[keep[j]]))
        if (d > max) {
          max = d
          slot = j
          index = i
        }
      }
    }
    if (!slot) break
    keep.splice(slot, 0, index)
  }
  if (keep.length === 2 && distance(a, b) < 1) throw Error('未识别到新轨迹，原轨迹已保留')
  return keep.slice(1, -1).map((i) => all[i])
}
