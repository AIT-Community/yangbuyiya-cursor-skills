import type { Box, Video, Visual } from './model'

export const themes = {
  yangbuyiya: 'Cursor',
  claude: 'Claude',
  github: 'GitHub',
  deepseek: 'DeepSeek',
}

export const numberLabels = {
  x: 'X',
  y: 'Y',
  w: '宽度',
  h: '高度',
  size: '字号',
  weight: '字重',
  radius: '圆角',
  opacity: '不透明度',
}
export const labels = { ...numberLabels, color: '文字颜色', fill: '填充' }
export type Property = keyof typeof labels
export type Corner = 'nw' | 'ne' | 'sw' | 'se'
export const corners: Corner[] = ['nw', 'ne', 'sw', 'se']
export const rounded = (n: number) => Math.round(n * 1000) / 1000

export function defaults(el: Visual) {
  const button = el.type === 'button'
  return {
    ...el,
    size: el.size ?? el.h * (button ? 0.34 : 0.75),
    opacity: el.opacity ?? 1,
    weight: el.weight ?? (button || el.type === 'title' ? 700 : 400),
    radius: el.radius ?? 12,
    fill: el.fill ?? (button ? '#171719' : el.type === 'custom' ? '#ff6617' : '#ffffff'),
    color: el.color ?? (button ? '#ffffff' : '#171719'),
  }
}

export function tagOffset(v: Video) {
  const scale = (v.cursor?.size ?? v.height * 0.075) / 54
  const tag = v.cursor?.tag
  return { dx: tag?.dx ?? 31 * scale, dy: tag?.dy ?? 34 * scale }
}

export function findElement(v: Video, id: string) {
  return v.scenes.flatMap((s) => s.elements).find((e) => e.id === id)
}

export function setProperty(
  v: Video,
  id: string,
  key: Property,
  value: number | string,
  t: number,
  autoKey: boolean,
) {
  const scene = v.scenes.find((s) => s.elements.some((e) => e.id === id))
  const el = scene?.elements.find((e) => e.id === id)
  if (!el || !scene || el.locked) throw Error('对象已锁定或已移除')
  if (el.mask && (key === 'w' || key === 'h')) throw Error('有隐私遮挡的素材须保留原尺寸')
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) ||
      (['w', 'h', 'size', 'weight'].includes(key) && value <= 0) ||
      (key === 'opacity' && (value < 0 || value > 1)) ||
      (key === 'weight' && value > 1000) ||
      (key === 'radius' && value < 0))
  )
    throw Error(labels[key] + '超出有效范围')

  if (!autoKey && !el.keyframes?.[key]?.length) {
    Object.assign(el, { [key]: value })
    return
  }
  const start = el.start ?? scene.start
  if (t < start || t >= (el.end ?? scene.end)) throw Error('请先定位到对象可见的帧')
  const frames = ((el.keyframes ??= {})[key] ??= [])
  const existing = frames.find((k) => Math.abs(k.time - t) < 1e-8)
  if (existing) existing.value = value
  else {
    // Give a new track an initial pose so the first edit does not rewrite the clip's start.
    if (!frames.length && t - start > 1e-8) frames.push({ time: start, value: defaults(el)[key] })
    frames.push({ time: t, value })
    frames.sort((a, b) => a.time - b.time)
  }
}

export function cornerPoint(b: Box, corner: Corner) {
  return { x: b.x + (corner.endsWith('e') ? b.w : 0), y: b.y + (corner.startsWith('s') ? b.h : 0) }
}

export function transformBox(
  v: Video,
  el: Visual,
  dx: number,
  dy: number,
  t: number,
  autoKey: boolean,
  corner?: Corner,
) {
  const set = (key: Property, value: number) => {
    if (Math.abs(value - (el[key] as number)) > 1e-6) setProperty(v, el.id, key, rounded(value), t, autoKey)
  }
  if (!corner) {
    set('x', el.x + dx)
    set('y', el.y + dy)
    return
  }
  const left = corner.endsWith('w'),
    top = corner.startsWith('n')
  // The runtime returns the original element when there is no animation.
  // Capture font scale before assigning h, which may mutate that same object.
  const fontScale = el.text && el.size ? el.size / el.h : undefined
  const w = Math.max(1, el.w + (left ? -dx : dx)),
    h = Math.max(1, el.h + (top ? -dy : dy))
  if (left) set('x', el.x + el.w - w)
  if (top) set('y', el.y + el.h - h)
  set('w', w)
  set('h', h)
  if (fontScale) set('size', fontScale * h)
}

export function rename(v: Video, id: string, value: string) {
  if (!value.trim()) throw Error('文字不能为空，已保留原文')
  const obj = v.cursor?.tag?.id === id ? v.cursor.tag : findElement(v, id)
  if (!obj || obj.locked || (v.cursor?.tag === obj && v.cursor.locked)) throw Error('对象已锁定或已移除')
  obj.text = value
}
