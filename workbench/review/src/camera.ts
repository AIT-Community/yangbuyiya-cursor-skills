import type { Scene, Video, Keyframe } from './model'

type Camera = NonNullable<Scene['camera']>
type Pose = Pick<Camera, 'x' | 'y' | 'zoom'>
export type Preset = 'push' | 'pull' | 'pan' | 'reset'
const fields = ['zoom', 'x', 'y'] as const
const identity = { x: 0, y: 0, zoom: 1 }
const ceilFrame = (t: number, fps: number) => Math.ceil(t * fps - 1e-8)

// Keep the last key on a visible frame, even when a scene ends between frames.
export function cameraFrame(scene: Scene, fps: number, t: number) {
  return (
    Math.max(ceilFrame(scene.start, fps), Math.min(ceilFrame(scene.end, fps) - 1, Math.round(t * fps))) / fps
  )
}

export function cameraKeys(scene: Scene) {
  const keys = new Map<number, boolean>()
  for (const frames of Object.values(scene.camera?.keyframes ?? {}))
    for (const { time, fixed } of frames) keys.set(time, !!fixed || !!keys.get(time))
  return [...keys].sort(([a], [b]) => a - b).map(([time, fixed]) => ({ time, fixed }))
}

function replaceCamera(v: Video, scene: Scene, camera?: Camera): Video {
  if (v.legacy || !v.scenes.includes(scene)) throw Error('此分镜暂不支持运镜编辑')
  const next = { ...scene }
  if (camera) next.camera = camera
  else delete next.camera
  // Only replace the camera. Draft validation checks cursor hits before committing.
  return { ...v, scenes: v.scenes.map((s) => (s === scene ? next : s)) }
}

// The renderer scales about the canvas origin. Editing offsets about its center
// lets zoom change without pushing the subject into a corner.
export function centered(v: Video, pose: Pose): Pose {
  const d = (pose.zoom - 1) / 2
  return { zoom: pose.zoom, x: pose.x + v.width * d, y: pose.y + v.height * d }
}
export function projected(v: Video, pose: Pose): Pose {
  const d = (pose.zoom - 1) / 2
  return { zoom: pose.zoom, x: pose.x - v.width * d, y: pose.y - v.height * d }
}

export function cameraPreset(v: Video, scene: Scene, kind: Preset): Video {
  if (cameraKeys(scene).some((k) => k.fixed)) throw Error('本镜有固定关键帧，请在其他帧单独调整')
  if (kind === 'reset') return replaceCamera(v, scene)
  const first = ceilFrame(scene.start, v.fps)
  const frames = ceilFrame(scene.end, v.fps) - 1 - first
  if (frames < 1) throw Error('至少需要两帧才能应用运镜预设')
  // Approximate ease-in/out with ordinary frame-aligned linear keys, shared by
  // preview, offline HTML and the video renderer.
  const steps = Math.min(8, frames)
  const samples = Array.from({ length: steps + 1 }, (_, i) => {
    const frame = Math.round((i * frames) / steps)
    const t = frame / frames
    const u = t * t * (3 - 2 * t)
    const zoom = kind === 'pan' ? 1.12 : 1 + 0.16 * (kind === 'push' ? u : 1 - u)
    const x = kind === 'pan' ? (0.5 - u) * 0.12 * v.width : 0
    return { time: (first + frame) / v.fps, pose: projected(v, { x, y: 0, zoom }) }
  })
  const camera: Camera = { ...samples[0].pose, keyframes: {} }
  for (const field of fields) {
    if (samples.some((s) => s.pose[field] !== camera[field]))
      camera.keyframes![field] = samples.map(({ time, pose }) => ({ time, value: pose[field] }))
  }
  return replaceCamera(v, scene, camera)
}

export function cameraKey(v: Video, scene: Scene, time: number, pose: Pose | null): Video {
  if (!Number.isFinite(time) || time < scene.start || time > scene.end) throw Error('请选择分镜内的时间')
  if (pose && (!fields.every((k) => Number.isFinite(pose[k])) || pose.zoom <= 0))
    throw Error('请输入有效的缩放比例和偏移量')
  const first = cameraFrame(scene, v.fps, scene.start)
  const camera = { ...identity, ...scene.camera }
  const tracks = { ...camera.keyframes }
  for (const field of fields) {
    const keys = tracks[field] ?? []
    const here = keys.find((k) => k.time === time)
    if (here?.fixed) throw Error('当前运镜关键帧已固定')
    const next: Keyframe[] = keys.filter((k) => k !== here)
    if (pose) {
      if (!keys.length && time > first) next.push({ time: first, value: camera[field] })
      next.push({ ...here, time, value: pose[field] })
      next.sort((a, b) => a.time - b.time)
    }
    if (next.length) tracks[field] = next
    else delete tracks[field]
  }
  if (Object.keys(tracks).length) camera.keyframes = tracks
  else delete camera.keyframes
  return replaceCamera(v, scene, camera)
}

export function cameraCurves(v: Video, sample: (scene: Scene, time: number) => Pose) {
  const lanes = v.scenes.map((scene) => {
    const keys = new Map(cameraKeys(scene).map((k) => [k.time, k]))
    const times = [...new Set([scene.start, ...keys.keys(), scene.end])]
    const points = times.map((time) => {
      const { x, y, zoom } = centered(v, sample(scene, time))
      return { time, zoom: zoom - 1, x: x / v.width, y: y / v.height }
    })
    // Track zoom and independent pans. Centered zoom should yield one line.
    const moving = fields.filter((k) => points.some((p) => Math.abs(p[k] - points[0][k]) > 1e-8))
    const channels = moving.length ? moving : fields.filter((k) => Math.abs(points[0][k]) > 1e-8)
    if (!channels.length) channels.push('zoom')
    return { scene, keys, points, channels }
  })
  let min = 0,
    max = 0
  for (const { points, channels } of lanes)
    for (const p of points)
      for (const k of channels) {
        min = Math.min(min, p[k])
        max = Math.max(max, p[k])
      }
  const middle = (min + max) / 2,
    range = Math.max(0.01, max - min)
  return lanes.map(({ scene, keys, points, channels }) => {
    const y = (value: number) => 50 - (68 * (value - middle)) / range
    const lines = channels.map((channel) => ({
      channel,
      points: points.map((p) => (100 * p.time) / v.duration + ',' + y(p[channel])).join(' '),
    }))
    const markers = points.flatMap((p) => {
      const key = keys.get(p.time)
      return key ? [{ ...key, y: y(p[channels[0]]), seek: cameraFrame(scene, v.fps, p.time) }] : []
    })
    return { id: scene.id, lines, markers }
  })
}
