<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { audioPeaks, clipPeaks, type Peaks } from './waveform'

const p = defineProps<{
  asset: string
  hash?: string
  offset: number
  seconds: number
  start: number
  envelope?: (time: number) => number
  volume: number
}>()
const el = ref<HTMLCanvasElement>()
const source = shallowRef<Peaks>()
const failed = ref(false)
watch(
  [() => p.asset, () => p.hash],
  async ([id], _, cleanup) => {
    source.value = undefined
    failed.value = false
    const controller = new AbortController()
    const { signal } = controller
    cleanup(() => controller.abort())
    try {
      const response = await fetch('./media?id=' + encodeURIComponent(id!), { signal })
      if (!response.ok) throw Error('音频不可用')
      const data = await response.arrayBuffer()
      if (signal.aborted) return
      const offline = new OfflineAudioContext(1, 1, 16000)
      const decoded = await offline.decodeAudioData(data)
      if (!signal.aborted) source.value = audioPeaks(decoded)
    } catch {
      if (!signal.aborted) failed.value = true
    }
  },
  { immediate: true },
)

function paint() {
  const canvas = el.value
  if (!canvas) return
  const ratio = window.devicePixelRatio || 1
  const w = (canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio)))
  const h = (canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio)))
  const ctx = canvas.getContext('2d')
  if (!ctx || !source.value) return
  const samples = clipPeaks(source.value, p.offset, p.seconds, w)
  ctx.fillStyle = p.envelope ? '#8aceff' : '#7de7ca'
  if (!p.volume) ctx.globalAlpha = 0.24
  for (let i = 0; i < w; i++) {
    const gain = !p.volume ? 1 : (p.envelope?.(p.start + ((i + 0.5) * p.seconds) / w) ?? p.volume)
    const amplitude = Math.sqrt(samples[i] * gain) * (h / 2)
    if (amplitude > 0) ctx.fillRect(i, h / 2 - amplitude, 1, 2 * amplitude)
  }
}
watch([source, () => p.offset, () => p.seconds, () => p.volume, () => p.envelope, () => p.start], paint, {
  flush: 'post',
})
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(paint)
  observer.observe(el.value!)
})
onBeforeUnmount(() => observer?.disconnect())
</script>
<template>
  <canvas class="waveform" ref="el" aria-hidden="true" />
  <span v-if="!source" class="wave-status">{{ failed ? '无法显示波形' : '读取波形中' }}</span>
  <span v-else-if="!volume" class="wave-status muted">静音</span>
</template>
<style scoped>
.waveform {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.wave-status {
  font-size: 11px;
  color: #9de2c2;
  pointer-events: none;
}
.wave-status.muted {
  position: relative;
  color: white;
  background: #161822b0;
  border-radius: 4px;
}
</style>
