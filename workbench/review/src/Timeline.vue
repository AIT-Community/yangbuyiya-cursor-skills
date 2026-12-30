<script setup lang="ts">
import { useFilm } from './film'
import { ChevronsRight, Plus } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { clock, clamp, type Video, type Images, type Span } from './model'
const p = defineProps<{
  video: Video
  time: number
  images: Images
  range?: Span
  marks: number[]
  marking: boolean
  scale: number
  width: number
  offset: number
  studio?: boolean
  cut?: number
}>()
const emit = defineEmits<{
  seek: [t: number]
  span: [s: Span]
  mark: [index: number]
  transition: [index: number]
}>()
const strip = ref<HTMLDivElement>()
const live = ref<Span>()
const selection = computed(() => live.value || p.range)
const pct = (n: number) => clamp(n / p.video.duration, 0, 1) * 100 + '%'
// Use whole frames below a second. Only draw complete labels inside the visible window.
const stamps = computed(() => {
  if (!p.width) return []
  const { fps, duration } = p.video
  const pixelsPerSec = (p.width * p.scale) / duration
  const minStep = duration / (clamp(Math.floor(p.width / 96), 2, 12) * p.scale)
  const step =
    [1, 2, 3, 5, 6, 10, 12, 15, 20, 24, 25, 30]
      .filter((n) => n < fps && fps % n === 0)
      .map((n) => n / fps)
      .concat([1, 2, 3, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 2400, 4800])
      .find((s) => s >= minStep) ?? Math.ceil(minStep)
  const first = Math.max(0, Math.floor(p.offset / pixelsPerSec / step))
  const limit = Math.min(duration, (p.offset + p.width) / pixelsPerSec)
  const labels = []
  for (let i = first; i * step < limit; i++) {
    const sec = Math.round(i * step * fps) / fps
    const x = sec * pixelsPerSec - p.offset
    const label = clock(sec, step < 1 ? fps : undefined)
    const pad = label.length * 3.6
    if (x >= (i ? pad : 0) && x + pad <= p.width) labels.push({ sec, label })
  }
  return labels
})
const grouped = computed(() => {
  const times = new Map<number, number[]>()
  p.marks.forEach((t, i) => {
    const frame = Math.round(t * p.video.fps)
    if (!times.has(frame)) times.set(frame, [])
    times.get(frame)!.push(i)
  })
  return [...times].map(([frame, indices]) => ({ frame, indices }))
})
let lastMark = -1
function cycle(indices: number[]) {
  lastMark = indices[(indices.indexOf(lastMark) + 1) % indices.length]
  emit('mark', lastMark)
}
const sections = computed(() => {
  let offset = 0
  return p.video.scenes.map((s) => {
    const count = Math.max(1, Math.ceil((17 * Math.min(p.scale, 4) * (s.end - s.start)) / p.video.duration))
    const first = offset
    offset += count
    return { scene: s, first, count }
  })
})
const thumbs = useFilm(
  () => p.video,
  () => p.images,
  () =>
    sections.value.flatMap(({ scene: s, count }) =>
      Array.from({ length: count }, (_, i) => s.start + ((s.end - s.start) * (i + 0.45)) / count),
    ),
  156,
  () => Math.min(p.scale, 4),
)
const cutNames = {
  slide: '平移',
  reveal: '揭幕',
  card: '卡片移开',
  throw: '甩出',
  cover: '覆盖',
  shared: '共享元素',
}
function movePlayhead(e: KeyboardEvent) {
  const step = e.shiftKey ? 1 : 1 / p.video.fps
  const keys: Record<string, number> = {
    ArrowRight: p.time + step,
    ArrowLeft: p.time - step,
    Home: 0,
    End: p.video.duration,
  }
  if (!Object.hasOwn(keys, e.key)) return
  e.stopPropagation()
  e.preventDefault()
  emit('seek', clamp(keys[e.key], 0, p.video.duration))
}
let start = 0,
  ptr: number | undefined,
  isRange = false
function cursor(e: PointerEvent) {
  const r = strip.value!.getBoundingClientRect()
  return clamp((e.clientX - r.left) / r.width, 0, 1) * p.video.duration
}
function down(e: PointerEvent) {
  if (e.button !== 0) return
  strip.value!.setPointerCapture(e.pointerId)
  ptr = e.pointerId
  start = cursor(e)
  isRange = p.marking || e.shiftKey
  emit('seek', start)
}
function move(e: PointerEvent) {
  if (ptr !== e.pointerId) return
  const to = cursor(e)
  if (!isRange) emit('seek', to)
  else live.value = [Math.min(start, to), Math.max(start, to)]
}
function up(e: PointerEvent) {
  if (ptr !== e.pointerId) return
  const b = live.value
  cancel()
  if (b && b[1] - b[0] >= 1 / p.video.fps) emit('span', b)
}
function cancel() {
  ptr = undefined
  live.value = undefined
}
watch(() => p.video, cancel)
</script>
<template>
  <div
    ref="strip"
    class="timeline"
    title="拖动定位，按住 Shift 拖动选择标注区间"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @lostpointercapture="cancel"
    @pointercancel="cancel"
  >
    <div
      class="ruler"
      role="slider"
      tabindex="0"
      aria-label="播放位置"
      aria-valuemin="0"
      :aria-valuemax="video.duration"
      :aria-valuenow="time"
      :aria-valuetext="clock(time, video.fps)"
      @keydown="movePlayhead"
    >
      <span
        v-for="{ sec, label } in stamps"
        :key="sec"
        :style="{ left: pct(sec) }"
        :class="{ origin: !sec }"
        >{{ label }}</span
      >
    </div>
    <div class="film">
      <div
        class="sequence"
        v-for="{ scene: s, count, first } in sections"
        :key="s.id"
        :style="{ left: pct(s.start), width: pct(s.end - s.start) }"
        :title="s.name + ' · ' + clock(s.start, video.fps)"
      >
        <img v-for="i in count" :key="i" :src="thumbs[first + i - 1]" alt="" draggable="false" />
        <span>{{ s.name }}</span>
      </div>
      <template v-if="studio">
        <button
          v-for="(s, i) in video.scenes.slice(0, -1)"
          :key="s.id"
          type="button"
          class="seam"
          :class="{ active: s.transition, chosen: i === cut }"
          :title="
            (s.transition
              ? cutNames[s.transition.type] + ' · ' + s.transition.duration.toFixed(2) + ' 秒'
              : '添加转场') +
            '  ' +
            s.name +
            ' → ' +
            video.scenes[i + 1].name
          "
          :style="{ left: pct(s.end) }"
          @pointerdown.stop
          @click.stop="emit('transition', i)"
        >
          <ChevronsRight v-if="s.transition" /><Plus v-else />
        </button>
      </template>
    </div>
    <div
      v-if="selection"
      class="range"
      :style="{ left: pct(selection[0]), width: pct(selection[1] - selection[0]) }"
    />
    <button
      v-for="{ frame, indices } in grouped"
      :key="frame"
      class="marker"
      :aria-label="'意见 ' + (indices[0] + 1)"
      :style="{ left: pct(frame / video.fps) }"
      :title="
        indices.length > 1
          ? '重复点击依次查看这 ' + indices.length + ' 条意见'
          : '查看意见 ' + (indices[0] + 1)
      "
      @pointerdown.stop
      @click.stop="cycle(indices)"
    >
      {{ indices.length > 1 ? indices.length + ' 条' : indices[0] + 1 }}
    </button>
    <div class="needle" :style="{ left: pct(time) }" />
  </div>
</template>
