<script setup lang="ts">
import {
  onMounted,
  onBeforeUnmount,
  shallowRef,
  useTemplateRef,
  watch,
  computed,
  nextTick,
  watchEffect,
} from 'vue'
import Konva from 'konva/lib/Core'
import { Group, Ungroup, Hand, Lock, LockOpen, Pencil, Plus, Trash2, Waves } from 'lucide-vue-next'
import { clamp, clone, moment, type Box, type Video, type Images, type Visual } from './model'
import {
  cornerPoint,
  corners,
  findElement,
  rename,
  rounded,
  tagOffset,
  themes,
  transformBox,
  type Corner,
} from './elementEditing'
import {
  addPoint,
  branchAt,
  currentMotion,
  distance,
  dragHandle,
  getMotion,
  handles,
  limits,
  normal,
  preset,
  pull,
  samplePath,
  setEndpoint,
  simplifyStroke,
  type Handle,
  type Hit,
  type Point,
  type Sample,
} from './pathEditing'
import { drawOverlay } from './editOverlay'
import {
  assertEditable,
  bounds,
  breakGroup,
  createGroup,
  groupById,
  hasDrag,
  hitVisual,
  inheritedLock,
  leafIds,
  moveTogether,
  parents,
  resolveTarget,
  sceneFor,
  studioObjects,
} from './groupEditing'
import {
  absoluteGrip,
  appendDrag,
  beyond,
  dragSlots,
  relativeGrip,
  suggestDrag,
  type DragPlan,
  type Pair,
} from './dragEditing'
import DragComposer from './DragComposer.vue'
import { videoFrames } from './videoFrames'

const p = withDefaults(
  defineProps<{
    video: Video
    time: number
    images: Images
    playing: boolean
    mode: 'select' | 'mark' | 'readonly'
    selected?: string
    box?: Box
    label?: string
    actionId?: string
    autoKey?: boolean
    drawPath?: boolean
    fullPath?: boolean
    original?: Video
    cursorOnly?: boolean
    studio?: boolean
    showRoute?: boolean
    safeArea?: boolean
    previewRipple?: boolean
  }>(),
  { previewRipple: undefined },
)
const emit = defineEmits<{
  pause: []
  select: [id?: string]
  edit: [id: string]
  area: [box: Box]
  readonly: []
  change: [video: Video, selectId?: string]
  tip: [msg: string]
  action: [id: string]
  drawPath: [v: boolean]
  createdDrag: [video: Video, id: string]
}>()
const board = useTemplateRef('board')
const frame = useTemplateRef('frame')
const top = useTemplateRef('top')
const input = useTemplateRef('input')
const area = shallowRef<Box>()
const labelAbove = shallowRef(false)
const scale = shallowRef(1)
const draft = shallowRef<Video>()
const video = computed(() => draft.value ?? p.video)
const time = computed(() => moment(p.video, p.time))
const transitioning = computed(() => !!window.ReviewPlayer.transitionAt?.(p.video, time.value))
const editable = computed(
  () => p.mode === 'select' && !p.playing && !transitioning.value && !!window.ReviewPlayer.sampleElement,
)
const interactive = computed(() => p.studio && !p.cursorOnly && p.mode === 'select')
const scene = computed(() => video.value.scenes.find((s) => s.start <= time.value && s.end > time.value))
const extra = shallowRef<string[]>([])
const plan = shallowRef<DragPlan>()
function objectsAt(source: Video) {
  const all =
    p.studio && !p.cursorOnly
      ? studioObjects(source, time.value, 'canvas')
      : window.ReviewPlayer.objects(source, time.value)
  return p.cursorOnly && p.mode === 'select'
    ? all.filter((o) => o.type === 'cursor' || o.type === 'tag')
    : all
}
const objects = computed(() => (p.playing ? [] : objectsAt(video.value)))
const primary = computed(() => objects.value.find((o) => o.id === p.selected))
const members = computed(() => objects.value.filter((o) => o.id === p.selected || extra.value.includes(o.id)))
const selection = computed(() => {
  const obj = primary.value
  if (!obj) return
  if (members.value.length > 1)
    return {
      ...bounds(members.value),
      id: obj.id,
      type: 'multi',
      locked: members.value.some((o) => o.locked),
    }
  return obj
})
const ancestorLock = computed(() => p.selected && inheritedLock(video.value, p.selected))
const actionForPreview = computed(() =>
  p.showRoute && typeof window.ReviewPlayer.path === 'function' && !transitioning.value
    ? currentMotion(video.value, time.value)
    : undefined,
)
const playbackPath = computed(() => {
  const m = actionForPreview.value
  return m ? samplePath(video.value, m) : undefined
})
const previewRoute = computed(() => {
  const m = actionForPreview.value
  if (!m) return
  const { start, end } = window.ReviewPlayer.motionRange(m)
  if (time.value < start - 0.28 || time.value > end + 0.55) return
  return playbackPath.value
})
const motion = computed(() =>
  editable.value &&
  ((p.selected && p.selected === video.value.cursor?.id) ||
    (!p.selected && !!actionForPreview.value && !!previewRoute.value)) &&
  typeof window.ReviewPlayer.path === 'function'
    ? currentMotion(video.value, time.value, p.actionId)
    : undefined,
)
const route = computed(() => (motion.value ? samplePath(video.value, motion.value) : []))
const points = computed(() => (motion.value ? handles(motion.value, route.value) : []))
const gripOrigin = computed(() => {
  const m = motion.value
  if (!p.studio || !m?.grip || !m.target || m.effect === 'enter') return
  return window.ReviewPlayer.gripBox(video.value, m.target, m.id)
})
const original = computed(() => {
  const m = p.original && motion.value && getMotion(p.original, motion.value.id)
  return m ? samplePath(p.original!, m) : undefined
})
const others = computed(() =>
  p.fullPath && motion.value
    ? video.value.cursor?.motions
        ?.filter((m) => m.id !== motion.value!.id)
        .map((m) => samplePath(video.value, m))
    : undefined,
)
const resizable = computed(
  () =>
    editable.value &&
    selection.value &&
    !selection.value.locked &&
    !ancestorLock.value &&
    !selection.value.mask &&
    !['cursor', 'tag', 'group', 'multi'].includes(selection.value.type) &&
    !dragTarget(selection.value.id),
)
const editing = shallowRef<Visual>()
const content = shallowRef('')
const ink = shallowRef<Point[]>()
type Target = { obj?: Visual; corner?: Corner; handle?: Handle; hit?: Hit }
type Gesture = Target & {
  start: Point
  pointer: number
  path: Sample[]
  action?: string
  moved?: boolean
  error?: string
  priorPlan?: DragPlan
  shift?: boolean
}
const hover = shallowRef<Target>({})
const gesture = shallowRef<Gesture>()
const hovered = computed(() => gesture.value ?? hover.value)
const cursor = computed(() => {
  if (p.mode === 'mark' || p.drawPath || plan.value) return 'crosshair'
  if (hovered.value.corner) return ['nw', 'se'].includes(hovered.value.corner) ? 'nwse-resize' : 'nesw-resize'
  if (gesture.value) return 'grabbing'
  if (hover.value.handle || hover.value.hit) return 'grab'
  if (hover.value.obj) return hover.value.obj.locked ? 'pointer' : 'move'
  return 'default'
})
let stage: Konva.Stage, layer: Konva.Layer, observer: ResizeObserver
const films = videoFrames(draw)
const previewSource = computed(() => {
  const v = video.value,
    cursor = v.cursor
  if (!cursor || p.previewRipple === undefined) return v
  return {
    ...v,
    cursor: {
      ...cursor,
      ripple: p.previewRipple,
      clicks: cursor.clicks?.map((c) => ({ ...c, ripple: p.previewRipple })),
    },
  }
})
function draw() {
  const canvas = frame.value,
    v = video.value
  if (!canvas) return
  if (canvas.width !== v.width) canvas.width = v.width
  if (canvas.height !== v.height) canvas.height = v.height
  // Preview-only changes must never alter a stored click or exported frame.
  const source = previewSource.value
  window.ReviewPlayer.draw(canvas.getContext('2d')!, source, p.time, films.sources(p.images))
}
function resize() {
  if (!board.value || !top.value) return
  const { width, height } = board.value.getBoundingClientRect()
  const k = Math.min(width / p.video.width, height / p.video.height)
  if (!k) return
  const w = Math.max(1, Math.round(p.video.width * k)),
    h = Math.max(1, Math.round(p.video.height * k))
  scale.value = w / p.video.width
  labelAbove.value = height - h > 60
  const wrap = top.value.parentElement!
  wrap.style.width = w + 'px'
  wrap.style.height = h + 'px'
  stage.size({ width: w, height: h })
  layer.scale({ x: scale.value, y: h / p.video.height })
  outlines()
}
function outlines() {
  if (!layer) return
  const guides = {
    safeArea: p.safeArea ? { x: 0, y: 0, w: p.video.width, h: p.video.height } : undefined,
    guide: previewRoute.value,
  }
  if (p.playing) return drawOverlay(layer, guides)
  const { obj, hit } = hovered.value
  let highlight
  if (motion.value && hit && !hit.ambiguous && !ink.value && normal(motion.value)) {
    const { from, to } = limits(video.value, motion.value, route.value, hit.t)
    highlight = route.value.filter((s) => s.t >= from && s.t <= to)
  }
  drawOverlay(layer, {
    ...guides,
    guide: motion.value ? undefined : guides.guide,
    selected: transitioning.value ? undefined : selection.value,
    members: extra.value.length ? members.value : undefined,
    placement: placement.value,
    gripOrigin: gripOrigin.value,
    preview: area.value || p.box,
    resize: resizable.value,
    hover:
      obj?.id !== p.selected && !gesture.value && !editing.value && !transitioning.value && !plan.value
        ? obj
        : undefined,
    paths: others.value,
    route: route.value,
    original: original.value,
    points: points.value,
    highlight,
    ink: ink.value,
    readOnly: p.mode === 'readonly',
  })
}
function point(e: PointerEvent | MouseEvent) {
  const r = top.value!.getBoundingClientRect()
  return {
    x: clamp((e.clientX - r.left) / r.width, 0, 1) * p.video.width,
    y: clamp((e.clientY - r.top) / r.height, 0, 1) * p.video.height,
  }
}
function pickLayer(id?: string, shift = false) {
  if (
    interactive.value &&
    editable.value &&
    shift &&
    id &&
    p.selected &&
    sceneFor(p.video, p.selected) &&
    sceneFor(p.video, id)
  ) {
    if (parents(scene.value, id)[0]?.id !== scope.value) {
      emit('tip', '请在同一层级多选，按 Esc 返回上一级')
      return
    }
    if (id === p.selected) {
      if (extra.value.length) {
        const [first, ...rest] = extra.value
        emit('select', first)
        void nextTick(() => (extra.value = rest))
      }
      return
    }
    extra.value = extra.value.includes(id) ? extra.value.filter((key) => key !== id) : [...extra.value, id]
    return
  }
  extra.value = []
  emit('select', id)
}
function enterGroup(group: Visual, at: Point) {
  if (group.locked || inheritedLock(p.video, group.id)) return emit('tip', '请先解锁组合')
  const item = tappedObject(objects.value, at, group.id)
  if (item && item.id !== group.id && parents(scene.value, item.id)[0]?.id === group.id) pickLayer(item.id)
}
function groupSelection(ungroup = false) {
  if (!editable.value || !interactive.value || !selection.value) return
  const v = clone(p.video)
  try {
    const id = ungroup
      ? breakGroup(v, selection.value.id)
      : createGroup(
          v,
          members.value.map((m) => m.id),
        )
    extra.value = []
    emit('change', v, id)
  } catch (e) {
    emit('tip', (e as Error).message)
  }
}
const placement = computed(() => {
  const d = plan.value,
    obj = selection.value
  if (!d || !obj) return
  const source = absoluteGrip(obj, d.grip)
  const start = d.effect === 'enter' ? beyond(p.video, obj, d.grip, d.side) : source
  const end = d.effect === 'exit' ? beyond(p.video, obj, d.grip, d.side) : d.release
  const [x, y] = start
  return {
    from: { x, y },
    to: { x: end[0], y: end[1] },
    ghost: { x: obj.x + end[0] - source[0], y: obj.y + end[1] - source[1], w: obj.w, h: obj.h },
  }
})
const slotOptions = computed(() => {
  const d = plan.value,
    s = scene.value
  if (!d || !s) return []
  return dragSlots(p.video, s, leafIds(s, d.target), time.value, d.effect)
})
function beginDrag() {
  emit('pause')
  const obj = primary.value
  if (!editable.value || !interactive.value || !obj || !scene.value) return
  if (extra.value.length) return emit('tip', '请先点击组合，再为多个对象添加拖拽')
  if (p.video.cursor?.locked) return emit('tip', '请先解锁指针')
  try {
    assertEditable(scene.value, obj.id)
    plan.value = suggestDrag(p.video, obj, obj.id)
  } catch (e) {
    emit('tip', (e as Error).message)
  }
}
function setDragPoint(g: Gesture, a: Point) {
  const obj = selection.value,
    d = g.priorPlan
  if (!obj || !d) return
  const inside = hitVisual(obj, g.start)
  const grip = inside ? relativeGrip(obj, [g.start.x, g.start.y]) : d.grip
  const precise = distance(g.start, a) * scale.value < 3
  const release: Pair =
    d.effect === 'enter' && precise && inside
      ? absoluteGrip(obj, grip)
      : d.effect === 'exit' || (precise && inside)
        ? d.release
        : [a.x, a.y]
  plan.value = { ...d, grip, release }
}
function createDrag() {
  const d = plan.value,
    obj = primary.value,
    s = scene.value
  if (!d || !s || !obj || !editable.value || !interactive.value) return
  try {
    const copy = clone(p.video),
      slot = slotOptions.value[d.slot]
    if (!slot) throw Error('分镜内没有足够空档，请先缩短鼠标动作')
    const target = window.ReviewPlayer.groupBox(p.video, d.target, slot.start)
    if (!target) throw Error('对象在抓取时不可见，请更换抓取时间')
    assertEditable(s, d.target)
    const motion = appendDrag(copy, target, d, slot)
    window.ReviewPlayer.motion(copy)
    plan.value = undefined
    emit('createdDrag', copy, motion.id)
  } catch (e) {
    emit('tip', (e as Error).message)
  }
}
function dragTarget(id: string) {
  return hasDrag(p.video, id, time.value)
}
function tappedObject(list: Visual[], a: Point, scope?: string) {
  const leaf = [...list].reverse().find((item) => item.type !== 'group' && hitVisual(item, a))
  if (!leaf || !interactive.value || ['cursor', 'tag'].includes(leaf.type)) return leaf
  const id = resolveTarget(scene.value, leaf.id, scope)
  return list.find((item) => item.id === id) ?? leaf
}
const scope = computed(() => (p.selected ? parents(scene.value, p.selected)[0]?.id : undefined))
function targetAt(a: Point): Target {
  const px = 1 / scale.value
  const list = p.playing ? objectsAt(p.video) : objects.value
  const obj = tappedObject(list, a, scope.value)
  if (!editable.value) return { obj }
  const selected = selection.value
  if (selected && resizable.value) {
    const corner = corners.find((c) => distance(a, cornerPoint(selected, c)) <= 8 * px)
    if (corner) return { obj: selected, corner }
  }
  if (motion.value) {
    const handle = points.value
      .filter((h) => distance(h, a) <= 10 * px)
      .sort((x, y) => {
        const gap = distance(a, x) - distance(a, y)
        if (Math.abs(gap) > px || x.time == null || y.time == null) return gap
        return Math.abs(x.time - time.value) - Math.abs(y.time - time.value)
      })[0]
    if (handle) return { handle }
    const hit = branchAt(route.value, a, time.value, 8 * px)
    if (hit && obj?.type !== 'cursor') return { hit }
    if (obj?.type === 'cursor') return { obj, hit: { ...a, t: time.value, ambiguous: false } }
  }
  // The active layer owns drags through overlaps. A tap still selects the frontmost object.
  return { obj: selected && hitVisual(selected, a) ? selected : obj }
}

// Opening the inspector between two taps changes the canvas scale. Keep the
// original text under the second tap even though its screen position changed.
let textTap: { obj: Visual; scale: number; at: number; x: number; y: number; original: Point } | undefined
let doubleHandled = 0
function down(e: PointerEvent) {
  if (e.button !== 0 || gesture.value || !e.isPrimary) return
  if (p.mode === 'readonly') return emit('readonly')
  emit('pause')
  if (transitioning.value && p.mode === 'select')
    return emit('tip', '转场中可预览或框选标注，请在转场外调整对象')
  const prior = textTap
  textTap = undefined
  if (
    prior &&
    !e.shiftKey &&
    !plan.value &&
    editable.value &&
    prior.obj.id === p.selected &&
    prior.scale !== scale.value &&
    e.timeStamp - prior.at < 450 &&
    Math.hypot(e.clientX - prior.x, e.clientY - prior.y) < 4
  ) {
    if (prior.obj.type === 'group') enterGroup(prior.obj, prior.original)
    else startEdit(prior.obj)
    doubleHandled = e.timeStamp
    e.preventDefault()
    return
  }
  const start = point(e)
  const target = plan.value ? {} : targetAt(start)
  if (p.drawPath && motion.value && normal(motion.value)) ink.value = [start]
  const m =
    target.handle || target.hit || ink.value
      ? motion.value
      : editable.value && target.obj?.type === 'cursor'
        ? currentMotion(p.video, time.value)
        : undefined
  gesture.value = {
    ...target,
    start,
    pointer: e.pointerId,
    priorPlan: plan.value,
    shift: e.shiftKey,
    path: m ? (motion.value ? route.value : samplePath(p.video, m)) : [],
    action: m?.id,
  }
  top.value!.setPointerCapture(e.pointerId)
}
function drag(v: Video, g: Gesture, dx: number, dy: number) {
  const { obj, hit, handle, action, path } = g
  if (obj?.locked) throw Error('请先解锁对象')
  if (action && (hit || handle || obj?.type === 'cursor')) {
    const m = getMotion(v, action)!
    if (v.cursor?.locked || m.locked) throw Error('请先解锁指针或动作')
    if (m.type === 'drag' && m.target) {
      const s = sceneFor(v, m.target)
      if (s) assertEditable(s, m.target)
    }
    if (handle) return dragHandle(v, m, path, handle, dx, dy)
    if (hit?.ambiguous) throw Error('这里有重叠轨迹，请移动播放头后重试')
    const t = obj?.type === 'cursor' ? time.value : hit!.t
    if (obj && currentMotion(v, t)?.id !== m.id) throw Error('请先将播放头移到选中动作')
    if (obj && normal(m) && (t <= path[0].t || t >= path[path.length - 1].t)) {
      const end = t <= path[0].t ? 'from' : 'to'
      const q = end === 'from' ? path[0] : path[path.length - 1]
      return setEndpoint(v, m, end, [q.x + dx, q.y + dy])
    }
    return pull(v, m, path, t, dx, dy)
  }
  if (!obj) return
  if (obj.type === 'tag') {
    if (v.cursor?.locked) throw Error('请先解锁指针')
    const old = tagOffset(v)
    Object.assign(v.cursor!.tag!, { dx: rounded(old.dx + dx), dy: rounded(old.dy + dy) })
  } else {
    if (obj.type === 'multi' || obj.type === 'group') {
      const zoom = window.ReviewPlayer.camera?.(v, time.value).zoom ?? 1
      return moveTogether(
        v,
        obj.type === 'multi' ? members.value.map((o) => o.id) : [obj.id],
        dx / zoom,
        dy / zoom,
        time.value,
      )
    }
    if (inheritedLock(v, obj.id)) throw Error('请先解锁上级组合')
    if (dragTarget(obj.id)) throw Error('此对象的位置由抓取动作控制，请调整动作手柄')
    // Hit boxes and marks are in output pixels. The camera translation
    // cancels out of a drag delta. Never write projected bounds into the scene.
    const source = findElement(v, obj.id)
    if (!source) throw Error('对象已移除，请重新选择')
    const local = window.ReviewPlayer.sampleElement(source, time.value)
    const zoom = window.ReviewPlayer.camera?.(v, time.value).zoom ?? 1
    transformBox(v, local, dx / zoom, dy / zoom, time.value, !!p.autoKey, g.corner)
  }
}
function move(e: PointerEvent) {
  const g = gesture.value,
    a = point(e)
  if (!g) {
    if (!p.playing && p.mode !== 'readonly') hover.value = targetAt(a)
    return
  }
  if (g.pointer !== e.pointerId) return
  if (g.priorPlan && selection.value) {
    setDragPoint(g, a)
    return
  }
  if (ink.value) {
    if (distance(a, ink.value[ink.value.length - 1]) * scale.value >= 2) ink.value = [...ink.value, a]
    return
  }
  if (distance(a, g.start) * scale.value < 2) {
    if (g.moved) {
      g.error = undefined
      draft.value = undefined
      area.value = undefined
    }
    return
  }
  g.moved = true
  const dx = a.x - g.start.x,
    dy = a.y - g.start.y
  if (p.mode === 'mark') {
    area.value = {
      x: Math.min(a.x, g.start.x),
      y: Math.min(a.y, g.start.y),
      w: Math.abs(dx),
      h: Math.abs(dy),
    }
  } else if (editable.value && (g.obj || g.handle || g.hit)) {
    try {
      const v = clone(p.video)
      drag(v, g, dx, dy)
      if (v.cursor) window.ReviewPlayer.motion(v)
      draft.value = v
      g.error = undefined
    } catch (error) {
      g.error = (error as Error).message
      draft.value = undefined
    }
  }
}

function up(e: PointerEvent) {
  const g = gesture.value
  if (!g || g.pointer !== e.pointerId) return
  const b = area.value,
    v = draft.value,
    stroke = ink.value
  const tapped = point(e)
  if (g.priorPlan) {
    setDragPoint(g, tapped)
    return cancel()
  }
  cancel()
  if (stroke && g.action) {
    emit('drawPath', false)
    return applyEdit((copy) => {
      const m = getMotion(copy, g.action!)!
      if (copy.cursor?.locked || m.locked) throw Error('请先解锁指针或动作')
      const path = g.path
      const via = simplifyStroke(path[0], path[path.length - 1], [...stroke, tapped], 5 / scale.value)
      preset(m, 'route', via)
    })
  }
  if (g.error) return emit('tip', g.error)
  if (b && b.w > 4 && b.h > 4) return emit('area', b)
  if (v) {
    const id = g.action ? v.cursor?.id : g.obj?.id
    if (g.action) emit('action', g.action)
    emit('change', v, id)
  } else if (!g.hit && !g.handle && !g.moved) {
    const obj = tappedObject(objectsAt(p.video), tapped, scope.value)
    pickLayer(obj?.id, g.shift)
    if ((obj?.text || obj?.type === 'group') && editable.value && !g.shift)
      textTap = { obj, scale: scale.value, at: e.timeStamp, x: e.clientX, y: e.clientY, original: tapped }
    if (obj?.type === 'cursor' && editable.value) {
      const m = currentMotion(p.video, time.value)
      if (m) emit('action', m.id)
    }
  }
}
function cancel() {
  const id = gesture.value?.pointer
  gesture.value = undefined
  if (id != null && top.value?.hasPointerCapture(id)) top.value.releasePointerCapture(id)
  area.value = undefined
  hover.value = {}
  ink.value = undefined
  if (!editing.value) draft.value = undefined
}
function applyEdit(update: (v: Video) => void, id = p.selected) {
  if (!editable.value) return
  try {
    const copy = clone(p.video)
    update(copy)
    if (copy.cursor) window.ReviewPlayer.motion(copy)
    emit('change', copy, id)
  } catch (error) {
    emit('tip', (error as Error).message)
  }
}
function edit(e: MouseEvent) {
  if (
    !editable.value ||
    p.drawPath ||
    editing.value ||
    plan.value ||
    e.shiftKey ||
    (doubleHandled > 0 && e.timeStamp - doubleHandled < 100)
  )
    return
  const a = point(e),
    { obj, hit, handle } = targetAt(a)
  if (handle) return
  if (hit && motion.value && obj?.type !== 'cursor') {
    if (hit.ambiguous) return emit('tip', '这里有重叠轨迹，请移动播放头后重试')
    const m = motion.value
    if (m.grip) return emit('tip', '拖动轨迹中段调整弧度，使用端点调整抓放位置')
    if (m.locked || p.video.cursor?.locked) return emit('tip', '请先解锁动作')
    return applyEdit((v) => addPoint(getMotion(v, m.id)!, route.value, hit))
  }
  if (obj?.type === 'group') return enterGroup(obj, a)
  if (obj?.text != null) {
    emit('edit', obj.id)
    startEdit(obj)
  }
}
function startEdit(obj: Visual) {
  textTap = undefined
  if (obj.locked || inheritedLock(p.video, obj.id) || (obj.type === 'tag' && p.video.cursor?.locked))
    return emit('tip', '请先解锁对象')
  editing.value = obj
  content.value = obj.text ?? ''
  void nextTick(() => input.value?.select())
}
function addTag() {
  if (!editable.value) return
  const v = clone(p.video)
  if (!v.cursor || v.cursor.locked) return
  if (v.cursor.tag) return emit('select', v.cursor.tag.id)
  const id = 'tag-' + crypto.randomUUID()
  v.cursor.tag = { id, text: 'Cursor', color: '#2f81f7' }
  let obj = window.ReviewPlayer.objects(v, p.time).find((o) => o.id === id)
  if (!obj) {
    const pos = window.ReviewPlayer.motion(v)(time.value)
    const scale = (v.cursor.size ?? v.height * 0.075) / 54
    v.cursor.tag.dx = pos.x > v.width / 2 ? -145 * scale : 31 * scale
    v.cursor.tag.dy = pos.y > v.height / 2 ? -60 * scale : 34 * scale
    obj = window.ReviewPlayer.objects(v, p.time).find((o) => o.id === id)
  }
  if (!obj) return emit('tip', '请先定位到指针可见的画面')
  draft.value = v
  startEdit(obj)
}
defineExpose({ addTag, pickLayer, beginDrag })
function finishEdit(save: boolean) {
  const obj = editing.value
  if (!obj) return
  const v = draft.value ?? clone(p.video)
  editing.value = undefined
  draft.value = undefined
  if (!save || !editable.value || (content.value === obj.text && obj.id === p.selected)) return
  try {
    rename(v, obj.id, content.value)
    emit('change', v, obj.id)
  } catch (error) {
    emit('tip', (error as Error).message)
  }
}
function toggleLock() {
  const obj = selection.value
  if (!obj) return
  if (obj.type === 'tag' && p.video.cursor?.locked) return emit('tip', '请先解锁指针')
  applyEdit((v) => {
    const target =
      obj.type === 'tag'
        ? v.cursor!.tag
        : obj.type === 'cursor'
          ? v.cursor
          : (groupById(v, obj.id) ?? findElement(v, obj.id))
    if (target) target.locked = !target.locked
  })
}
function removeTag() {
  if (!p.video.cursor?.tag || p.video.cursor.locked || p.video.cursor.tag.locked) return
  applyEdit((v) => {
    delete v.cursor!.tag
  }, p.video.cursor.id)
}
function cursorSize(e: Event) {
  const control = e.target as HTMLInputElement
  if (!(control.valueAsNumber > 0)) {
    control.value = String(p.video.cursor?.size ?? p.video.height * 0.075)
    return emit('tip', '请输入大于 0 的指针尺寸')
  }
  applyEdit((v) => (v.cursor!.size = control.valueAsNumber))
}
const textStyle = computed(() => {
  const obj = editing.value!,
    k = scale.value
  const w = clamp(obj.w * k, 120, p.video.width * k),
    h = clamp(obj.h * k, 34, p.video.height * k)
  const x = clamp(obj.x * k, 0, p.video.width * k - w),
    y = clamp(obj.y * k, 0, p.video.height * k - h)
  return {
    left: x + 'px',
    top: y + 'px',
    width: w + 'px',
    height: h + 'px',
    fontSize: clamp((obj.size ?? obj.h * 0.56) * k, 14, h * 0.85) + 'px',
    fontWeight: obj.weight ?? 600,
  }
})
const toolbarStyle = computed(() => {
  const obj = selection.value!,
    k = scale.value
  const w = obj.type === 'cursor' ? 235 : obj.type === 'multi' ? 144 : obj.type === 'group' ? 178 : 131
  const x = clamp((obj.x + obj.w / 2) * k - w / 2, 4, p.video.width * k - w - 4)
  const y = obj.y * k > 58 ? obj.y * k - 51 : (obj.y + obj.h) * k + 10
  return { left: Math.max(0, x) + 'px', top: clamp(y, 0, p.video.height * k - 43) + 'px', maxWidth: '100%' }
})
function keys(e: KeyboardEvent) {
  if (
    p.mode !== 'select' ||
    document.fullscreenElement ||
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLTextAreaElement ||
    e.target instanceof HTMLSelectElement
  )
    return
  if (interactive.value && editable.value && !editing.value) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!plan.value && !gesture.value) groupSelection(e.shiftKey)
      return
    }
    if (
      e.key === 'Escape' &&
      !gesture.value &&
      !p.drawPath &&
      (plan.value || extra.value.length || scope.value)
    ) {
      e.stopImmediatePropagation()
      if (plan.value) plan.value = undefined
      else if (extra.value.length) extra.value = []
      else emit('select', scope.value)
      return
    }
  }
  if (e.key === 'Escape' && (gesture.value || p.drawPath)) {
    e.stopImmediatePropagation()
    cancel()
    if (p.drawPath) emit('drawPath', false)
  } else if (e.key === 'Delete' && selection.value?.type === 'tag' && editable.value) {
    e.preventDefault()
    e.stopImmediatePropagation()
    removeTag()
  }
}
watch(
  () => [p.time, p.video, p.mode],
  () => {
    plan.value = undefined
    if (gesture.value || editing.value) {
      finishEdit(false)
      cancel()
    }
    hover.value = {}
  },
)
watch(
  () => p.playing,
  (playing) => {
    if (playing) {
      extra.value = []
      plan.value = undefined
      finishEdit(false)
      cancel()
      if (p.drawPath) emit('drawPath', false)
    }
  },
)
watch(
  () => [p.actionId, p.selected, p.mode],
  () => {
    if (p.drawPath) emit('drawPath', false)
  },
)
watch([() => p.selected, () => p.mode, () => p.time], () => {
  extra.value = []
  plan.value = undefined
})
watch([() => p.video.width, () => p.video.height], resize)
watch(() => [p.images, previewSource.value, p.time], draw)
onMounted(() => {
  stage = new Konva.Stage({ container: top.value!, width: 1, height: 1 })
  layer = new Konva.Layer({ listening: false })
  stage.add(layer)
  watchEffect(outlines, { flush: 'post' })
  observer = new ResizeObserver(resize)
  observer.observe(board.value!)
  window.addEventListener('keydown', keys, true)
  draw()
  resize()
})
onBeforeUnmount(() => {
  films.dispose()
  window.removeEventListener('keydown', keys, true)
  observer?.disconnect()
  stage?.destroy()
})
</script>
<template>
  <div ref="board" class="board" :class="{ placing: !!plan }">
    <div class="viewport" :class="{ labelAbove }">
      <canvas ref="frame" class="frame" />
      <div
        ref="top"
        class="overlay"
        :class="mode"
        :style="{ cursor }"
        @pointerdown="down"
        @pointermove="move"
        @pointerleave="hover = {}"
        @pointerup="up"
        @pointercancel="cancel"
        @lostpointercapture="cancel"
        @dblclick="edit"
      />
      <span v-if="label" class="frame-label">{{ label }}</span>
      <input
        v-if="editing"
        ref="input"
        class="inline-text"
        :aria-label="editing.type === 'tag' ? '名牌文字' : '原地编辑文字'"
        v-model="content"
        :style="textStyle"
        @keydown.stop
        @keydown.enter="!$event.isComposing && finishEdit(true)"
        @keydown.esc="finishEdit(false)"
        @blur="finishEdit(true)"
      />
      <div
        v-else-if="editable && selection && !gesture && !drawPath && !plan && !ancestorLock"
        class="float-tools"
        :style="toolbarStyle"
      >
        <template v-if="selection.type === 'multi'">
          <button title="组合 · Ctrl + G" @click="groupSelection()">
            <Group />组合 {{ members.length }} 项
          </button>
          <button title="清除多选" @click="extra = []">取消</button>
        </template>
        <template v-else-if="interactive && scene && sceneFor(video, selection.id) && !ancestorLock">
          <button v-if="!selection.locked" @click="beginDrag" title="为选中对象添加拖拽"><Hand />拖拽</button>
          <button
            v-if="selection.type === 'group' && !selection.locked"
            @click="groupSelection(true)"
            title="解组 · Ctrl + Shift + G"
          >
            <Ungroup />解组
          </button>
        </template>
        <template v-if="selection.type === 'cursor' && video.cursor && !video.cursor.locked">
          <button v-if="!video.cursor.tag" @click="addTag"><Plus />名牌</button>
          <button v-else @click="emit('select', video.cursor.tag.id)">名牌</button>
          <select
            aria-label="指针主题"
            :value="video.cursor.theme ?? 'yangbuyiya'"
            @change="applyEdit((v) => (v.cursor!.theme = ($event.target as HTMLSelectElement).value))"
          >
            <option v-for="(name, key) in themes" :key="key" :value="key">{{ name }}</option>
          </select>
          <input
            aria-label="指针大小"
            type="number"
            min="1"
            :value="video.cursor.size ?? video.height * 0.075"
            @change="cursorSize"
          />
          <button
            title="点击波纹"
            :class="{ on: video.cursor.ripple !== false }"
            @click="applyEdit((v) => (v.cursor!.ripple = v.cursor!.ripple === false))"
          >
            <Waves />
          </button>
        </template>
        <button
          v-if="selection.text && !selection.locked && !ancestorLock && selection.type !== 'multi'"
          title="编辑文字"
          @click="startEdit(selection)"
        >
          <Pencil />
        </button>
        <button v-if="selection.type === 'tag' && !selection.locked" title="删除名牌" @click="removeTag">
          <Trash2 />
        </button>
        <button
          v-if="selection.type !== 'multi' && !ancestorLock"
          :title="selection.locked ? '解锁对象' : '锁定对象'"
          @click="toggleLock"
        >
          <Lock v-if="selection.locked" /><LockOpen v-else />
        </button>
      </div>
      <div v-if="ancestorLock && editable && !plan" class="draw-note">{{ ancestorLock.name }} 已锁定</div>
      <div v-if="drawPath && editable" class="draw-note">按住手绘新路径 · Esc 取消</div>
    </div>
    <DragComposer
      v-if="editable && plan && selection && scene && !gesture"
      v-model="plan"
      :video="video"
      :box="selection"
      :scene="scene"
      :slots="slotOptions"
      @cancel="plan = undefined"
      @add="createDrag"
    />
  </div>
</template>
<style scoped>
.inline-text {
  position: absolute;
  padding: 1px 4px;
  margin: 0;
  background: #18191cec;
  border: 2px solid var(--accent);
  box-shadow: 0 2px 12px #17191b30;
}
.float-tools,
.draw-note {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 2px;
  background: #1c1e23;
  color: #ebedef;
  padding: 4px;
  border: 1px solid #3c3e44;
  border-radius: 9px;
  box-shadow: 0 4px 16px #0003;
  font-size: 12px;
  overflow: auto;
  scrollbar-width: none;
}
.float-tools button {
  padding: 5px;
  gap: 2px;
}
.float-tools select {
  width: 69px;
  font-size: 11px;
  padding: 0;
}
.float-tools input {
  width: 42px;
  font-size: 12px;
  padding: 3px 1px 3px 4px;
  margin: 0;
}
.float-tools svg {
  width: 15px;
  height: 15px;
}
.draw-note {
  pointer-events: none;
  bottom: 10px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 12px;
  white-space: nowrap;
}
.board {
  position: relative;
}
/* A floating inspector can cover the drop point on a small display. Keep
   the selection and bring the inspector back immediately after placement. */
@media (max-width: 980px) {
  :global(.body:has(.board.placing) > aside) {
    display: none;
  }
}
.float-tools button {
  white-space: nowrap;
  flex-shrink: 0;
}
.float-tools button:hover {
  color: var(--accent);
}
.float-tools :is(input, select) {
  flex-shrink: 0;
}
.desk:fullscreen .float-tools,
.desk:fullscreen .inline-text,
.desk:fullscreen .draw-note,
.desk:fullscreen .frame-label {
  display: none;
}
</style>
