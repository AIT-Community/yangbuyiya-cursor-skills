export { name as skillName } from '../package.json'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface Visual extends Box {
  id: string
  type: string
  name?: string
  text?: string
  locked?: boolean
  start?: number
  end?: number
  fill?: string
  color?: string
  size?: number
  radius?: number
  weight?: number
  opacity?: number
  anchor?: [number, number]
  align?: string
  asset?: string
  inPoint?: number
  keyframes?: Record<string, Keyframe[]>
  component?: string
  angle?: number
  mask?: unknown
}
export type Gesture =
  'auto' | 'classic' | 'arrow' | 'point' | 'open' | 'half' | 'fist' | 'pinch' | 'direct' | 'pen'
export type DragEffect = 'move' | 'enter' | 'exit' | 'throw' | 'discard' | 'snap'
export type Physics = 'rigid' | 'elastic' | 'swing'
export interface Group {
  id: string
  name: string
  members: string[]
  locked?: boolean
}
export interface Transition {
  type: 'slide' | 'reveal' | 'card' | 'throw' | 'cover' | 'shared'
  direction: 'left' | 'right' | 'up' | 'down'
  duration: number
  guide: boolean
  source?: string
  target?: string
}
export interface Scene {
  background?: string
  groups?: Group[]
  transition?: Transition
  camera?: { x: number; y: number; zoom: number; keyframes?: Partial<Record<'x' | 'y' | 'zoom', Keyframe[]>> }
  id: string
  name: string
  start: number
  end: number
  elements: Visual[]
}
export interface Keyframe {
  time: number
  value: number | string
  fixed?: boolean
}
export interface Clip {
  start: number
  end: number
  inPoint: number
}
export interface Cue {
  id?: string
  start: number
  end: number
  text: string
  manual?: boolean
  locked?: boolean
}
export interface Asset {
  id: string
  type: string
  path: string
  duration?: number
  sha256?: string
}
export interface Narration {
  voice: string
  rate: string
  lines: { id: string; text: string }[]
}
export interface Motion {
  name?: string
  gesture?: Gesture
  grip?: [number, number]
  effect?: DragEffect
  physics?: Physics
  landing?: string
  flight?: 'straight' | 'arc' | 'spin'
  type?: string
  at?: number
  from?: string | [number, number]
  to?: string | [number, number]
  origin?: string | [number, number]
  pin?: [number, number]
  via?: (number[] | { x: number; y: number; at?: number; hold?: number; fixed?: boolean })[]
  path?: string
  bends?: { at: number; from: number; to: number; dx: number; dy: number }[]
  motion?: string
  span?: number
  arc?: number
  tilt?: number
  swing?: number
  settle?: number
  curve?: string
  locked?: boolean
  target?: string
  fixed?: number[]
  id: string
  start: number
  duration: number
}
export interface Video {
  width: number
  height: number
  fps: number
  duration: number
  scenes: Scene[]
  cursor?: {
    gesture?: Gesture
    express?: 'subtle' | 'natural' | 'lively'
    id: string
    size?: number
    theme?: string
    ripple?: boolean
    locked?: boolean
    tag?: {
      id: string
      text: string
      color?: string
      dx?: number
      dy?: number
      start?: number
      end?: number
      locked?: boolean
    }
    motions?: Motion[]
    clicks?: {
      name?: string
      id: string
      at: number
      target?: string | null
      ripple?: boolean
      sound?: string
      soundOffset?: number
      locked?: boolean
      fixed?: boolean
    }[]
  }
  assets?: Asset[]
  audio?: string
  audioVolume?: number
  effectsVolume?: number
  music?: {
    asset: string
    start: number
    end: number
    inPoint?: number
    volume?: number
    fadeIn?: number
    fadeOut?: number
    duck?: boolean
  }
  cues?: Cue[]
  audioClip?: Clip
  narration?: Narration
  runtime?: number
  legacy?: { fixRelease: boolean }
}
export type Span = [number, number]
export type Anchor = {
  frame: number
  time: number
  localTime: number
  sceneId: string
  elementId?: string
  actionId?: string
  rect?: Box
  range?: Span
}
export type RequestNote = {
  checked?: boolean
  id?: string
  round?: number
  anchor: Anchor
  prompt: string
  shots: { original: string; annotated: string; crop?: string }
  label: string
  ref: string
}
export type Status = 'pending' | 'processing' | 'ready' | 'accepted' | 'rejected' | 'failed'
export type Round = {
  directive?: string
  round: number
  prompt: string
  status: Status
  summary?: string
  error?: string
  base: number
  resultFile?: string
  anchor: Anchor
  attempt: string
  batch: string
  review?: { version: number }
}
export interface Issue extends Round {
  id: string
  conflicts?: string[]
  group?: string[]
  changes?: string[]
  rounds: Round[]
}
export type Job = {
  id: string
  status: 'running' | 'failed' | 'done'
  text: string
  percent: number
  name?: string
}
export interface State {
  job?: Job
  missing?: { id: string; path: string; scenes: string[]; reason: string }[]
  capabilities?: {
    version: number
    mode: string
    edit: boolean
    cursorOnly: boolean
    studio?: boolean
    old: boolean
    canUpgrade: boolean
  }
  root: string
  id: string
  name: string
  revision: number
  version: number
  draftRevision: number
  draft: Video | null
  video: Video
  items: Issue[]
  history: { version: number; label: string; at: string }[]
  checks: { errors: string[]; warnings: string[] }
}
export type Images = Record<
  string,
  HTMLImageElement | HTMLVideoElement | ((el: Visual, t: number, mediaTime: number) => CanvasImageSource)
>
declare global {
  interface Window {
    ReviewHands?: {
      preview(ctx: CanvasRenderingContext2D, gesture: string, theme?: string): void
      draw(ctx: CanvasRenderingContext2D, pose: Record<string, unknown>, theme?: string): void
    }
    ReviewPlayer: {
      sceneTime(video: Video, scene: Scene, time: number): number
      gripBox(video: Video, id: string, motionId: string): Box | undefined
      groupBox(video: Video, groupId: string, t: number): Box | undefined
      transitionAt(
        video: Video,
        t: number,
      ): (Transition & { start: number; end: number; progress: number; from: Scene; to: Scene }) | undefined
      path(video: Video, motion: Motion): (time: number) => { x: number; y: number }
      motion(video: Video): (time: number) => { x: number; y: number }
      cameraAt(scene: Scene, t: number): { x: number; y: number; zoom: number }
      camera(video: Video, t: number): { x: number; y: number; zoom: number }
      sampleElement(el: Visual, t: number): Visual
      motionRange(m: Motion): { start: number; end: number }
      eventTime(t: number, fps: number): number
      draw(ctx: CanvasRenderingContext2D, video: Video, t: number, images: Images): void
      objects(video: Video, t: number): Visual[]
    }
  }
}
export const statuses: Record<Status, string> = {
  pending: '待处理',
  processing: '处理中',
  ready: '待确认',
  accepted: '已确认',
  rejected: '已退回',
  failed: '处理异常',
}
export const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o))
// Match store-diff's JSON pointers. Identified lists are indexed by ID.
export function changeValue(video: Video | undefined, path: string): string {
  let value: unknown = video
  for (const encoded of path.split('/').slice(1)) {
    const key = encoded.replaceAll('~1', '/').replaceAll('~0', '~')
    if (Array.isArray(value)) value = value.find((item) => item?.id === key)
    else if (value && typeof value === 'object' && Object.hasOwn(value, key))
      value = (value as Record<string, unknown>)[key]
    else return '不存在'
  }
  if (value === undefined) return '不存在'
  return typeof value === 'string' ? value : JSON.stringify(value)
}
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(n, min))
export function clock(sec: number, fps?: number) {
  const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0')
  return pad(sec / 60) + ':' + pad(sec % 60) + (fps ? ':' + pad(Math.floor(sec * fps + 1e-6) % fps) : '')
}
export const sceneAt = (v: Video, t: number) => [...v.scenes].reverse().find((s) => s.start <= t && s.end > t)
export const moment = (v: Video, t: number) =>
  clamp(Math.floor(t * v.fps + 1e-6), 0, Math.ceil(v.duration * v.fps) - 1) / v.fps
export function anchorAt(
  v: Video,
  t: number,
  elementId?: string,
  rect?: Box,
  range?: Span,
  actionId?: string,
): Anchor {
  const time = moment(v, t),
    scene = sceneAt(v, time)
  if (!scene) throw Error('请在有效分镜内标注')
  return {
    time,
    frame: Math.round(time * v.fps),
    localTime: time - scene.start,
    sceneId: scene.id,
    elementId,
    rect,
    range,
    actionId,
  }
}
// Use stable identities and local time. Absolute time is evidence, never a
// substitute for a deleted object or an ambiguous motion.
export function relocate(v: Video, a: Anchor): Anchor | null {
  const ss = v.scenes.filter(
    (s) =>
      a.elementId &&
      (s.elements.some((e) => e.id === a.elementId) || s.groups?.some((g) => g.id === a.elementId)),
  )
  if (ss.length > 1) return null
  const scene = ss[0] || v.scenes.find((s) => s.id === a.sceneId)
  if (!scene) return null
  let t = scene.start + a.localTime
  if (a.actionId) {
    const motion = v.cursor?.motions?.find((m) => m.id === a.actionId)
    if (motion) {
      const { start, end } = window.ReviewPlayer.motionRange(motion)
      if (t < start || t >= end) t = Math.ceil(start * v.fps - 1e-8) / v.fps
    } else {
      const click = v.cursor?.clicks?.find((c) => c.id === a.actionId)
      if (!click) return null
      t = window.ReviewPlayer.eventTime(click.at, v.fps)
    }
  }
  if (t >= scene.end || t < scene.start || sceneAt(v, moment(v, t))?.id !== scene.id) return null
  if (a.elementId && !markedBox(v, moment(v, t), a.elementId)) return null
  const offset = t - a.time
  const range: Span | undefined = a.range ? [a.range[0] + offset, a.range[1] + offset] : undefined
  if (range && (range[0] < 0 || range[1] > v.duration)) return null
  return anchorAt(v, t, a.elementId, a.rect, range, a.actionId)
}

export function markedBox(v: Video, t: number, id: string) {
  return (
    window.ReviewPlayer.objects(v, t).find((o) => o.id === id) ??
    (v.scenes.some((s) => s.groups?.some((g) => g.id === id))
      ? window.ReviewPlayer.groupBox?.(v, id, t)
      : undefined)
  )
}
export function capture(v: Video, a: Anchor, images: Images) {
  const canvas = document.createElement('canvas')
  canvas.width = v.width
  canvas.height = v.height
  const c = canvas.getContext('2d')!
  window.ReviewPlayer.draw(c, v, a.time, images)
  const original = canvas.toDataURL()
  const mark = a.rect || (a.elementId && markedBox(v, a.time, a.elementId))
  let crop
  if (mark) {
    const { x, y, w, h } = mark
    const tile = document.createElement('canvas')
    tile.width = Math.ceil(w)
    tile.height = Math.ceil(h)
    tile.getContext('2d')!.drawImage(canvas, x, y, w, h, 0, 0, w, h)
    crop = tile.toDataURL()
    c.strokeStyle = '#ff5826'
    c.lineWidth = Math.max(3, v.width / 300)
    c.strokeRect(x, y, w, h)
  }
  return { original, annotated: canvas.toDataURL(), crop }
}
export async function api<T>(path: string, payload?: unknown): Promise<T> {
  const r = await fetch(
    './' + path,
    payload
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
      : {},
  )
  const data = await r.json()
  if (!r.ok)
    throw Object.assign(Error(data.error || '操作失败'), {
      preserveEdit: data.preserveEdit || r.status >= 500,
    })
  return data
}

export async function notes(key: string, value?: RequestNote[]): Promise<RequestNote[]> {
  // Screenshots may exceed the 5 MB localStorage budget.
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const open = indexedDB.open('cursor-review-notes', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('unsent')
    open.onerror = () => fail(open.error)
    open.onsuccess = () => ok(open.result)
  })
  try {
    return await new Promise((ok, fail) => {
      const tx = db.transaction('unsent', value ? 'readwrite' : 'readonly')
      const store = tx.objectStore('unsent')
      const op = value ? store.put(clone(value), key) : store.get(key)
      tx.oncomplete = () => ok(value || op.result || [])
      tx.onabort = () => fail(tx.error)
    })
  } finally {
    db.close()
  }
}
