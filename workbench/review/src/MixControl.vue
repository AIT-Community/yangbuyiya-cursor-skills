<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Volume2, VolumeX } from 'lucide-vue-next'
import { clamp, clone, type Video } from './model'

const p = defineProps<{ video: Video; busy: boolean }>()
const emit = defineEmits<{ change: [v: Video] }>()
type Level = 'audioVolume' | 'volume' | 'effectsVolume'
type Channel = { key: Level; name: string; gain: number }
const channels = computed(() => {
  const v = p.video
  const rows: Channel[] = []
  if (v.audio) rows.push({ key: 'audioVolume', name: '旁白', gain: v.audioVolume ?? 1 })
  if (v.music) rows.push({ key: 'volume', name: '音乐', gain: v.music.volume ?? 0.6 })
  if (v.cursor?.clicks?.some((c) => c.sound))
    rows.push({ key: 'effectsVolume', name: '点击', gain: v.effectsVolume ?? 1 })
  return rows
})
const unmuted: Record<Level, number> = { audioVolume: 1, volume: 0.6, effectsVolume: 1 }
const live = ref<{ key: Level; percent: number }>()
function value(row: Channel) {
  return live.value?.key === row.key ? live.value.percent : Math.round(row.gain * 100)
}
function level(row: Channel, next: number) {
  live.value = undefined
  if (p.busy || row.gain === next || !Number.isFinite(next)) return
  if (!next) unmuted[row.key] = row.gain
  const copy = clone(p.video)
  if (row.key === 'volume') copy.music!.volume = next
  else copy[row.key] = next
  emit('change', copy)
}
// Native range input emits many input events per drag. Commit only the final change.
const sliderKey = ref(0)
function cancel() {
  if (!live.value) return
  live.value = undefined
  sliderKey.value++
}
watch(() => p.video, cancel)
function toggleDuck() {
  if (p.busy || !p.video.music) return
  const copy = clone(p.video)
  copy.music!.duck = !p.video.music.duck
  emit('change', copy)
}
const fades = { fadeIn: '淡入', fadeOut: '淡出' }
type Fade = keyof typeof fades
function maximum(key: Fade) {
  const m = p.video.music!
  const other = key === 'fadeIn' ? m.fadeOut : m.fadeIn
  return Math.max(0, Math.floor((m.end - m.start - (other ?? 0)) * 1000 + 1e-7) / 1000)
}
function fade(key: Fade, input: HTMLInputElement) {
  const before = p.video.music![key] ?? 0
  const n = input.valueAsNumber
  const next = Number.isFinite(n) ? clamp(Math.round(n * 1000) / 1000, 0, maximum(key)) : before
  input.value = String(next)
  if (p.busy || next === before) return
  const copy = clone(p.video)
  copy.music![key] = next
  emit('change', copy)
}
</script>
<template>
  <fieldset v-if="channels.length" class="mix" :disabled="busy" aria-label="混音">
    <div v-for="row in channels" :key="row.key" class="level" :class="{ quiet: value(row) === 0 }">
      <button
        :title="(row.gain ? '静音' : '恢复') + row.name"
        :aria-label="(row.gain ? '静音' : '恢复') + row.name"
        @click="level(row, row.gain ? 0 : unmuted[row.key])"
      >
        <Volume2 v-if="value(row)" /><VolumeX v-else />{{ row.name }}
      </button>
      <input
        :key="sliderKey"
        type="range"
        min="0"
        max="100"
        step="1"
        :aria-label="row.name + '音量'"
        :aria-valuetext="value(row) + '%'"
        :value="value(row)"
        @input="live = { key: row.key, percent: ($event.target as HTMLInputElement).valueAsNumber }"
        @change="live?.key === row.key && level(row, live.percent / 100)"
        @pointercancel="cancel"
        @keydown.esc.stop.prevent="cancel"
      />
      <span>{{ value(row) }}%</span>
    </div>
    <template v-if="video.music">
      <label v-if="video.audio" class="duck" title="播放旁白时自动降低音乐音量">
        <input type="checkbox" :checked="video.music.duck" @change="toggleDuck" />
        自动避让旁白
      </label>
      <div class="fades">
        <label v-for="(name, key) in fades" :key="key">
          {{ name }}
          <input
            type="number"
            min="0"
            :max="maximum(key)"
            step="0.1"
            :aria-label="'音乐' + name + '秒数'"
            :value="video.music[key] ?? 0"
            @change="fade(key, $event.target as HTMLInputElement)"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            @keydown.esc.stop.prevent="
              ($event.target as HTMLInputElement).value = String(video.music[key] ?? 0)
            "
          />
          秒
        </label>
      </div>
    </template>
  </fieldset>
</template>
<style scoped>
.mix {
  font-size: 12px;
  margin: 0;
  min-width: 0;
  padding: 0 0 13px;
  border: 0;
  border-bottom: 1px solid var(--line);
  color: #d0d1db;
}
.level {
  display: grid;
  grid-template-columns: 54px 1fr 37px;
  align-items: center;
  gap: 9px;
}
.level span {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.level button {
  padding: 5px 0;
  justify-content: flex-start;
  color: #ececf0;
}
.level svg {
  color: var(--accent);
  width: 15px;
  height: 15px;
}
.quiet svg,
.quiet span {
  color: var(--muted);
}
input {
  accent-color: var(--accent);
  margin: 0;
  min-width: 0;
}
input[type='range'] {
  width: 100%;
  cursor: pointer;
  height: 18px;
}
.duck,
.fades,
.fades label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  white-space: nowrap;
}
.duck {
  cursor: pointer;
}
.fades {
  gap: 14px;
}
.fades label {
  min-width: 0;
  margin: 0;
}
.fades input {
  width: 64px;
  background: #15161b;
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 4px 2px 4px 6px;
  color-scheme: dark;
}
</style>
