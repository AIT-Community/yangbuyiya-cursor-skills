<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { clock, clamp, type Video, type Images, type Span } from './model'
const p = defineProps<{
  video: Video
  time: number
  images: Images
  range?: Span
  marks: number[]
  marking: boolean
}>()
const emit = defineEmits<{ seek: [t: number]; span: [s: Span]; mark: [index: number] }>()
const strip = ref<HTMLDivElement>()
const live = ref<Span>()
const selection = computed(() => live.value || p.range)
const pct = (n: number) => clamp(n / p.video.duration, 0, 1) * 100 + '%'
const tick = computed(
  () =>
    [1, 2, 3, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 2400, 4800].find((t) => t >= p.video.duration / 10) ||
    p.video.duration / 10,
)
const stamps = computed(() =>
  Array.from({ length: Math.ceil(p.video.duration / tick.value) }, (_, j) => tick.value * j),
)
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
const thumbs = computed(() => {
  const v = p.video
  const c = document.createElement('canvas')
  c.width = 148
  c.height = Math.round((148 * v.height) / v.width)
  const ctx = c.getContext('2d')!
  ctx.scale(c.width / v.width, c.height / v.height)
  return Array.from({ length: 22 }, (_, i) => {
    window.ReviewPlayer.draw(ctx, v, ((i + 0.35) * v.duration) / 22, p.images)
    return c.toDataURL('image/jpeg', 0.78)
  })
})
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
    <div class="ruler">
      <span v-for="sec in stamps" :key="sec" :style="{ left: pct(sec) }">{{ clock(sec) }}</span>
    </div>
    <div class="film">
      <img v-for="(src, i) in thumbs" :key="i" :src="src" alt="" draggable="false" />
      <i v-for="s in video.scenes.slice(1)" :key="s.id" :style="{ left: pct(s.start) }" />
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
