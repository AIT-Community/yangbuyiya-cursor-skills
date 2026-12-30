<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ArrowLeft,
  PanelRight,
  Maximize2,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  History,
  Layers,
  PanelLeft,
  Maximize,
  MessageSquare,
  MessageSquarePlus,
  MousePointer2,
  Pause,
  Pencil,
  Play,
  Redo2,
  Repeat,
  ScanLine,
  Send,
  StepBack,
  StepForward,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
  X,
  CheckCircle2,
  Lock,
  Volume2,
  VolumeX,
  SplitSquareHorizontal,
  AlertCircle,
  MousePointerClick,
  Type,
  Clapperboard,
  Plus,
  Eye,
} from 'lucide-vue-next'
import {
  api,
  anchorAt,
  changeValue,
  clock,
  type Motion,
  type Job,
  moment,
  notes,
  relocate,
  sceneAt,
  skillName,
  statuses,
  type Anchor,
  type Box,
  type Images,
  type Issue,
  type RequestNote,
  type Span,
  type State,
  type Video,
} from './model'
import ReferencePane from './ReferencePane.vue'
import NoteComposer from './NoteComposer.vue'
import CanvasView from './CanvasView.vue'
import TimeWindow from './TimeWindow.vue'
import Timeline from './Timeline.vue'
import Repair from './Repair.vue'
import Inspector from './Inspector.vue'
import Tracks from './Tracks.vue'
import { useFilm } from './film'
import { frameCapture } from './videoFrames'
import Speech from './Speech.vue'
import { Soundtrack } from './sound'
import { adjust, type Item } from './timing'
import { AudioLines, ListVideo } from 'lucide-vue-next'
import { studioObjects, parents } from './groupEditing'
import { type ActionEntry, movement, subject } from './events'
import ActionRail from './ActionRail.vue'
import TransitionEditor from './TransitionEditor.vue'
import CameraEditor from './CameraEditor.vue'
import { cutAt } from './transition'

const state = shallowRef<State>()
const media = shallowRef<Images>({})
const importedFile = ref<HTMLInputElement>()
type LocalClip = { url: string; name: string; duration: number }
const clip = shallowRef<LocalClip>()
let loadingClip = 0
const error = ref(''),
  notice = ref(''),
  busy = ref(false),
  exporting = ref(false)
const left = ref(innerWidth > 820),
  layers = ref(false),
  panel = ref<'notes' | 'history' | 'edit' | 'speech' | 'click' | 'inspect' | 'transition' | 'camera' | ''>(
    '',
  )
function toggleRail() {
  if (panel.value) {
    closePanel()
    railOpen.value = true
  } else railOpen.value = !railOpen.value
  hideSmallSidebar()
}
function hideSmallSidebar() {
  if (innerWidth <= 820) left.value = false
}
const dialog = ref<'export' | 'copy' | 'restore' | 'compare' | ''>('')
const target = ref(''),
  box = ref<Box>(),
  range = ref<Span>(),
  actionId = ref('')
const prompt = ref(''),
  marking = ref(false),
  follow = ref(''),
  focus = ref('')
const position = ref(0),
  playing = ref(false),
  loop = ref(false),
  speed = ref(1),
  muted = ref(false)
const segment = ref<Span>(),
  beforeTime = ref<number>()
const noteBusy = ref(false)
const reviewWide = ref(false)
const batchDirective = ref('')
const shot = ref('')
const staged = shallowRef<RequestNote[]>([]),
  editIndex = ref(-1),
  command = ref('')
const chosenNotes = computed(() => staged.value.filter((r) => r.checked !== false))
async function selectNotes(checked: boolean, index?: number) {
  if (busy.value || noteBusy.value) return
  const previous = staged.value
  const next = previous.map((n, i) => (index === undefined || i === index ? { ...n, checked } : n))
  staged.value = next
  try {
    await notes(listKey.value, next)
  } catch (e) {
    if (staged.value === next) staged.value = previous
    fail(e)
  }
}
function clearPart(kind: 'action' | 'element' | 'rect' | 'range') {
  if (kind === 'rect') box.value = undefined
  else if (kind === 'range') range.value = undefined
  else if (kind === 'action') actionId.value = ''
  else target.value = actionId.value = ''
}
async function copyReference(text: string, src: string) {
  try {
    if (!window.ClipboardItem) throw Error('clipboard')
    const blob = src.startsWith('data:image/png;base64,')
      ? new Blob([Uint8Array.from(atob(src.slice(22)), (c) => c.charCodeAt(0))], { type: 'image/png' })
      : await (await fetch(src)).blob()
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'image/png': blob }),
    ])
    tip('已复制标注和截图，可粘贴到对话中')
  } catch {
    try {
      await navigator.clipboard.writeText(text)
      tip('浏览器仅支持复制文字，打开截图可另存图片')
    } catch {
      command.value = text
      dialog.value = 'copy'
    }
  }
}
const back = shallowRef<Video[]>([]),
  forward = shallowRef<Video[]>([])
type PendingEdit = Pick<State, 'id' | 'version' | 'draftRevision'> & {
  video: Video
  selectId?: string
  message: string
}
const pendingEdit = shallowRef<PendingEdit>()
const sameBase = computed(() => {
  const s = state.value,
    p = pendingEdit.value
  return !!(s && p && p.id === s.id && p.version === s.version && p.draftRevision === s.draftRevision)
})
function protectEdit(event: BeforeUnloadEvent) {
  if (pendingEdit.value) {
    event.preventDefault()
    event.returnValue = true
  }
}
function downloadEdit() {
  const p = pendingEdit.value
  if (!p) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(p.video, null, 2)], { type: 'application/json' }))
  a.download = '未保存的手调-V' + p.version + '.json'
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
async function retryEdit() {
  const p = pendingEdit.value
  if (!p || !sameBase.value || busy.value) return
  await change(p.video, p.selectId)
}
const desk = ref<HTMLElement>()
const cinema = ref(false)
function changedScreen() {
  cinema.value = document.fullscreenElement === desk.value
}
const canvas = ref<InstanceType<typeof CanvasView>>()
const drawPath = ref(false),
  fullPath = ref(false),
  autoKey = ref(false),
  comparePath = ref(false)
const railOpen = ref(innerWidth > 1000)
const routeVisible = ref(false),
  safeArea = ref(false),
  previewRipple = ref<boolean>()
const cutIndex = ref(0)
const timelineScale = ref(1)
const tracks = ref(false),
  cueIndex = ref(0),
  clickId = ref('')
const clicked = computed(() => video.value?.cursor?.clicks?.find((c) => c.id === clickId.value))
const soundtrack = new Soundtrack(tip)
const soundStatus = ref('')
type View = {
  before: Video
  after: Video
  id?: string
  n: number
  round?: number
  attempt?: string
  anchor?: Anchor
  offset: number
  origin: number
  upgrade?: boolean
  reference?: boolean
  draft?: boolean
}
const view = shallowRef<View>()
const compare = ref<'old' | 'new' | 'split'>('new')
const editing = computed(() => state.value?.draft || state.value?.video)
const video = computed(() => view.value?.after || editing.value)
const scene = computed(() => video.value && sceneAt(video.value, position.value))
const studio = computed(() => !!state.value?.capabilities?.studio && !view.value)
const objects = computed(() =>
  video.value
    ? studio.value
      ? studioObjects(video.value, position.value)
      : window.ReviewPlayer.objects(video.value, position.value)
    : [],
)
const changingScene = computed(
  () => !!(studio.value && video.value && window.ReviewPlayer.transitionAt?.(video.value, position.value)),
)
const actionsVisible = computed(() => railOpen.value && !view.value && (!panel.value || marking.value))
const ready = computed(() => issues.value.filter((i) => i.status === 'ready'))
const versionKey = computed(() =>
  !view.value
    ? 'live'
    : view.value.id
      ? 'issue:' + view.value.id
      : view.value.upgrade
        ? 'upgrade'
        : view.value.reference
          ? 'clip'
          : view.value.draft
            ? 'draft'
            : 'version:' + view.value.n,
)
const compareLabel = computed(() =>
  view.value?.reference
    ? '实时工程'
    : view.value?.draft
      ? '手调草稿'
      : view.value?.upgrade
        ? '升级预览'
        : view.value?.id
          ? '修改后'
          : '历史 V' + view.value?.n,
)
const fullEdit = computed(
  () => state.value?.capabilities?.edit !== false && !state.value?.capabilities?.cursorOnly,
)
const stageEdit = computed(
  () => state.value?.capabilities?.edit !== false && !view.value && !marking.value && !busy.value,
)
const motions = computed(() => video.value?.cursor?.motions || [])
const issues = computed(() => [...(state.value?.items || [])].sort((a, b) => a.anchor.time - b.anchor.time))
const active = computed(() => issues.value.find((i) => i.id === focus.value))
const count = computed(
  () => issues.value.filter((i) => !['accepted', 'rejected'].includes(i.status)).length + staged.value.length,
)
const canPreview = computed(
  () =>
    !!(
      view.value?.id &&
      view.value.id === active.value?.id &&
      active.value?.status === 'ready' &&
      view.value.round === active.value?.round &&
      view.value.attempt === active.value?.attempt
    ),
)
const markers = computed(() =>
  [...issues.value.map((i) => i.anchor), ...staged.value.map((r) => r.anchor)].map((a) =>
    video.value ? (relocate(video.value, a)?.time ?? a.time) : a.time,
  ),
)
const listKey = computed(() => state.value?.root + '#' + state.value?.id)
function sceneMoment(v: Video, index: number, poster = false) {
  const s = v.scenes[index]
  const start = s.start + (v.scenes[index - 1]?.transition?.duration ?? 0) / 2
  const stop = s.end - (s.transition?.duration ?? 0) / 2
  const first = Math.ceil(start * v.fps - 1e-7) / v.fps
  if (first >= stop) return Math.ceil(s.start * v.fps - 1e-7) / v.fps
  if (!poster) return first
  let target = first + Math.min(1.2, (stop - first) * 0.35)
  for (const m of v.cursor?.motions ?? []) {
    if (m.type !== 'drag' || m.effect !== 'enter') continue
    const r = window.ReviewPlayer.motionRange(m)
    if (r.start >= start && r.start < target + 0.75 && r.end + 0.15 < stop)
      target = Math.max(target, r.end + 0.15)
  }
  return Math.min(target, Math.max(first, stop - 1 / v.fps))
}
function chooseScene(index: number) {
  const v = video.value
  if (!v) return
  if (!marking.value && !view.value && ['click', 'edit', 'transition'].includes(panel.value)) {
    panel.value = ''
    target.value = actionId.value = ''
  }
  seek(sceneMoment(v, index))
}
const sceneList = ref<HTMLDivElement>()
watch(
  () => scene.value?.id,
  () => {
    const list = sceneList.value
    const item = list?.querySelector<HTMLElement>('.chosen')
    if (!item || !list) return
    const bounds = list.getBoundingClientRect(),
      area = item.getBoundingClientRect()
    if (area.top < bounds.top || area.bottom > bounds.bottom)
      list.scrollTop += area.top - bounds.top - (bounds.height - area.height) / 2
  },
  { flush: 'post' },
)
const thumbnails = useFilm(
  () => video.value,
  () => media.value,
  (v) => v.scenes.map((_, i) => sceneMoment(v, i, true)),
  200,
)
let timer: number,
  events: EventSource,
  raf: number,
  stamp = 0
function tip(msg: string) {
  notice.value = msg
  clearTimeout(timer)
  timer = window.setTimeout(() => (notice.value = ''), 4300)
}
function fail(e: unknown) {
  tip(e instanceof Error ? e.message : String(e))
}
function readonlyHint() {
  if (changingScene.value) return tip('转场中可标注画面，编辑图层请先移到转场外')
  if (!view.value) return tip('当前运行库只支持播放与标注，请查看工程检查')
  tip(canPreview.value ? '候选只读，请先接受修改或返回编辑' : '当前画面只读，请返回编辑')
}
function applyState(s: State) {
  const old = state.value
  if (old && s.revision <= old.revision) return
  if (old && (old.version !== s.version || old.draftRevision !== s.draftRevision) && !busy.value) {
    back.value = []
    forward.value = []
    tip('工程已更新，当前输入仍保留，请核对后继续')
  }
  if (old && s.version === old.version && s.draftRevision === old.draftRevision) {
    s.draft = old.draft
    s.video = old.video
  }
  if (old && s.version !== old.version) void loadMedia(s.video, s.draft)
  state.value = s
  if (!view.value) position.value = moment(s.draft || s.video, position.value)
}
async function refresh() {
  try {
    const s = await api<State>('state')
    if (!busy.value) {
      const newResult =
        state.value &&
        s.revision > state.value.revision &&
        s.items.find(
          (i) =>
            i.status === 'ready' &&
            !state.value?.items.some(
              (old) =>
                old.id === i.id &&
                old.status === 'ready' &&
                old.round === i.round &&
                old.attempt === i.attempt,
            ),
        )
      applyState(s)
      if (newResult) {
        const idle =
          !panel.value &&
          !view.value &&
          !s.draft &&
          !staged.value.length &&
          !playing.value &&
          !marking.value &&
          !busy.value &&
          !noteBusy.value &&
          !pendingEdit.value &&
          !dialog.value &&
          !target.value &&
          !cinema.value &&
          !document.hidden &&
          !document.activeElement?.matches('input,select,textarea,[contenteditable=true]')
        if (idle) {
          await showIssue(newResult)
          if (view.value?.id === newResult.id) tip('正在预览 Codex 的新结果，正式版未改变')
        } else tip('Codex 有新结果，请在修改意见中查看')
      }
    }
  } catch (e) {
    fail(e)
  }
}
async function mutate(type: string, body: object = {}, onError?: (error: unknown) => void) {
  if (!state.value || busy.value) return false
  const { id: projectId, version, draftRevision } = state.value
  busy.value = true
  try {
    applyState(await api<State>('action', { type, projectId, version, draftRevision, ...body }))
    return true
  } catch (e) {
    if (onError) onError(e)
    else fail(e)
    return false
  } finally {
    busy.value = false
    void refresh()
  }
}
function pause() {
  playing.value = false
  soundStatus.value = ''
  cancelAnimationFrame(raf)
  soundtrack.stop()
}
function jump(t: number) {
  if (!video.value) return
  position.value = moment(video.value, t)
}
function hasSelection() {
  return (
    objects.value.some((o) => o.id === target.value) ||
    (!!actionId.value &&
      target.value === video.value?.cursor?.id &&
      motions.value.some((m) => m.id === actionId.value))
  )
}
function seek(t: number) {
  hideSmallSidebar()
  pause()
  jump(t)
  segment.value = undefined
  if (!marking.value && !view.value) {
    if (panel.value === 'edit' && target.value && hasSelection()) {
      if (target.value === video.value?.cursor?.id) {
        const active = motions.value.find((m) => {
          const r = window.ReviewPlayer.motionRange(m)
          return r.start <= position.value && position.value < r.end
        })
        if (active) actionId.value = active.id
      }
      return
    }
    target.value = ''
    box.value = undefined
    range.value = undefined
    actionId.value = ''
    focus.value = ''
    if (panel.value === 'edit') panel.value = ''
  }
}
function tick(now: number) {
  const v = video.value
  if (!playing.value || !v) return
  const [a, b] = segment.value || [0, v.duration]
  const t = ((now - stamp) * speed.value) / 1000
  if (t >= b) {
    if (loop.value) {
      jump(a)
      play()
      return
    }
    pause()
    jump(segment.value ? (beforeTime.value ?? a) : b)
    segment.value = undefined
    return
  }
  jump(t)
  syncAudio(t)
  raf = requestAnimationFrame(tick)
}
function play() {
  const v = video.value
  if (!v) return
  if (marking.value) {
    tip('请先保存或取消当前标注')
    return
  }
  pause()
  const [a, b] = segment.value || [0, v.duration]
  if (position.value < a || position.value >= b - 1 / v.fps) jump(a)
  playing.value = true
  stamp = performance.now() - (position.value * 1000) / speed.value
  syncAudio(position.value)
  raf = requestAnimationFrame(tick)
}
function syncAudio(t: number) {
  soundStatus.value = soundtrack.sync(
    t + (view.value && compare.value === 'old' ? view.value.offset : 0),
    speed.value,
    muted.value,
  )
}
function localPlay(a: number, b: number, pad = 1) {
  if (!video.value) return
  if (!segment.value) beforeTime.value = position.value
  segment.value = [Math.max(0, a - pad), Math.min(video.value.duration, b + pad)]
  jump(segment.value[0])
  play()
}
function step(n: number) {
  if (video.value) seek(position.value + n / video.value.fps)
}
function toggle() {
  playing.value ? pause() : play()
}
function previewAction() {
  const a =
    motions.value.find((m) => m.id === actionId.value) ||
    motions.value.find((m) => {
      const span = window.ReviewPlayer.motionRange(m)
      return position.value >= span.start && position.value < span.end
    })
  const cue = view.value?.anchor || active.value?.anchor
  if (cue) {
    const r = relocate(video.value!, cue)
    if (!r) return tip('无法可靠定位，请核对原始画面')
    localPlay(r.range?.[0] ?? r.time, r.range?.[1] ?? r.time)
  } else if (a) {
    const span = window.ReviewPlayer.motionRange(a)
    localPlay(span.start, span.end)
  } else if (scene.value) localPlay(scene.value.start, scene.value.end)
}
function objectName(id?: string) {
  return objects.value.find((o) => o.id === id)?.name || id
}
function changeName(path: string) {
  const keys = path
    .slice(1)
    .split('/')
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))
  const labels: Record<string, string> = {
    text: '文字',
    name: '名称',
    size: '字号',
    fill: '填充色',
    color: '颜色',
    via: '途经点',
    start: '开始时间',
    end: '结束时间',
    background: '背景',
    duration: '时长',
    arc: '弯曲程度',
    x: '水平位置',
    y: '垂直位置',
    w: '宽度',
    h: '高度',
    tag: '名牌',
    cursor: '鼠标',
    from: '起点',
    to: '终点',
    audio: '配音',
    audioVolume: '旁白音量',
    effectsVolume: '点击音量',
    music: '音乐',
    volume: '音量',
    fadeIn: '淡入',
    fadeOut: '淡出',
    duck: '自动避让旁白',
    cues: '字幕',
    motions: '运动轨迹',
    clicks: '点击',
    gesture: '手势',
    grip: '抓点',
    groups: '组合',
    members: '组合成员',
    effect: '释放方式',
    landing: '落点',
    physics: '跟随方式',
    direction: '方向',
    transition: '转场',
    guide: '手势引导',
    keyframes: '关键帧',
    camera: '运镜',
    zoom: '缩放',
    express: '动效强度',
  }
  const [root, part, items, id] = keys
  const scene =
    view.value?.after.scenes.find((s) => s.id === part) ??
    view.value?.before.scenes.find((s) => s.id === part)
  const el = scene?.elements.find((e) => e.id === id) ?? scene?.groups?.find((g) => g.id === id)
  let name = ''
  if (root === 'scenes' && scene)
    name = (items === 'elements' || items === 'groups') && id ? el?.name || id : scene.name || scene.id
  if (root === 'cursor' && part) name = (labels[part] || part) + (items && keys.length > 3 ? ' ' + items : '')
  if (root === 'cues') name = '字幕 ' + (part || '')
  const prop = keys.at(-1)!
  return [name, labels[prop] || prop].filter((s, i) => s && (!i || s !== name)).join(' · ')
}
function clearMark() {
  prompt.value = ''
  editIndex.value = -1
  marking.value = false
  follow.value = ''
  box.value = undefined
  range.value = undefined
}
function begin() {
  if (marking.value || noteBusy.value) return
  if (view.value) {
    tip('请在原意见中追加反馈，或返回编辑')
    return
  }
  if (focus.value) {
    target.value = ''
    actionId.value = ''
    range.value = undefined
    box.value = undefined
  }
  pause()
  panel.value = ''
  focus.value = ''
  marking.value = true
}
function span(v: Span) {
  if (view.value && !follow.value) return tip('预览只读，请先点击追加意见')
  if (!marking.value) begin()
  range.value = v
}
function markArea(b: Box) {
  box.value = b
}
function pick(id?: string) {
  pause()
  hideSmallSidebar()
  if (view.value && !marking.value) return readonlyHint()
  if (
    state.value?.capabilities?.cursorOnly &&
    id &&
    !marking.value &&
    id !== video.value?.cursor?.id &&
    id !== video.value?.cursor?.tag?.id
  )
    return tip('当前工程只开放鼠标编辑，可标注其他对象')
  target.value = id || ''
  actionId.value = ''
  if (!marking.value) {
    panel.value = id ? 'edit' : ''
    if (id && id === video.value?.cursor?.id && state.value?.capabilities?.edit) {
      const list = motions.value
      actionId.value =
        list.find((m) => {
          const { start, end } = window.ReviewPlayer.motionRange(m)
          return position.value >= start && position.value < end
        })?.id ||
        [...list].reverse().find((m) => (m.at ?? m.start) <= position.value)?.id ||
        list[0]?.id ||
        ''
    }
  }
}
async function change(video: Video, selectId?: string) {
  const prev = editing.value
  if (!prev || !stageEdit.value || !state.value) return
  const { id, version, draftRevision } = state.value
  pause()
  if (
    await mutate('edit', { video }, (e) => {
      if (
        e instanceof TypeError ||
        e instanceof SyntaxError ||
        (e as { preserveEdit?: boolean })?.preserveEdit ||
        pendingEdit.value
      ) {
        const message =
          e instanceof TypeError || e instanceof SyntaxError
            ? '无法连接工作台，请恢复连接后重试。'
            : String((e as Error).message)
        pendingEdit.value = { video, selectId, id, version, draftRevision, message }
      } else fail(e)
    })
  ) {
    pendingEdit.value = undefined
    back.value = [...back.value.slice(-49), prev]
    forward.value = []
    if (selectId !== undefined) {
      const action = actionId.value
      pick(selectId)
      if (selectId === video.cursor?.id && action) actionId.value = action
    }
    if (panel.value === 'edit' && target.value && !hasSelection()) panel.value = ''
    if (!state.value?.draft) tip('已回到正式版')
    return true
  }
  return false
}
async function createdDrag(v: Video, id: string) {
  if (!(await change(v, v.cursor?.id))) return
  const m = v.cursor?.motions?.find((m) => m.id === id)
  if (m) {
    const r = window.ReviewPlayer.motionRange(m)
    jump((r.start + r.end) / 2)
    chooseAction(id)
    target.value = v.cursor?.id ?? ''
    actionId.value = id
    panel.value = 'edit'
    tracks.value = true
  }
}
function playEntry(e: ActionEntry) {
  pause()
  localPlay(e.time, e.end)
}
function seekEvent(e: ActionEntry) {
  const v = video.value
  if (!v || view.value || marking.value || busy.value) return
  pause()
  segment.value = undefined
  jump(e.time)
  target.value = actionId.value = ''
  if (!stageEdit.value) return
  if (e.kind === 'cut') openCut(v.scenes.findIndex((s) => s.id === e.id))
  else if (e.kind === 'camera') openCamera(e.time)
  else if (e.kind === 'click') {
    clickId.value = e.id
    panel.value = 'click'
  } else chooseAction(e.id)
}
function openCut(i?: number) {
  const v = video.value
  if (!v || !studio.value || !stageEdit.value || v.scenes.length < 2) return
  pause()
  segment.value = undefined
  hideSmallSidebar()
  cutIndex.value = Math.max(
    0,
    Math.min(i ?? v.scenes.findIndex((s) => s.id === scene.value?.id), v.scenes.length - 2),
  )
  panel.value = 'transition'
  target.value = actionId.value = ''
  jump(v.scenes[cutIndex.value].end)
}
async function applyTransition(v: Video, preview: boolean) {
  const index = cutIndex.value
  if (!(await change(v))) return
  const s = v.scenes[index]
  if (s.transition && preview) localPlay(...cutAt(s, s.transition))
  else jump(s.end)
}
async function applyCamera(v: Video, preview?: Span) {
  if ((await change(v)) && preview) localPlay(...preview, 0)
}
function openCamera(t?: number) {
  if (!stageEdit.value || !fullEdit.value) return
  pause()
  hideSmallSidebar()
  if (t !== undefined) jump(t)
  segment.value = undefined
  target.value = actionId.value = ''
  panel.value = 'camera'
}
function renameEvent(id: string, input: Event) {
  const v = structuredClone(video.value!)
  const el = v.cursor?.motions?.find((m) => m.id === id) ?? v.cursor?.clicks?.find((c) => c.id === id)
  if (!el || el.locked || v.cursor?.locked) return
  el.name = (input.target as HTMLInputElement).value.trim() || undefined
  void change(v)
}
function chooseAction(id: string, seekTo = false) {
  if (!stageEdit.value) return
  const m = motions.value.find((x) => x.id === id)
  if (!m) return
  const { start, end } = window.ReviewPlayer.motionRange(m)
  if (seekTo && (position.value < start || position.value >= end))
    jump(Math.ceil(start * video.value!.fps - 1e-8) / video.value!.fps)
  target.value = video.value?.cursor?.id || ''
  actionId.value = id
  panel.value = 'edit'
}
function openSpeech(index?: number) {
  if (!stageEdit.value) return
  pause()
  cueIndex.value =
    index ??
    Math.max(0, video.value?.cues?.findIndex((c) => position.value >= c.start && position.value < c.end) ?? 0)
  target.value = ''
  actionId.value = ''
  panel.value = 'speech'
}
function chooseItem(item: Item) {
  if (!stageEdit.value) return
  const v = video.value!
  pause()
  if (item.kind === '点击' || position.value < item.start || position.value >= item.end)
    jump(Math.ceil(item.start * v.fps - 1e-8) / v.fps)
  if (item.kind === '鼠标') chooseAction(item.id)
  else if (item.kind === '字幕') openSpeech(item.index)
  else if (item.kind === '音频' || item.kind === '音乐') openSpeech()
  else if (item.kind === '点击') {
    target.value = ''
    actionId.value = ''
    clickId.value = item.id
    panel.value = 'click'
  } else pick(item.id)
}
function toggleClick(key: 'locked' | 'fixed' | 'ripple') {
  if (!video.value) return
  const next = structuredClone(video.value)
  const c = next.cursor?.clicks?.find((x) => x.id === clickId.value)
  if (c) {
    c[key] = key === 'ripple' ? !(c.ripple ?? next.cursor?.ripple ?? true) : !c[key]
    void change(next)
  }
}
function changeTime(e: Event) {
  const input = e.target as HTMLInputElement
  const c = clicked.value,
    v = video.value
  if (!v || !c) return
  const next = input.valueAsNumber
  input.value = String(c.at)
  if (!Number.isFinite(next)) return
  try {
    const item: Item = {
      kind: '点击',
      index: v.cursor!.clicks!.indexOf(c),
      id: c.id,
      start: c.at,
      end: c.at,
      title: c.id,
    }
    void change(adjust(v, item, 'move', next - c.at))
  } catch (err) {
    fail(err)
  }
}
async function moveStack(redo: boolean) {
  const src = redo ? forward : back,
    dest = redo ? back : forward
  const video = src.value.at(-1),
    current = editing.value
  if (!video || view.value || !current) return
  if (await mutate('edit', { video })) {
    src.value = src.value.slice(0, -1)
    dest.value = [...dest.value, current]
    if (panel.value === 'edit' && !hasSelection()) pick()
  }
}
async function save() {
  if (view.value) return
  if (await mutate('save')) {
    back.value = []
    forward.value = []
    pick(target.value)
    tip('已保存为正式版 V' + state.value!.version)
  }
}
function exitView() {
  pause()
  clearMark()
  const origin = view.value?.reference || view.value?.draft ? position.value : view.value?.origin
  view.value = undefined
  segment.value = undefined
  if (origin !== undefined) jump(origin)
  target.value = ''
  actionId.value = ''
  focus.value = ''
}
function openPanel(key: typeof panel.value) {
  if (marking.value) return tip('请先保存或取消当前标注')
  hideSmallSidebar()
  const close = panel.value === key
  if (view.value || focus.value) exitView()
  panel.value = close ? '' : key
}
function locate(a: Anchor) {
  if (!video.value) return
  const mapped = relocate(video.value, a)
  if (!mapped) {
    target.value = ''
    actionId.value = ''
    range.value = undefined
    box.value = undefined
    tip('原对象或时序已变化，请查看参考画面并重新定位')
    return
  }
  target.value = mapped.elementId || ''
  actionId.value = mapped.actionId || ''
  box.value = mapped.rect
  range.value = mapped.range
  jump(mapped.time)
}
async function saveNote() {
  if (noteBusy.value || !marking.value || busy.value) return
  noteBusy.value = true
  try {
    await recordNote()
  } catch (e) {
    fail(e)
  } finally {
    noteBusy.value = false
  }
}
async function recordNote() {
  if (!video.value || !prompt.value.trim()) return
  const memo = prompt.value.trim(),
    currentIndex = editIndex.value,
    cycle = follow.value
  const a = anchorAt(
    video.value,
    position.value,
    target.value || undefined,
    box.value,
    range.value,
    actionId.value || undefined,
  )
  if (!relocate(video.value, a)) return tip('当前帧不包含原对象，请重新选择对象或清除选择')
  const originalVideo = video.value
  const shots = await frameCapture(originalVideo, a, media.value)
  if (!marking.value || currentIndex !== editIndex.value || cycle !== follow.value) return
  if (
    originalVideo !== video.value ||
    memo !== prompt.value.trim() ||
    a.time !== moment(originalVideo, position.value)
  )
    return tip('画面已变更，请核对后重新标注')
  const item = issues.value.find((i) => i.id === follow.value)
  const note: RequestNote = {
    prompt: memo,
    checked: staged.value[currentIndex]?.checked ?? true,
    id: item?.id,
    round: item?.round,
    anchor: a,
    shots,
    label: objectName(a.elementId) || a.actionId || (a.rect ? '画面区域' : a.range ? '时间区间' : '当前帧'),
    ref: JSON.stringify(video.value),
  }
  const list = staged.value.slice()
  if (editIndex.value >= 0) list.splice(editIndex.value, 1, note)
  else if (item && list.some((n) => n.id === item.id)) return tip('这条意见已有待提交的补充，请在列表中编辑')
  else list.push(note)
  try {
    await notes(listKey.value, list)
  } catch (e) {
    return fail(e)
  }
  staged.value = list
  clearMark()
  exitView()
  panel.value = 'notes'
}
async function changeNote(n: number, remove = false) {
  if (busy.value || noteBusy.value) return
  const item = staged.value[n]
  if (remove) {
    const list = staged.value.filter((_, i) => i !== n)
    try {
      await notes(listKey.value, list)
      staged.value = list
    } catch (e) {
      fail(e)
    }
    return
  }
  if (item.id) {
    const row = issues.value.find((i) => i.id === item.id)
    if (!row || row.round !== item.round) return tip('意见已进入新一轮，请核对后重新标注')
    await showIssue(row)
  } else exitView()
  panel.value = ''
  marking.value = true
  prompt.value = item.prompt
  follow.value = item.id || ''
  editIndex.value = n
  locate(item.anchor)
}
function focusMark(index: number) {
  if (marking.value) return
  if (issues.value[index]) void showIssue(issues.value[index])
  else void changeNote(index - issues.value.length)
}
function copyText(value: string) {
  command.value = value
  dialog.value = 'copy'
  void copy()
}
function previewUpgrade() {
  const s = state.value!
  if (s.draft) return tip('请先保存草稿')
  pause()
  const after = structuredClone(s.video)
  if (after.legacy) after.legacy.fixRelease = true
  after.runtime = 3
  view.value = { upgrade: true, before: s.video, after, n: s.version, offset: 0, origin: position.value }
  compare.value = 'split'
}
async function createUpgradedCopy() {
  if (!view.value?.upgrade || busy.value) return
  busy.value = true
  try {
    const s = state.value!
    const { url } = await api<{ url: string }>('upgrade', {
      projectId: s.id,
      revision: s.revision,
      apply: true,
    })
    location.assign(url)
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
function copyRoot() {
  command.value = state.value!.root
  dialog.value = 'copy'
  void copy()
}
function copyBatch(batch: string, item?: Issue) {
  const s = state.value!
  command.value =
    `请使用 $${skillName} 处理工作台修改意见。工程路径 ` +
    s.root +
    '，工程 ID ' +
    s.id +
    '，批次 ' +
    batch +
    (item
      ? '，仅处理 ' + item.id + ' 第 ' + item.round + ' 轮，先核对进度，中断或失败时用 --retry 重试。'
      : '。') +
    '请按原始截图和手调保护逐条提交候选，保留正式版。'
  dialog.value = 'copy'
  void copy()
}
async function copy() {
  try {
    await navigator.clipboard.writeText(command.value)
    tip('指令已复制，粘贴到 Codex 发起处理')
  } catch {
    tip('请选中并复制这段指令')
  }
}
async function submit() {
  if (!chosenNotes.value.length || !state.value || busy.value || noteBusy.value) return
  noteBusy.value = true
  const base = state.value
  const pending = staged.value
  const directive = batchDirective.value.trim()
  try {
    const requests = []
    for (const [i, r] of pending.entries()) {
      if (r.checked === false) continue
      const prev = issues.value.find((x) => x.id === r.id)
      const v =
        prev?.status === 'ready'
          ? await api<Video>('preview?id=' + r.id + '&round=' + r.round)
          : editing.value!
      const a = relocate(v, r.anchor)
      if (
        !a ||
        (JSON.stringify(v) !== r.ref && (await frameCapture(v, a, media.value)).original !== r.shots.original)
      ) {
        return tip('第 ' + (i + 1) + ' 条画面已变化，请点开原标注重新定位并保存')
      }
      requests.push({ id: r.id, round: r.round, anchor: a, prompt: r.prompt, shots: r.shots })
    }
    if (pending !== staged.value || base.revision !== state.value.revision)
      return tip('工程发生变化，请核对后再次提交')
    if (await mutate('submit', { requests, directive })) {
      staged.value = pending.filter((n) => n.checked === false)
      batchDirective.value = ''
      reviewWide.value = false
      back.value = []
      forward.value = []
      await notes(listKey.value, staged.value)
      exitView()
      panel.value = 'notes'
      tip('已提交 ' + requests.length + ' 条意见，回到 Codex 发起处理')
    }
  } catch (e) {
    fail(e)
  } finally {
    noteBusy.value = false
  }
}
let viewTicket = 0
async function showIssue(row: Issue, r = row.rounds.at(-1)!) {
  const ticket = ++viewTicket
  const origin = view.value?.origin ?? position.value
  exitView()
  focus.value = row.id
  panel.value = 'notes'
  if (!r.resultFile || r.status === 'failed' || row.status === 'failed') {
    locate(r.anchor)
    return
  }
  try {
    const [before, after] = await Promise.all([
      api<Video>('version?n=' + r.base),
      api<Video>('preview?id=' + row.id + '&round=' + r.round),
    ])
    await loadMedia(before, after)
    if (ticket !== viewTicket || focus.value !== row.id) return
    const a = relocate(after, r.anchor),
      b = relocate(before, r.anchor)
    view.value = {
      before,
      after,
      id: row.id,
      n: r.base,
      round: r.round,
      attempt: r.attempt,
      anchor: r.anchor,
      offset: (b?.time ?? r.anchor.time) - (a?.time ?? r.anchor.time),
      origin,
    }
    compare.value = 'new'
    locate(r.anchor)
  } catch (e) {
    fail(e)
  }
}
async function openVersion(key: string, split = false) {
  if (!state.value || marking.value || noteBusy.value || busy.value) return
  dialog.value = ''
  if (key === 'live') {
    exitView()
    panel.value = ''
    return
  }
  if (key === 'upgrade') return previewUpgrade()
  if (key === 'clip' || key === 'draft') {
    if ((key === 'clip' && !clip.value) || (key === 'draft' && !state.value.draft)) return
    const origin = view.value?.origin ?? position.value
    exitView()
    panel.value = ''
    const after = editing.value!
    view.value = {
      after,
      before: key === 'draft' ? state.value.video : after,
      reference: key === 'clip',
      draft: key === 'draft',
      offset: 0,
      origin,
      n: state.value.version,
    }
    compare.value = 'split'
    return
  }
  if (key.startsWith('issue:')) {
    const item = ready.value.find((r) => r.id === key.slice(6))
    if (item) await showIssue(item)
  } else if (key.startsWith('version:')) {
    panel.value = 'history'
    await history(Number(key.slice(8)))
  }
  if (split && view.value) compare.value = 'split'
}
function toggleCompare() {
  if (marking.value) return
  if (view.value) {
    compare.value = compare.value === 'split' ? 'new' : 'split'
    return
  }
  if (state.value?.draft) {
    void openVersion('draft')
    return
  }
  if (ready.value.length === 1) {
    void openVersion('issue:' + ready.value[0].id, true)
    return
  }
  if (clip.value) {
    void openVersion('clip')
    return
  }
  if (!ready.value.length && state.value && state.value.history.length > 1) {
    void openVersion('version:' + state.value.history.at(-2)!.version, true)
    return
  }
  pause()
  dialog.value = 'compare'
}
async function importClip(event: Event) {
  const el = event.target as HTMLInputElement
  const file = el.files?.[0]
  el.value = ''
  if (!file || marking.value) return
  if (!/\.(mp4|webm|mov|m4v)$/i.test(file.name)) return tip('请选择 MP4、WebM 或 MOV 视频')
  pause()
  const url = URL.createObjectURL(file)
  const loading = ++loadingClip
  const probe = document.createElement('video')
  probe.muted = true
  probe.preload = 'metadata'
  try {
    await new Promise<void>((ok, fail) => {
      const timeout = setTimeout(() => fail(Error()), 10000)
      probe.onloadedmetadata = () => {
        clearTimeout(timeout)
        ok()
      }
      probe.onerror = () => {
        clearTimeout(timeout)
        fail(Error())
      }
      probe.src = url
    })
    if (!probe.videoWidth || !Number.isFinite(probe.duration) || !probe.duration) throw Error()
    if (loading !== loadingClip || marking.value || leaving) {
      URL.revokeObjectURL(url)
      return
    }
    const old = clip.value
    clip.value = { url, name: file.name, duration: probe.duration }
    await openVersion('clip')
    await nextTick()
    if (old) URL.revokeObjectURL(old.url)
    tip('参考视频仅在本页使用，按同一时间对比，声音来自实时工程')
  } catch {
    URL.revokeObjectURL(url)
    tip('无法读取参考视频，请选择浏览器能播放的本机视频')
  } finally {
    probe.onerror = probe.onloadedmetadata = null
    probe.removeAttribute('src')
    probe.load()
  }
}
function clipError() {
  removeClip()
  tip('参考视频解码失败')
}
function removeClip() {
  if (!clip.value) return
  if (view.value?.reference) exitView()
  URL.revokeObjectURL(clip.value.url)
  clip.value = undefined
}
async function history(n: number) {
  const ticket = ++viewTicket
  const origin = view.value?.origin ?? position.value
  exitView()
  try {
    const after = await api<Video>('version?n=' + n)
    await loadMedia(after)
    if (ticket !== viewTicket || panel.value !== 'history') return
    view.value = { after, before: state.value!.video, n, origin, offset: 0 }
    compare.value = 'new'
    jump(origin)
  } catch (e) {
    fail(e)
  }
}
async function restore() {
  if (await mutate('restore', { target: view.value?.n })) {
    dialog.value = ''
    exitView()
    back.value = []
    forward.value = []
    tip('已恢复所选内容 · V' + state.value!.version)
  }
}
function followUp(row: Issue) {
  if (row.group?.length && row.status === 'ready') return tip('请先接受或退回关联组')
  if (row.status === 'ready' && !canPreview.value) return tip('请先打开最新一轮候选')
  if (row.status !== 'ready' && view.value) {
    exitView()
    focus.value = row.id
    locate(row.anchor)
  }
  compare.value = 'new'
  pause()
  marking.value = true
  follow.value = row.id
  panel.value = ''
}
async function review(row: Issue, type: string, resolve?: string) {
  if (!canPreview.value) return tip('请先打开最新候选')
  if (await mutate(type, { id: row.id, attempt: row.attempt, round: row.round, resolve, group: row.group })) {
    back.value = []
    forward.value = []
    exitView()
    tip(
      type === 'reject'
        ? '已退回，原内容保持不变'
        : resolve === 'local'
          ? '已保留本地冲突项 · V' + state.value!.version
          : '已完成审核 · 正式版 V' + state.value!.version,
    )
  }
}
const format = ref('mp4'),
  asPreview = ref(false),
  saveFirst = ref(false)
function showExport() {
  pause()
  asPreview.value = false
  saveFirst.value = false
  dialog.value = 'export'
}
const job = shallowRef<Job>()
let leaving = false
async function watchExport(first: Job) {
  exporting.value = true
  try {
    job.value = first
    while (job.value.status === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 400))
      if (leaving) return
      job.value = await api<Job>('job?id=' + first.id)
    }
    if (job.value.status !== 'done') throw Error(job.value.text)
    const a = document.createElement('a')
    a.href = './job?id=' + first.id + '&download=1'
    a.download = job.value.name!
    a.click()
    tip('已生成 ' + job.value.name + '，工程 exports 目录保留副本')
  } catch (e) {
    fail(e)
  } finally {
    exporting.value = false
  }
}
async function download() {
  if (saveFirst.value) {
    if (!state.value?.draft || view.value) return tip('草稿已变化，请重新选择导出来源')
    if (!(await mutate('save'))) return
    back.value = []
    forward.value = []
  }
  const s = state.value!
  if (asPreview.value && !canPreview.value) return tip('候选已变更，请重新打开')
  exporting.value = true
  dialog.value = ''
  try {
    const result = await api<Job>('export', {
      background: true,
      projectId: s.id,
      version: s.version,
      format: format.value,
      time: position.value,
      ...(asPreview.value
        ? { id: view.value?.id, round: view.value?.round, attempt: view.value?.attempt }
        : {}),
    })
    await watchExport(result)
  } catch (e) {
    fail(e)
  } finally {
    exporting.value = false
  }
}
function keys(e: KeyboardEvent) {
  if (pendingEdit.value) return
  if (e.isComposing) return
  if (e.key === 'Escape') {
    if (shot.value) {
      shot.value = ''
      return
    }
    if (noteBusy.value) return
    if (reviewWide.value && !dialog.value) {
      reviewWide.value = false
      return
    }
    if (drawPath.value) {
      drawPath.value = false
      return
    }
    if (dialog.value) dialog.value = ''
    else if (marking.value) {
      clearMark()
      panel.value = 'notes'
    } else if (view.value) exitView()
    else {
      panel.value = ''
      actionId.value = ''
      target.value = ''
      box.value = undefined
      focus.value = ''
      range.value = undefined
    }
    return
  }
  if (
    dialog.value ||
    shot.value ||
    reviewWide.value ||
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLTextAreaElement ||
    e.target instanceof HTMLSelectElement
  )
    return
  if (
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !e.repeat &&
    e.code === 'KeyM' &&
    !view.value &&
    !marking.value
  ) {
    e.preventDefault()
    begin()
    return
  }
  if (e.code === 'Space') {
    e.preventDefault()
    toggle()
  }
  if (e.key === 'ArrowLeft') step(-1)
  if (e.key === 'ArrowRight') step(1)
  if (!view.value && (e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault()
    void save()
  }
  if (!view.value && (e.metaKey || e.ctrlKey) && e.key === 'z') {
    e.preventDefault()
    void moveStack(e.shiftKey)
  }
}
async function saveFrame() {
  if (!video.value || !state.value) return
  try {
    const left = view.value && compare.value === 'old' ? view.value : undefined
    if (left?.reference) return tip('请切换到实时工程保存本帧')
    const source = left?.before ?? video.value
    const t = moment(source, position.value + (left?.offset ?? 0))
    const { original: clean } = await frameCapture(source, anchorAt(source, t), media.value)
    const link = document.createElement('a')
    const ext = clean.startsWith('data:image/png') ? 'png' : 'jpg'
    link.download = state.value.name + '-' + clock(t, source.fps).replaceAll(':', '-') + '.' + ext
    link.href = clean
    link.click()
  } catch (e) {
    fail(e)
  }
}
function fullscreen() {
  document.fullscreenElement ? void document.exitFullscreen() : void desk.value?.requestFullscreen()
}
function selectMotion(m: Motion) {
  if (view.value) return readonlyHint()
  const fps = video.value!.fps
  seek(Math.ceil((m.at ?? m.start) * fps - 1e-6) / fps)
  actionId.value = m.id
  target.value = video.value?.cursor?.id || ''
  if (!marking.value) panel.value = 'edit'
}
function closePanel() {
  reviewWide.value = false
  exitView()
  panel.value = ''
}
watch([panel, focus, marking], () => {
  if (panel.value !== 'notes' || focus.value || marking.value) reviewWide.value = false
})
watch(batchDirective, (v) => {
  try {
    if (!state.value) return
    const k = 'studio-directive:' + listKey.value
    if (v) sessionStorage.setItem(k, v)
    else sessionStorage.removeItem(k)
  } catch {}
})
watch(speed, () => {
  if (playing.value) play()
})
watch(
  () => (view.value && compare.value === 'old' ? view.value.before : video.value),
  (v) => {
    soundtrack.load(v)
    if (playing.value) play()
  },
)
watch([target, view, marking], () => {
  drawPath.value = false
  fullPath.value = false
  comparePath.value = false
  autoKey.value = false
})
async function loadMedia(...sources: (Video | undefined | null)[]) {
  const images: Images = {}
  for (const a of sources.flatMap((v) => v?.assets || [])) {
    if (Object.hasOwn(media.value, a.id) || Object.hasOwn(images, a.id) || a.type === 'audio') continue
    const url = './media?id=' + encodeURIComponent(a.id)
    if (a.type === 'video') {
      const movie = document.createElement('video')
      movie.muted = true
      movie.preload = 'none'
      movie.src = url
      images[a.id] = movie
    }
    if (a.type === 'image') {
      const img = new Image()
      img.src = url
      try {
        await img.decode()
        images[a.id] = img
      } catch {
        tip('素材 ' + a.path + ' 无法加载，请检查对应版本的原件')
      }
    }
  }
  if (Object.keys(images).length) media.value = { ...media.value, ...images }
}
onMounted(async () => {
  try {
    const s = await api<State>('state')
    if (s.job?.status === 'running') void watchExport(s.job)
    else job.value = s.job
    document.title = s.name + ' · ' + skillName + ' 动效工作台'
    await loadMedia(s.video, s.draft)
    applyState(s)
    try {
      staged.value = await notes(listKey.value)
      if (staged.value.length)
        batchDirective.value = sessionStorage.getItem('studio-directive:' + listKey.value) ?? ''
    } catch (e) {
      fail(e)
    }
    events = new EventSource('./events')
    events.onmessage = refresh
    window.addEventListener('keydown', keys)
    window.addEventListener('beforeunload', protectEdit)
    const params = new URLSearchParams(location.search)
    tracks.value = params.has('tracks')
      ? params.get('tracks') !== '0'
      : !!(
          s.capabilities?.studio &&
          (s.video.cursor?.gesture || s.video.scenes.some((sc) => sc.groups?.length || sc.transition)) &&
          innerHeight >= 720 &&
          innerWidth >= 1000
        )
    const id = params.get('compare')
    const chosen = motions.value.find((m) => m.id === params.get('motion'))
    if (fullEdit.value && chosen && !id) {
      selectMotion(chosen)
      const r = window.ReviewPlayer.motionRange(chosen)
      jump((r.start + r.end) / 2)
    }
    if (!id && !chosen && params.has('time')) jump(Math.max(0, Number(params.get('time')) || 0))
    if (fullEdit.value && !id && !chosen && params.has('mix')) openSpeech()
    if (params.has('route')) routeVisible.value = true
    const row = issues.value.find((i) => i.id === id && i.status === 'ready')
    if (row) {
      await showIssue(row)
      if (innerWidth >= 1100) compare.value = 'split'
    }
  } catch (e) {
    error.value = String(e)
  }
})
onBeforeUnmount(() => {
  leaving = true
  if (clip.value) URL.revokeObjectURL(clip.value.url)
  events?.close()
  pause()
  clearTimeout(timer)
  window.removeEventListener('keydown', keys)
  window.removeEventListener('beforeunload', protectEdit)
})
</script>
<template>
  <div v-if="state && video" class="shell" :inert="!!pendingEdit">
    <header>
      <div class="brand">
        <svg viewBox="0 0 32 28" width="30" height="26" fill="none" aria-label="动效工作台">
          <path
            d="M3 4 19 14 3 24Z M16 5 29 14 16 23"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2.6"
          />
        </svg>
      </div>
      <b class="project" :title="state.root">{{ state.name }}</b>
      <button class="badge" title="工程检查" @click="openPanel('inspect')">
        <span class="led" :class="{ bad: state.checks.errors.length }" />
        {{ state.draft ? '草稿已保存' : '已保存' }} · V{{ state.version }}
      </button>
      <span class="grow" />
      <button
        class="icon optional"
        :disabled="!back.length || !!view || busy"
        @click="moveStack(false)"
        title="撤销"
      >
        <Undo2 />
      </button>
      <button
        class="icon optional"
        :disabled="!forward.length || !!view || busy"
        @click="moveStack(true)"
        title="重做"
      >
        <Redo2 />
      </button>
      <button
        class="icon"
        :class="{ on: panel === 'history' }"
        title="版本历史"
        @click="openPanel('history')"
      >
        <History />
      </button>
      <button v-if="state.draft && !view" class="soft" @click="save" :disabled="busy">保存</button>
      <i class="rule" />
      <label class="version-field" title="选择预览版本">
        <Layers /><select
          :value="versionKey"
          aria-label="选择预览版本"
          :disabled="marking || busy"
          @change="openVersion(($event.target as HTMLSelectElement).value)"
        >
          <option value="live">实时工程</option>
          <option v-if="state.draft" value="draft">手调草稿</option>
          <option v-if="clip" value="clip">参考 · {{ clip.name }}</option>
          <option v-if="view?.upgrade" value="upgrade">升级预览</option>
          <option v-for="r in ready" :key="r.id" :value="'issue:' + r.id">
            候选 · {{ r.prompt.slice(0, 26) }}
          </option>
          <option v-if="view?.id && !ready.some((r) => r.id === view?.id)" :value="'issue:' + view.id">
            第 {{ view.round }} 轮
          </option>
          <option v-for="h in [...state.history].reverse()" :key="h.version" :value="'version:' + h.version">
            V{{ h.version }} · {{ h.label }}
          </option></select
        ><ChevronDown />
      </label>
      <button
        class="soft header-compare"
        :disabled="marking || busy"
        :class="{ on: view && compare === 'split' }"
        title="切换同时间对比"
        @click="toggleCompare"
      >
        <SplitSquareHorizontal /><span>左右对比</span>
      </button>
      <button
        class="soft header-import"
        :disabled="marking || busy"
        title="导入本机视频作临时参考"
        @click="importedFile?.click()"
      >
        <Plus /><span>导入版本</span>
      </button>
      <input
        type="file"
        hidden
        ref="importedFile"
        accept="video/mp4,video/webm,video/quicktime,.m4v"
        @change="importClip"
      />
      <button class="soft notes-btn" :class="{ on: panel === 'notes' }" @click="openPanel('notes')">
        <MessageSquare /><span>修改意见</span
        ><span class="count" :class="{ fresh: ready.length }">{{ count }}</span>
      </button>
      <button class="accent" @click="showExport" :disabled="exporting">
        <Download />{{ exporting ? (job?.percent || 0) + '%' : '导出' }}<ChevronDown :size="14" />
      </button>
    </header>
    <div class="body">
      <aside v-if="left" class="left">
        <div class="tabs">
          <button :class="{ active: !layers }" @click="layers = false"><Clapperboard />分镜</button
          ><button :class="{ active: layers }" @click="layers = true"><Layers />图层</button>
        </div>
        <div v-if="!layers" ref="sceneList" class="scroll scenes">
          <button
            v-for="(s, i) in video.scenes"
            :key="s.id"
            class="scene"
            :class="{ chosen: scene?.id === s.id }"
            @click="chooseScene(i)"
          >
            <div class="still" :style="{ aspectRatio: video.width + '/' + video.height }">
              <img :src="thumbnails[i]" alt="" />
            </div>
            <span :title="s.name"
              >{{ s.name }}<time>{{ clock(s.start, video.fps) }}</time></span
            >
            <em>{{ String(i + 1).padStart(2, '0') }}</em>
          </button>
        </div>
        <div v-else class="scroll layer-list">
          <small>{{ scene?.name }} · {{ objects.length }} 层</small>
          <button
            v-for="o in [...objects].reverse()"
            :key="o.id"
            :class="{ on: o.id === target }"
            :style="{ paddingLeft: 9 + parents(scene, o.id).length * 13 + 'px' }"
            @click="studio ? canvas?.pickLayer(o.id, $event.shiftKey) : pick(o.id)"
          >
            <Type v-if="o.type === 'title' || o.type === 'text'" /><Layers v-else />{{ o.name || o.id
            }}<Lock v-if="o.locked" />
          </button>
          <small v-if="motions.length && state.capabilities?.edit">鼠标动作</small>
          <button
            v-for="a in state.capabilities?.edit ? motions : []"
            :key="a.id"
            :class="{ on: a.id === actionId }"
            @click="selectMotion(a)"
          >
            <MousePointerClick /><span :title="movement(video, a)">{{ a.name || a.id }}</span>
            <em>{{ clock(a.at ?? a.start) }}</em>
          </button>
        </div>
        <button class="health" @click="openPanel('inspect')">
          <AlertCircle v-if="state.checks.errors.length" /><CheckCircle2 v-else />工程检查<ChevronRight />
        </button>
      </aside>
      <main>
        <nav>
          <button class="icon" title="折叠或展开分镜" @click="left = !left"><PanelLeft /></button>
          <span class="spec">{{ video.width }} × {{ video.height }}　{{ video.fps }} fps</span>
          <div v-if="!view" class="tools">
            <button :class="{ on: !marking }" @click="clearMark"><MousePointer2 />选择</button>
            <button :class="{ on: marking }" @click="begin"><MessageSquarePlus />标注</button>
          </div>
          <div v-else class="tools">
            <button :class="{ on: compare === 'old' }" @click="compare = 'old'">
              {{ view.reference ? '参考视频' : view.id || view.draft ? '原版' : '当前版' }}
            </button>
            <button :class="{ on: compare === 'new' }" @click="compare = 'new'">
              {{ compareLabel }}
            </button>
            <button title="左右对比" :class="{ on: compare === 'split' }" @click="compare = 'split'">
              <SplitSquareHorizontal />
            </button>
          </div>
          <span class="grow" />
          <button v-if="view?.reference" title="移除本机参考" @click="removeClip"><Trash2 /></button>
          <button v-if="view" @click="exitView" class="leave-view"><ArrowLeft /><span>返回编辑</span></button>
          <button v-else-if="!marking && fullEdit" class="soft speak-btn" @click="openSpeech()">
            <AudioLines />字幕与配音
          </button>
          <button
            v-if="!view && !marking"
            class="icon"
            title="动作列表"
            :class="{ on: actionsVisible }"
            @click="toggleRail"
          >
            <PanelRight />
          </button>
        </nav>
        <div class="desk" ref="desk" @fullscreenchange="changedScreen">
          <div class="screens">
            <ReferencePane
              v-if="view?.reference && clip && compare !== 'new'"
              :clip="clip"
              :time="position"
              :fps="video.fps"
              :speed="speed"
              :playing="playing"
              @error="clipError"
            />
            <CanvasView
              v-else-if="view && compare !== 'new'"
              :video="view.before"
              :time="moment(view.before, position + view.offset)"
              :images="media"
              :speed="speed"
              :playing="playing"
              mode="readonly"
              :label="view.id ? '修改前' : '当前版'"
              @readonly="readonlyHint"
            />
            <CanvasView
              v-if="!view || compare !== 'old'"
              :studio="studio"
              :show-route="routeVisible && !view"
              :safe-area="safeArea && !view"
              :preview-ripple="view ? undefined : previewRipple"
              @created-drag="createdDrag"
              :video="video"
              :time="position"
              :images="media"
              :speed="speed"
              :playing="playing"
              ref="canvas"
              :cursor-only="state.capabilities?.cursorOnly"
              :selected="target"
              :action-id="actionId"
              :auto-key="autoKey"
              :draw-path="drawPath"
              :full-path="fullPath"
              :original="comparePath ? state.video : undefined"
              @draw-path="drawPath = $event"
              @action="chooseAction($event)"
              @tip="tip"
              @change="change"
              :box="box"
              :mode="marking ? 'mark' : view || state.capabilities?.edit === false ? 'readonly' : 'select'"
              :label="view ? compareLabel + ' · 只读' : undefined"
              @pause="pause"
              @select="pick"
              @area="markArea"
              @edit="pick"
              @readonly="readonlyHint"
            />
          </div>
          <Teleport defer to="#playback" :disabled="cinema">
            <div class="controls">
              <span class="time"
                >{{ clock(position, video.fps) }} <em>/ {{ clock(video.duration, video.fps) }}</em></span
              ><small class="fps">{{ video.fps }} FPS</small>
              <div v-if="!cinema" class="time-zoom" title="按住 Ctrl 滚轮缩放时间轴，放大后滚动查看">
                <button title="缩小时间轴" :disabled="timelineScale === 1" @click="timelineScale /= 2">
                  <ZoomOut />
                </button>
                <button title="显示整片" :class="{ on: timelineScale > 1 }" @click="timelineScale = 1">
                  {{ timelineScale === 1 ? '适应' : timelineScale + '×' }}
                </button>
                <button title="放大时间轴" :disabled="timelineScale === 8" @click="timelineScale *= 2">
                  <ZoomIn />
                </button>
              </div>
              <div class="transport">
                <button title="上一帧" @click="step(-1)"><StepBack /></button>
                <button class="play" :title="playing ? '暂停' : '播放'" @click="toggle">
                  <Pause v-if="playing" fill="currentColor" /><Play v-else fill="currentColor" />
                </button>
                <button title="下一帧" @click="step(1)"><StepForward /></button>
              </div>
              <span class="grow" />
              <button title="循环播放" :class="{ on: loop }" @click="loop = !loop"><Repeat /></button>
              <button title="播放本段" class="optional" @click="previewAction"><ScanLine />本段</button>
              <select v-model.number="speed" title="播放速度">
                <option v-for="rate in [0.5, 0.75, 1, 1.25, 1.5, 2]" :key="rate" :value="rate">
                  {{ rate }}×
                </option>
              </select>
              <button
                v-if="video.audio || video.music || video.cursor?.clicks?.some((c) => c.sound)"
                :title="muted ? '取消静音' : '静音'"
                class="monitor-sound"
                :class="{
                  'sound-bad': muted || soundStatus === '音频受阻',
                  'sound-on': playing && soundStatus === '音频播放中',
                }"
                :aria-pressed="muted"
                @click="muted = !muted"
              >
                <VolumeX v-if="muted" /><Volume2 v-else />
                <span>{{ muted ? '已静音' : soundStatus || '声音已开' }}</span>
              </button>
              <button title="保存当前帧" @click="saveFrame"><Camera /></button>
              <button title="全屏" @click="fullscreen"><Maximize /></button>
            </div>
          </Teleport>
        </div>
      </main>
      <ActionRail
        v-if="actionsVisible"
        :video="video"
        :time="position"
        :studio="studio && fullEdit"
        :disabled="busy || marking"
        :route="routeVisible"
        :safe="safeArea"
        :ripple="previewRipple ?? video.cursor?.ripple ?? true"
        @route="routeVisible = !routeVisible"
        @safe="safeArea = !safeArea"
        @ripple="previewRipple = !(previewRipple ?? video.cursor?.ripple ?? true)"
        @close="railOpen = false"
        @play="playEntry"
        @seek="seekEvent"
        @camera="openCamera()"
        @transition="openCut()"
      />
      <NoteComposer
        v-if="marking"
        v-model="prompt"
        :follow="!!follow"
        :video="video"
        :images="media"
        :time="position"
        :action="actionId"
        :element="target"
        :box="box"
        :range="range"
        :name="objectName(target) ?? target"
        :previous="staged[editIndex]?.shots.annotated"
        :busy="noteBusy"
        @save="saveNote"
        @clear="clearPart"
        @cancel="clearMark"
        @preview="shot = $event"
      />
      <div v-if="reviewWide" class="scrim note-scrim" @click="reviewWide = false"></div>
      <aside v-if="panel && !marking" class="right" :class="{ 'notes-expanded': reviewWide }">
        <div class="panel-head">
          <strong>{{
            {
              notes: '修改意见',
              history: '版本历史',
              inspect: '工程检查',
              edit: '当前对象',
              speech: '字幕与配音',
              click: '点击事件',
              camera: '运镜',
              transition: '场景转场',
            }[panel]
          }}</strong><span class="grow" />
          <button
            v-if="panel === 'notes' && !view"
            class="icon"
            :title="reviewWide ? '停靠到右侧' : '展开意见列表'"
            @click="reviewWide = !reviewWide"
          >
            <Maximize2 />
          </button>
          <button class="icon" title="关闭面板" @click="closePanel">
            <X />
          </button>
        </div>
        <div class="scroll content">
          <template v-if="panel === 'edit'">
            <Inspector
              :studio="studio"
              @plan-drag="canvas?.beginDrag()"
              :cursor-only="state.capabilities?.cursorOnly"
              v-if="state.capabilities?.edit !== false"
              :video="video"
              :time="position"
              :selected="target"
              :action-id="actionId"
              :busy="busy"
              :auto-key="autoKey"
              :draw-path="drawPath"
              :compare-path="comparePath"
              :full-path="fullPath"
              @auto-key="autoKey = $event"
              @draw-path="drawPath = $event"
              @compare-path="comparePath = $event"
              @full-path="fullPath = $event"
              @change="change"
              @action="chooseAction($event, true)"
              @select="pick"
              @add-tag="canvas?.addTag()"
              @tip="tip"
            />
            <p v-else>此运行库支持查看和标注。升级副本后可以微调。</p>
            <label v-if="studio && actionId && target === video.cursor?.id" class="motion-name"
              >动作名称
              <input
                :key="actionId"
                :value="motions.find((m) => m.id === actionId)?.name"
                :placeholder="actionId"
                :disabled="busy || video.cursor?.locked || motions.find((m) => m.id === actionId)?.locked"
                maxlength="60"
                @change="renameEvent(actionId, $event)"
              />
            </label>
            <button class="wide accent" @click="begin"><MessageSquarePlus />标注此对象</button>
          </template>
          <TransitionEditor
            v-else-if="panel === 'transition'"
            :video="video"
            :index="cutIndex"
            :busy="busy"
            @apply="applyTransition"
            @select="openCut"
            @play="localPlay"
            @tip="tip"
          />
          <CameraEditor
            v-else-if="panel === 'camera'"
            :video="video"
            :time="position"
            :busy="busy"
            @change="applyCamera"
            @play="(a, b) => localPlay(a, b, 0)"
            @seek="seek"
            @tip="tip"
          />
          <Speech
            v-else-if="panel === 'speech'"
            :video="video"
            :index="cueIndex"
            :busy="busy"
            :state="state"
            @seek="jump"
            @change="change"
            @tip="tip"
          />
          <template v-else-if="panel === 'click' && clicked">
            <h3>{{ subject(video, clicked.target) || clicked.id }}</h3>
            <label v-if="studio" class="motion-name"
              >事件名称<input
                :key="clicked.id"
                :value="clicked.name"
                :placeholder="clicked.id"
                :disabled="busy || clicked.locked || video.cursor?.locked"
                maxlength="60"
                @change="renameEvent(clicked.id, $event)"
            /></label>
            <label
              >点击时刻（秒）<input
                type="number"
                min="0"
                :max="video.duration"
                step="0.01"
                :disabled="clicked.locked || clicked.fixed || video.cursor?.locked"
                :value="clicked.at"
                @change="changeTime"
            /></label>
            <p>
              首个反馈帧为第 {{ Math.ceil(clicked.at * video.fps - 1e-8) }} 帧，箭尖、波纹与按钮响应共同定位。
            </p>
            <button class="wide soft" :disabled="video.cursor?.locked" @click="toggleClick('locked')">
              {{ clicked.locked ? '解锁点击' : '锁定点击' }}
            </button>
            <button
              class="wide soft"
              :disabled="clicked.locked || video.cursor?.locked"
              @click="toggleClick('fixed')"
            >
              {{ clicked.fixed ? '取消固定时刻' : '固定点击时刻' }}
            </button>
            <button
              class="wide soft"
              :disabled="clicked.locked || video.cursor?.locked"
              @click="toggleClick('ripple')"
            >
              {{ (clicked.ripple ?? video.cursor?.ripple ?? true) ? '隐藏波纹' : '显示波纹' }}
            </button>
            <button class="soft wide" @click="localPlay(clicked.at, clicked.at)"><Play />播放本段</button>
          </template>
          <template v-else-if="panel === 'history'">
            <p>只读预览历史版本，恢复会保留已有记录。</p>
            <section v-for="h in [...state.history].reverse()" :key="h.version">
              <button class="history" @click="history(h.version)">
                <b>V{{ h.version }}</b
                >{{ h.label }}<Eye /></button
              ><small>{{ new Date(h.at).toLocaleString() }}</small>
              <button
                v-if="view?.n === h.version && h.version !== state.version"
                class="soft wide"
                @click="dialog = 'restore'"
              >
                恢复此版本
              </button>
            </section>
          </template>
          <template v-else-if="panel === 'inspect'">
            <h3>{{ state.checks.errors.length ? '工程有缺失项' : '工程检查通过' }}</h3>
            <p>{{ state.name }} · V{{ state.version }} · 运行库 {{ state.capabilities?.version }}</p>
            <Repair v-if="state.missing?.length" :state="state" @tip="tip" @copy="copyText" />
            <p v-if="!fullEdit">
              {{
                state.capabilities?.cursorOnly
                  ? '当前运行库可编辑鼠标，也可标注画面。'
                  : '当前运行库可播放和标注，保留原来的绘制方式。'
              }}
            </p>
            <template v-if="state.capabilities?.canUpgrade">
              <button v-if="!view" class="wide soft" @click="previewUpgrade">对比升级效果</button>
              <template v-else-if="view.upgrade"
                ><p>保留原工程，在同目录创建新副本。历史版本与标注随副本保留。</p>
                <button class="wide accent" :disabled="busy" @click="createUpgradedCopy">确认升级副本</button>
                <button class="wide soft" @click="exitView">取消升级</button></template
              >
            </template>
            <button
              class="wide soft"
              @click="
                copyText(
                  `请用 $${skillName} 检查安装版本、依赖和升级兼容性，保留已有工程和自定义文件。工程路径 ` +
                    state.root,
                )
              "
            >
              复制工具检查指令
            </button>
            <p v-for="msg in [...state.checks.errors, ...state.checks.warnings]" :key="msg" class="warning">
              {{ msg }}
            </p>
            <p>
              分镜 {{ video.scenes.length }}　对象
              {{ video.scenes.flatMap((s) => s.elements).length }}　鼠标动作 {{ motions.length }}
            </p>
            <label>工程位置</label>
            <p>{{ state.root }}</p>
            <button class="soft wide" @click="copyRoot"><Copy />复制工程路径</button>
          </template>
          <template v-else>
            <div v-if="!issues.length && !staged.length" class="empty">
              <MessageSquarePlus />
              <h3>在画面上留一条意见</h3>
              <p>选中元素、框住一块区域，或在时间轴上标出一段视频。</p>
              <button class="soft" @click="begin">开始标注</button>
            </div>
            <div v-if="staged.length" class="batch-check row">
              <label
                ><input
                  type="checkbox"
                  :checked="chosenNotes.length === staged.length"
                  :indeterminate="!!chosenNotes.length && chosenNotes.length < staged.length"
                  :disabled="busy || noteBusy"
                  @change="selectNotes(($event.target as HTMLInputElement).checked)"
                />全选</label
              >
              <span class="grow" /><small>已选 {{ chosenNotes.length }} / {{ staged.length }}</small>
            </div>
            <section
              v-for="(r, i) in staged"
              :key="i"
              class="staged"
              :class="{ unchecked: r.checked === false }"
            >
              <div class="row">
                <input
                  type="checkbox"
                  :aria-label="'选中标注 ' + (i + 1)"
                  :checked="r.checked !== false"
                  :disabled="busy || noteBusy"
                  @change="selectNotes(($event.target as HTMLInputElement).checked, i)"
                />
                <small
                  >#{{ issues.length + i + 1 }}　{{ clock(r.anchor.time, video.fps) }} · {{ r.label }}</small
                ><span class="grow" /> <button title="编辑标注" @click="changeNote(i)"><Pencil /></button
                ><button title="移除标注" @click="changeNote(i, true)"><Trash2 /></button>
              </div>
              <button class="note" @click="changeNote(i)">
                <img :src="r.shots.annotated" alt="原始标注" /><span>{{ r.prompt }}</span>
              </button>
              <div class="ref-buttons row">
                <button @click="shot = r.shots.annotated">查看截图</button>
                <button
                  @click="
                    copyReference(
                      clock(r.anchor.time, video.fps) + ' · ' + r.label + ' ' + r.prompt,
                      r.shots.annotated,
                    )
                  "
                >
                  复制图文
                </button>
              </div>
            </section>
            <section v-for="(r, i) in issues" :key="r.id" class="issue" :class="{ selected: r.id === focus }">
              <div class="row">
                <small>#{{ i + 1 }}　{{ clock(r.anchor.time, video.fps) }}</small
                ><span class="grow" /><span class="status" :class="r.status">{{ statuses[r.status] }}</span>
              </div>
              <button class="note" @click="showIssue(r)">
                <img :src="'./shot?id=' + r.id + '&round=' + r.round + '&kind=annotated'" alt="原始标注" />{{
                  r.prompt
                }}
              </button>
              <small v-if="r.directive" class="directive">统一要求　{{ r.directive }}</small>
              <div class="ref-buttons row">
                <button @click="shot = './shot?id=' + r.id + '&round=' + r.round + '&kind=annotated'">
                  查看截图
                </button>
                <button
                  @click="
                    copyReference(
                      clock(r.anchor.time, video.fps) + ' ' + r.prompt,
                      './shot?id=' + r.id + '&round=' + r.round + '&kind=annotated',
                    )
                  "
                >
                  复制图文
                </button>
              </div>
              <p v-if="r.error" class="warning">{{ r.error }}</p>
              <template v-if="focus === r.id">
                <button v-if="!view && r.status !== 'ready'" class="soft wide" @click="previewAction">
                  <Play />播放本段
                </button>
                <div v-for="round in r.rounds" :key="round.round" class="reply">
                  <small
                    >第 {{ round.round }} 轮 · V{{ round.base }}
                    {{ round.status === 'accepted' ? ' · 已确认至 V' + round.review?.version : '' }}</small
                  >
                  <p v-if="r.round !== round.round">{{ round.prompt }}</p>
                  <div v-if="round.summary"><b>Codex</b>　{{ round.summary }}</div>
                  <button v-if="round.summary" class="inline" @click="showIssue(r, round)">
                    <Eye />查看本轮效果
                  </button>
                </div>
                <template v-if="canPreview">
                  <details
                    class="diff"
                    v-for="path in r.changes"
                    :key="path"
                    :open="r.conflicts?.includes(path)"
                  >
                    <summary :title="path">{{ changeName(path) }}</summary>
                    <div>原版　{{ changeValue(view?.before, path) }}</div>
                    <div v-if="r.conflicts?.includes(path)" class="local">
                      本地　{{ changeValue(editing, path) }}
                    </div>
                    <div>候选　{{ changeValue(view?.after, path) }}</div>
                  </details>
                  <p v-if="r.group?.length" class="warning">
                    下列关联改动将一起处理：{{
                      issues
                        .filter((x) => r.group?.includes(x.id))
                        .map((x) => x.prompt)
                        .join('、')
                    }}
                  </p>
                  <div v-if="r.conflicts?.length">
                    <p class="warning">与本地修改冲突，请核对上方三项内容。</p>
                    <button v-if="!r.group?.length" class="soft wide" @click="review(r, 'accept', 'local')">
                      冲突项保留本地
                    </button>
                    <button class="accent wide" @click="review(r, 'accept', 'candidate')">
                      采用{{ r.group?.length ? '整组' : '' }}候选
                    </button>
                  </div>
                  <button v-else class="accent wide" :disabled="busy" @click="review(r, 'accept')">
                    <Check />接受{{ r.group?.length ? '整组' : '' }}修改
                  </button>
                  <button class="soft wide" :disabled="busy" @click="review(r, 'reject')">
                    退回{{ r.group?.length ? '整组' : '' }}修改
                  </button>
                </template>
                <button
                  v-if="['ready', 'accepted', 'rejected', 'failed'].includes(r.status)"
                  class="inline"
                  @click="followUp(r)"
                >
                  <MessageSquarePlus />追加意见
                </button>
              </template>
              <button
                v-if="['pending', 'processing', 'failed'].includes(r.status)"
                class="inline"
                @click="copyBatch(r.batch, r.status === 'pending' ? undefined : r)"
              >
                <Copy />{{ r.status === 'pending' ? '复制本批指令' : '复制恢复指令' }}
              </button>
            </section>
          </template>
        </div>
        <div v-if="panel === 'notes'" class="send">
          <textarea
            v-if="staged.length"
            v-model="batchDirective"
            :disabled="busy || noteBusy"
            maxlength="4000"
            rows="2"
            placeholder="统一要求（可选），例如保留配音和现有节奏"
            aria-label="本批统一要求"
          />
          <p v-if="staged.length">
            {{ state.draft ? '将先保存人工修改。' : '' }}提交到本地后，复制指令给 Codex。
          </p>
          <button
            v-if="staged.length"
            :disabled="busy || noteBusy || !chosenNotes.length"
            class="accent wide"
            @click="submit"
          >
            <Send />提交 {{ chosenNotes.length }} 条意见
          </button>
          <button v-if="!view" class="soft wide" @click="begin"><Plus />添加标注</button>
        </div>
      </aside>
    </div>
    <div id="playback" />
    <div class="timeline-pane" :class="{ expanded: tracks }">
      <button
        v-if="fullEdit"
        class="track-switch"
        title="展开或收起编辑轨道"
        :class="{ on: tracks }"
        @click="tracks = !tracks"
      >
        <ListVideo />{{ tracks ? '收起' : '轨道' }}
      </button>
      <TimeWindow
        v-model:scale="timelineScale"
        v-slot="{ offset, width }"
        :duration="video.duration"
        :time="position"
        :gutter="fullEdit"
      >
        <Timeline
          :offset="offset"
          :width="width"
          :scale="timelineScale"
          :video="video"
          :images="media"
          :time="position"
          :range="range"
          :marks="markers"
          :studio="studio && fullEdit && !marking"
          :cut="panel === 'transition' ? cutIndex : -1"
          @transition="openCut"
          :marking="marking"
          @seek="seek"
          @span="span"
          @mark="focusMark"
        />
        <Tracks
          v-if="tracks"
          :studio="studio && fullEdit"
          @camera="openCamera"
          :video="video"
          :time="position"
          :selected="target"
          :action="actionId"
          :disabled="!stageEdit"
          @pause="pause"
          @tip="tip"
          @change="change"
          @pick="chooseItem"
          @seek="seek"
        />
      </TimeWindow>
      <div v-if="!tracks" class="foot">
        <span>{{
          marking
            ? '点击选中元素，拖拽画框，或在时间轴划选区间'
            : '空格 播放 / 暂停　　← → 逐帧　　M 标注　　Shift + 拖动 标记区间'
        }}</span><span>{{ video.scenes.length }} 个分镜</span>
      </div>
    </div>
    <div v-if="shot" class="scrim shot-scrim" @click.self="shot = ''">
      <div class="shot" role="dialog" aria-label="标注截图">
        <img :src="shot" alt="标注截图" />
        <a :href="shot" download="标注截图.png"><Download />保存图片</a>
        <button title="关闭截图" @click="shot = ''"><X /></button>
      </div>
    </div>
    <div v-if="dialog" class="scrim" @click.self="dialog = ''">
      <div class="modal" role="dialog">
        <div class="row">
          <h3>
            {{
              dialog === 'export'
                ? '导出视频'
                : dialog === 'restore'
                  ? '恢复历史版本'
                  : dialog === 'compare'
                    ? '选择对比版本'
                    : '复制到剪贴板'
            }}
          </h3>
          <span class="grow" /><button title="关闭" @click="dialog = ''"><X /></button>
        </div>
        <template v-if="dialog === 'compare'">
          <p>把当前画面与候选、历史版本或本机视频放在同一时间观看。</p>
          <button
            v-for="r in ready"
            :key="r.id"
            class="soft wide"
            @click="openVersion('issue:' + r.id, true)"
          >
            候选 · {{ r.prompt.slice(0, 20) }}
          </button>
          <button
            v-for="h in [...state.history].reverse().filter((item) => item.version !== state?.version)"
            :key="h.version"
            class="soft wide"
            @click="openVersion('version:' + h.version, true)"
          >
            V{{ h.version }} · {{ h.label }}
          </button>
          <button class="accent wide" @click="importedFile?.click()"><Plus />导入本机视频</button>
          <p>仅在这次预览使用，关闭或刷新页面即清除。</p>
        </template>
        <template v-if="dialog === 'export'">
          <p v-if="job?.status === 'failed'" class="warning">上次失败 · {{ job.text }}</p>
          <a
            v-if="job?.status === 'done'"
            class="last-job"
            :href="'./job?id=' + job.id + '&download=1'"
            :download="job.name"
            >下载上次输出 · {{ job.name }}</a
          >
          <p>导出来源</p>
          <button class="choice" :class="{ chosen: !asPreview && !saveFirst }" @click="showExport">
            <CheckCircle2 />已确认版 V{{ state.version }}
          </button>
          <button
            v-if="state.draft && !view"
            class="choice"
            :class="{ chosen: saveFirst }"
            @click="saveFirst = true"
          >
            <Pencil />保存手调并导出
          </button>
          <button v-if="canPreview" class="choice" :class="{ chosen: asPreview }" @click="asPreview = true">
            <Eye />当前候选预览稿 · 基于 V{{ view?.n }}
          </button>
          <label
            >格式<select v-model="format">
              <option value="mp4">MP4 视频</option>
              <option value="html">独立 HTML 动画</option>
              <option value="wav">混音 WAV · 旁白、音乐与音效</option>
              <option value="png">当前帧 PNG</option>
              <option value="srt">SRT 字幕</option>
              <option value="json">工程 JSON</option>
            </select></label
          >
          <p v-if="format === 'html'">
            离线文件含可读取的动画脚本、画面像素与所选音轨。{{
              video.assets?.some((a) => a.type === 'video') ? '录屏按帧打包，文件可能较大。' : ''
            }}
          </p>
          <p v-if="state.draft">
            {{ saveFirst ? '会先将当前手调保存为新版本。' : '本次导出不包含未正式保存的草稿。' }}
          </p>
          <button class="wide accent" :disabled="exporting || busy" @click="download">
            <Download />{{
              asPreview ? '导出预览稿' : saveFirst ? '保存手调并导出' : '导出已确认版 V' + state.version
            }}
          </button>
        </template>
        <template v-if="dialog === 'copy'">
          <textarea
            readonly
            :value="command"
            @focus="($event.target as HTMLTextAreaElement).select()"
          /><button class="wide accent" @click="copy">复制</button></template
        >
        <template v-if="dialog === 'restore'"
          ><p>
            {{
              state.draft
                ? '请先回到编辑并保存手调草稿。'
                : '将使用 V' + view?.n + ' 的内容建立一个新版本，已有历史将保留。'
            }}
          </p>
          <button class="wide accent" :disabled="!!state.draft || busy" @click="restore">
            确认恢复
          </button></template
        >
      </div>
    </div>
  </div>
  <div v-else class="loading">{{ error || '正在打开工程…' }}</div>
  <div v-if="pendingEdit" class="scrim">
    <div class="modal" role="alertdialog" aria-modal="true" aria-label="手调尚未保存">
      <strong>手调尚未保存</strong>
      <p>{{ sameBase ? pendingEdit.message : '工程已有新改动。请下载本次手调，核对后再合并。' }}</p>
      <p>本次修改暂存在当前页面，下载的 JSON 仅包含画面和素材引用。</p>
      <button v-if="sameBase" class="wide accent" :disabled="busy" @click="retryEdit">重试保存草稿</button>
      <div class="row">
        <button @click="downloadEdit">下载手调 JSON</button><span class="grow" /><button
          :disabled="busy"
          @click="pendingEdit = undefined"
        >
          放弃本次手调
        </button>
      </div>
    </div>
  </div>
  <div v-if="notice" class="toast" role="status">{{ notice }}</div>
</template>
