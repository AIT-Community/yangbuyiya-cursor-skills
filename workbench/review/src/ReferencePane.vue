<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { clock } from './model'
const p = defineProps<{
  clip: { name: string; url: string; duration: number }
  time: number
  fps: number
  playing: boolean
  speed: number
}>()
const emit = defineEmits<{ error: [] }>()
const film = ref<HTMLVideoElement>()
let blocked = false
function sync() {
  const stream = film.value
  if (!stream || !stream.readyState) return
  const last = Math.max(0, p.clip.duration - 0.001)
  const desired = Math.min(p.time, last)
  const active = p.playing && p.time < last && !blocked
  stream.playbackRate = p.speed
  const delta = Math.abs(stream.currentTime - desired)
  if (delta > (active ? 0.1 : 0.0005)) stream.currentTime = desired
  if (active && stream.paused)
    void stream.play().catch((e) => {
      if (e.name !== 'AbortError') blocked = true
    })
  if (!active && !stream.paused) stream.pause()
}
watch(
  () => [p.time, p.playing, p.speed, p.fps, p.clip],
  () => {
    void nextTick(sync)
  },
)
onBeforeUnmount(() => {
  film.value?.pause()
})
</script>
<template>
  <div class="board imported">
    <video
      ref="film"
      :src="clip.url"
      muted
      playsinline
      preload="auto"
      disablepictureinpicture
      @loadeddata="sync"
      @error="emit('error')"
    />
    <span class="frame-label">{{ clip.name }} · 本机参考</span>
    <small v-if="time >= clip.duration">已停在末帧　{{ clock(clip.duration, fps) }}</small>
  </div>
</template>
<style scoped>
.imported {
  position: relative;
  overflow: hidden;
}
.imported video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  position: absolute;
  inset: 0;
}
.imported .frame-label {
  max-width: 90%;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}
.imported small {
  position: absolute;
  bottom: 10px;
  background: #000a;
  padding: 4px 7px;
  border-radius: 5px;
  color: white;
}
</style>
