<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { clamp } from './model'
const p = defineProps<{ time: number; duration: number; gutter: boolean }>()
const scale = defineModel<number>('scale', { required: true })
const dock = ref<HTMLDivElement>()
const whole = ref<HTMLDivElement>()
const width = ref(0)
const offset = ref(0)
let pivot: number | undefined,
  recent = 0
function moved() {
  const el = dock.value
  if (!el) return
  offset.value = el.scrollLeft
  el.style.setProperty('--time-offset', el.scrollLeft + 'px')
}
function measure() {
  if (!whole.value) return
  width.value = whole.value.getBoundingClientRect().width / scale.value
  place()
  moved()
}
function place(center = false) {
  const el = dock.value,
    line = whole.value
  if (!el || !line || scale.value === 1) return
  const full = line.getBoundingClientRect().width
  const width = full / scale.value
  const timeX = (full * p.time) / p.duration
  if (center) el.scrollLeft = timeX - width * 0.5
  else if (timeX < el.scrollLeft - 1 || timeX > el.scrollLeft + width + 1) el.scrollLeft = timeX - width * 0.2
  moved()
}
function wheel(e: WheelEvent) {
  const dockEl = dock.value,
    line = whole.value
  if (!line || !dockEl) return
  if ((e.ctrlKey || e.metaKey) && e.deltaY) {
    e.preventDefault()
    const next = clamp(scale.value * (e.deltaY < 0 ? 2 : 0.5), 1, 8)
    if (next === scale.value) return
    const bounds = line.getBoundingClientRect()
    const anchor = clamp(e.clientX - bounds.left, 0, bounds.width)
    pivot = dockEl.scrollLeft + (next / scale.value - 1) * anchor
    scale.value = next
  } else if (scale.value > 1) {
    recent = performance.now()
    if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault()
      dockEl.scrollLeft += e.deltaY
    }
  }
}
watch(scale, async (n) => {
  await nextTick()
  const el = dock.value
  if (!el) return
  if (n === 1) el.scrollLeft = 0
  else if (pivot !== undefined) el.scrollLeft = pivot
  else place(true)
  pivot = undefined
  moved()
})
watch(
  () => p.time,
  (t, before) => {
    if (performance.now() - recent < 1000 && Math.abs(t - before) < 0.2) return
    place()
  },
)
const observer = new ResizeObserver(measure)
onMounted(() => {
  if (whole.value) observer.observe(whole.value)
  measure()
})
onBeforeUnmount(() => observer.disconnect())
</script>
<template>
  <div
    ref="dock"
    class="time-window"
    :class="{ zoomed: scale > 1, gutter }"
    :style="{ '--time-scale': scale }"
    @scroll.passive="moved"
    @wheel="wheel"
  >
    <div class="time-surface" ref="whole"><slot :offset="offset" :width="width" /></div>
  </div>
</template>
<style scoped>
.time-window {
  --inset: 0px;
}
.gutter {
  --inset: var(--track-gutter, 82px);
}
.zoomed {
  margin-left: calc(-1 * var(--inset));
  overflow: auto hidden;
  scrollbar-width: thin;
  scrollbar-color: #565c69 transparent;
  overscroll-behavior-x: contain;
  padding: 0 0 5px;
}
.zoomed .time-surface {
  margin-left: var(--inset);
  width: calc((100% - var(--inset)) * var(--time-scale));
}
.zoomed :deep(.name) {
  z-index: 6;
  background: #191a20;
  transform: translateX(var(--time-offset, 0px));
}
.gutter.zoomed :deep(.timeline):before {
  content: '';
  position: absolute;
  right: 100%;
  width: var(--inset);
  top: 0;
  bottom: -6px;
  background: #191a20;
  transform: translateX(var(--time-offset, 0px));
  z-index: 5;
  pointer-events: none;
}
.zoomed :deep(.playhead) {
  z-index: 4;
}
.zoomed :deep(.film img) {
  display: block;
}
</style>
