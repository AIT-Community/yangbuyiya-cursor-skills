<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ArrowLeft,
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
import CanvasView from './CanvasView.vue'
import Timeline from './Timeline.vue'
import Repair from './Repair.vue'
import Inspector from './Inspector.vue'
import Tracks from './Tracks.vue'
import { frameCapture } from './videoFrames'
import Speech from './Speech.vue'
import { Soundtrack } from './sound'
import { adjust, type Item } from './timing'
import { AudioLines, ListVideo } from 'lucide-vue-next'

const state = shallowRef<State>()
const media = shallowRef<Images>({})
const stills = shallowRef<Images>({})
const error = ref(''),
  notice = ref(''),
  busy = ref(false),
  exporting = ref(false)
const left = ref(innerWidth > 820),
  layers = ref(false),
  panel = ref<'notes' | 'history' | 'edit' | 'speech' | 'click' | 'inspect' | ''>('')
function hideSmallSidebar() {
  if (innerWidth <= 820) left.value = false
}
const dialog = ref<'export' | 'copy' | 'restore' | ''>('')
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
const staged = shallowRef<RequestNote[]>([]),
  editIndex = ref(-1),
  command = ref('')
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
const canvas = ref<InstanceType<typeof CanvasView>>()
const drawPath = ref(false),
  fullPath = ref(false),
  autoKey = ref(false),
  comparePath = ref(false)
const tracks = ref(false),
  cueIndex = ref(0),
  clickId = ref('')
const clicked = computed(() => video.value?.cursor?.clicks?.find((c) => c.id === clickId.value))
const soundtrack = new Soundtrack(tip)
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
}
const view = shallowRef<View>()
const compare = ref<'old' | 'new' | 'split'>('new')
const editing = computed(() => state.value?.draft || state.value?.video)
const video = computed(() => view.value?.after || editing.value)
const scene = computed(() => video.value && sceneAt(video.value, position.value))
const objects = computed(() => (video.value ? window.ReviewPlayer.objects(video.value, position.value) : []))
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
const thumbnails = computed(() => {
  if (!video.value) return []
  const v = video.value
  const c = document.createElement('canvas')
  c.width = 260
  c.height = Math.round((260 * v.height) / v.width)
  const ctx = c.getContext('2d')!
  ctx.scale(c.width / v.width, c.height / v.height)
  return v.scenes.map((s) => {
    window.ReviewPlayer.draw(ctx, v, s.start + Math.min(0.65, (s.end - s.start) * 0.3), stills.value)
    return c.toDataURL('image/jpeg', 0.9)
  })
})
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
      if (
        state.value &&
        s.revision > state.value.revision &&
        s.items.some(
          (i) => i.status === 'ready' && state.value?.items.find((j) => j.id === i.id)?.status !== 'ready',
        )
      )
        tip('Codex 有新结果，请在修改意见中查看')
      applyState(s)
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
  cancelAnimationFrame(raf)
  soundtrack.stop()
}
function jump(t: number) {
  if (!video.value) return
  position.value = moment(video.value, t)
}
function seek(t: number) {
  hideSmallSidebar()
  pause()
  jump(t)
  segment.value = undefined
  if (!marking.value && !view.value) {
    if (panel.value === 'edit' && target.value && objects.value.some((o) => o.id === target.value)) {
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
  soundtrack.sync(
    t + (view.value && compare.value === 'old' ? view.value.offset : 0),
    speed.value,
    muted.value,
  )
}
function localPlay(a: number, b: number) {
  if (!video.value) return
  beforeTime.value = position.value
  segment.value = [Math.max(0, a - 1), Math.min(video.value.duration, b + 1)]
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
    cues: '字幕',
    motions: '运动轨迹',
    clicks: '点击',
  }
  const [root, part, items, id] = keys
  const scene =
    view.value?.after.scenes.find((s) => s.id === part) ??
    view.value?.before.scenes.find((s) => s.id === part)
  const el = scene?.elements.find((e) => e.id === id)
  let name = ''
  if (root === 'scenes' && scene) name = items === 'elements' && id ? el?.name || id : scene.name || scene.id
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
  if (marking.value) return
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
    if (panel.value === 'edit' && target.value && !objects.value.some((o) => o.id === target.value))
      panel.value = ''
    if (!state.value?.draft) tip('已回到正式版')
  }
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
  else if (item.kind === '字幕' || item.kind === '音频') openSpeech(item.index)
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
    if (panel.value === 'edit' && !objects.value.some((o) => o.id === target.value)) pick()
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
  const origin = view.value?.origin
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
  if (!video.value || !prompt.value.trim()) return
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
  if (originalVideo !== video.value) return tip('画面已变更，请核对后重新标注')
  const item = issues.value.find((i) => i.id === follow.value)
  const note: RequestNote = {
    prompt: prompt.value.trim(),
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
  else after.runtime = 2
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
    '请使用 yangbuyiya-cursor 处理工作台修改意见。工程路径 ' +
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
  if (!staged.value.length || !state.value || busy.value) return
  try {
    const requests = []
    for (const [i, r] of staged.value.entries()) {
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
    if (await mutate('submit', { requests })) {
      staged.value = []
      back.value = []
      forward.value = []
      await notes(listKey.value, [])
      exitView()
      panel.value = 'notes'
      tip('已提交 ' + requests.length + ' 条意见，回到 Codex 发起处理')
    }
  } catch (e) {
    fail(e)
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
  if (e.key === 'Escape') {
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
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLTextAreaElement ||
    e.target instanceof HTMLSelectElement
  )
    return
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
  exitView()
  panel.value = ''
}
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
  const images: Images = {},
    posters: Images = {}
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
        posters[a.id] = img
      } catch {
        tip('素材 ' + a.path + ' 无法加载，请检查对应版本的原件')
      }
    }
  }
  if (Object.keys(images).length) media.value = { ...media.value, ...images }
  if (Object.keys(posters).length) stills.value = { ...stills.value, ...posters }
}
onMounted(async () => {
  try {
    const s = await api<State>('state')
    if (s.job?.status === 'running') void watchExport(s.job)
    else job.value = s.job
    document.title = s.name + ' · 动效工作台'
    await loadMedia(s.video, s.draft)
    applyState(s)
    try {
      staged.value = await notes(listKey.value)
    } catch (e) {
      fail(e)
    }
    events = new EventSource('./events')
    events.onmessage = refresh
    window.addEventListener('keydown', keys)
    window.addEventListener('beforeunload', protectEdit)
    const params = new URLSearchParams(location.search)
    const id = params.get('compare')
    const chosen = motions.value.find((m) => m.id === params.get('motion'))
    if (fullEdit.value && chosen && !id) {
      tracks.value = params.has('tracks')
      selectMotion(chosen)
      const r = window.ReviewPlayer.motionRange(chosen)
      jump((r.start + r.end) / 2)
    }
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
        <svg viewBox="0 0 32 32" width="30" height="30" fill="none">
          <rect width="32" height="32" rx="9" fill="currentColor" />
          <path d="M7 6.5 26 16 7 25.5l4.7-9.5L7 6.5Z" fill="#141416" />
          <path d="M7 16h10" stroke="#ff713c" stroke-width="2" /></svg
        ><strong>动效工作台</strong>
      </div>
      <i class="rule" /><b class="project" :title="state.root">{{ state.name }}</b>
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
      <button class="soft notes-btn" :class="{ on: panel === 'notes' }" @click="openPanel('notes')">
        <MessageSquare />修改意见<span class="count">{{ count }}</span>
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
        <div v-if="!layers" class="scroll scenes">
          <button
            v-for="(s, i) in video.scenes"
            :key="s.id"
            class="scene"
            :class="{ chosen: scene?.id === s.id }"
            @click="seek(s.start)"
          >
            <div class="still">
              <img :src="thumbnails[i]" alt="" /><small>{{ (s.end - s.start).toFixed(1) }}s</small>
            </div>
            <span
              ><em>{{ String(i + 1).padStart(2, '0') }}</em
              >{{ s.name }}</span
            >
          </button>
        </div>
        <div v-else class="scroll layer-list">
          <small>{{ scene?.name }} · {{ objects.length }} 层</small>
          <button
            v-for="o in [...objects].reverse()"
            :key="o.id"
            :class="{ on: o.id === target }"
            @click="pick(o.id)"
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
            <MousePointerClick />{{ a.id }} <em>{{ clock(a.at ?? a.start) }}</em>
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
              {{ view.id ? '原版' : '当前版' }}
            </button>
            <button :class="{ on: compare === 'new' }" @click="compare = 'new'">
              {{ view.upgrade ? '升级预览' : view.id ? '修改后' : '历史版' }}
            </button>
            <button title="左右对比" :class="{ on: compare === 'split' }" @click="compare = 'split'">
              <SplitSquareHorizontal />
            </button>
          </div>
          <span class="grow" />
          <button v-if="view" @click="exitView"><ArrowLeft />返回编辑</button>
          <button v-else-if="!marking && fullEdit" class="soft speak-btn" @click="openSpeech()">
            <AudioLines />字幕与配音
          </button>
        </nav>
        <div ref="desk" class="desk">
          <div class="screens">
            <CanvasView
              v-if="view && compare !== 'new'"
              :video="view.before"
              :time="moment(view.before, position + view.offset)"
              :images="media"
              :playing="playing"
              mode="readonly"
              :label="view.id ? '修改前' : '当前版'"
              @readonly="readonlyHint"
            />
            <CanvasView
              v-if="!view || compare !== 'old'"
              :video="video"
              :time="position"
              :images="media"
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
              :label="
                view
                  ? view.upgrade
                    ? '升级预览 · 只读'
                    : view.id
                      ? '修改后 · 只读'
                      : '历史 V' + view.n + ' · 只读'
                  : undefined
              "
              @pause="pause"
              @select="pick"
              @area="markArea"
              @edit="pick"
              @readonly="readonlyHint"
            />
          </div>
          <div class="controls">
            <span class="time"
              >{{ clock(position, video.fps) }} <em>/ {{ clock(video.duration) }}</em></span
            >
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
              v-if="video.audio || video.cursor?.clicks?.some((c) => c.sound)"
              title="静音"
              @click="muted = !muted"
            >
              <VolumeX v-if="muted" /><Volume2 v-else />
            </button>
            <button title="全屏" @click="fullscreen"><Maximize /></button>
          </div>
        </div>
        <div class="timeline-pane" :class="{ expanded: tracks }">
          <button
            v-if="fullEdit"
            class="track-switch"
            title="显示或收起四条轨道"
            :class="{ on: tracks }"
            @click="tracks = !tracks"
          >
            <ListVideo />{{ tracks ? '收起' : '轨道' }}
          </button>
          <Timeline
            :video="video"
            :images="stills"
            :time="position"
            :range="range"
            :marks="markers"
            :marking="marking"
            @seek="seek"
            @span="span"
            @mark="focusMark"
          />
          <Tracks
            v-if="tracks"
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
          <div class="foot">
            <span>{{
              marking
                ? '点击选中元素，拖拽画框，或在时间轴划选区间'
                : '空格 播放 / 暂停　　← → 逐帧　　Shift + 拖动 标记区间'
            }}</span><span>{{ video.scenes.length }} 个分镜</span>
          </div>
        </div>
      </main>
      <aside v-if="marking" class="right composer-pane">
        <form class="composer" @submit.prevent="saveNote().catch(fail)">
          <div class="row">
            <b>{{ follow ? '追加意见' : '添加标注' }}</b><small>{{ clock(position, video.fps) }}</small
            ><span class="grow" /><button type="button" title="取消" @click="clearMark"><X /></button>
          </div>
          <div class="tags">
            <button type="button" v-if="target" @click="target = ''">{{ objectName(target) }} <X /></button>
            <button type="button" v-if="actionId" @click="actionId = ''">{{ actionId }} <X /></button>
            <button type="button" v-if="box" @click="box = undefined">
              区域 {{ Math.round(box.w) }} × {{ Math.round(box.h) }} <X />
            </button>
            <button type="button" v-if="range" @click="range = undefined">
              {{ range[0].toFixed(2) }} – {{ range[1].toFixed(2) }}s <X />
            </button>
            <small v-if="!target && !box && !range">点选元素、框选画面或拖选时间区间</small>
          </div>
          <div v-if="editIndex >= 0 && staged[editIndex]" class="previous">
            <small>原参考画面</small><img :src="staged[editIndex].shots.annotated" alt="原始标注" />
          </div>
          <textarea
            v-model="prompt"
            placeholder="希望 Codex 怎么改？"
            @keydown.ctrl.enter.prevent="saveNote().catch(fail)"
          ></textarea>
          <div class="row">
            <small>Ctrl + Enter 保存</small><span class="grow" /><button
              class="accent"
              :disabled="!prompt.trim()"
            >
              保存标注
            </button>
          </div>
        </form>
      </aside>
      <aside v-if="panel && !marking" class="right">
        <div class="panel-head">
          <strong>{{
            {
              notes: '修改意见',
              history: '版本历史',
              inspect: '工程检查',
              edit: '当前对象',
              speech: '字幕与配音',
              click: '点击事件',
            }[panel]
          }}</strong><span class="grow" /><button class="icon" title="关闭面板" @click="closePanel">
            <X />
          </button>
        </div>
        <div class="scroll content">
          <template v-if="panel === 'edit'">
            <Inspector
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
            <button class="wide accent" @click="begin"><MessageSquarePlus />标注此对象</button>
          </template>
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
            <h3>{{ clicked.target || clicked.id }}</h3>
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
                  '请用 yangbuyiya-cursor 检查安装版本、依赖和升级兼容性，保留已有工程和自定义文件。工程路径 ' +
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
            <small v-if="staged.length">待提交 · {{ staged.length }}</small>
            <section v-for="(r, i) in staged" :key="i">
              <div class="row">
                <small>{{ clock(r.anchor.time, video.fps) }} · {{ r.label }}</small
                ><span class="grow" /> <button title="编辑标注" @click="changeNote(i)"><Pencil /></button
                ><button title="移除标注" @click="changeNote(i, true)"><Trash2 /></button>
              </div>
              <button class="note" @click="changeNote(i)">
                <img :src="r.shots.annotated" alt="原始标注" />{{ r.prompt }}
              </button>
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
          <p v-if="staged.length">
            {{ state.draft ? '将先保存人工修改。' : '' }}提交到本地后，请在 Codex 对话发起处理。
          </p>
          <button v-if="staged.length" :disabled="busy" class="accent wide" @click="submit">
            <Send />提交 {{ staged.length }} 条意见
          </button>
          <button v-if="!view" class="soft wide" @click="begin"><Plus />添加标注</button>
        </div>
      </aside>
    </div>
    <div v-if="dialog" class="scrim" @click.self="dialog = ''">
      <div class="modal" role="dialog">
        <div class="row">
          <h3>
            {{ dialog === 'export' ? '导出视频' : dialog === 'restore' ? '恢复历史版本' : '复制到剪贴板' }}
          </h3>
          <span class="grow" /><button title="关闭" @click="dialog = ''"><X /></button>
        </div>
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
