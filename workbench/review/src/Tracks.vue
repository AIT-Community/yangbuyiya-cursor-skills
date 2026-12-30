<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { AudioLines, Captions, Film, MousePointer2, Music2, Spline } from 'lucide-vue-next'
import { clamp, moment, type Video } from './model'
import { adjust, type Item, type Kind, type Edge } from './timing'
import { cameraCurves } from './camera'
import { musicEnvelope } from '../runtime/mix.mjs'
import Waveform from './Waveform.vue'
const p = defineProps<{
  video: Video
  time: number
  selected: string
  action: string
  disabled: boolean
  studio: boolean
}>()
const emit = defineEmits<{
  pause: []
  change: [video: Video]
  tip: [msg: string]
  pick: [item: Item]
  seek: [time: number]
  camera: [time: number]
}>()
const lanes = computed(() => {
  const rows: Exclude<Kind, '点击'>[] = ['画面', '鼠标', '字幕', '音频']
  if (p.video.music) rows.push('音乐')
  return rows
})
const icons = { 画面: Film, 鼠标: MousePointer2, 字幕: Captions, 音频: AudioLines, 音乐: Music2 }
const labels = { zoom: '缩放', x: '水平偏移', y: '垂直偏移' }
const curves = computed(() => cameraCurves(p.video, window.ReviewPlayer.cameraAt))
const strips = computed(() => {
  const v = p.video
  const rows: Record<Kind, Item[]> = { 画面: [], 鼠标: [], 点击: [], 字幕: [], 音频: [], 音乐: [] }
  v.scenes.forEach((s, index) => {
    const el =
      s.elements.find((el) => el.id === p.selected) ||
      s.elements.find((e) => e.type === 'video') ||
      s.elements.find((e) => e.type === 'title') ||
      s.elements[0]
    if (el)
      rows.画面.push({
        kind: '画面',
        id: el.id,
        index,
        title: el.name || el.text || el.id,
        start: el.start ?? s.start,
        end: el.end ?? s.end,
        locked: el.locked,
      })
  })
  v.cursor?.motions?.forEach((m, index) =>
    rows.鼠标.push({
      kind: '鼠标',
      id: m.id,
      index,
      title: m.name || m.id,
      ...window.ReviewPlayer.motionRange(m),
      locked: m.locked || v.cursor?.locked,
    }),
  )
  v.cursor?.clicks?.forEach((c, index) =>
    rows.点击.push({
      kind: '点击',
      id: c.id,
      index,
      title: c.name || '点击 ' + (c.target || c.id),
      start: c.at,
      end: c.at,
      locked: c.locked || c.fixed || v.cursor?.locked,
    }),
  )
  v.cues?.forEach((c, index) =>
    rows.字幕.push({
      kind: '字幕',
      id: c.id || String(index),
      title: c.text,
      index,
      start: c.start,
      end: c.end,
      locked: c.locked,
    }),
  )
  if (v.audio) {
    const clip = v.audioClip || {
      start: 0,
      end: Math.min(v.duration, v.assets?.find((a) => a.id === v.audio)?.duration || v.duration),
    }
    rows.音频.push({
      kind: '音频',
      id: v.audio,
      title: v.narration?.voice || '配音',
      index: 0,
      start: clip.start,
      end: clip.end,
    })
  }
  if (v.music) {
    rows.音乐.push({
      kind: '音乐',
      id: v.music.asset,
      title: '音乐 · ' + Math.round((v.music.volume ?? 0.6) * 100) + '%',
      index: 0,
      start: v.music.start,
      end: v.music.end,
    })
  }
  return rows
})
let drag: { video: Video; item: Item; x: number; width: number; edge: Edge; pointer: number } | undefined
const live = ref<{ kind: Kind; id: string; start: number; end: number; delta: number }>()
const musicGain = computed(() => {
  const v = p.video
  if (!v.music) return
  if (live.value?.kind !== '音乐') return musicEnvelope(v)
  const { start, end } = live.value
  return musicEnvelope({ ...v, music: { ...v.music, start, end } })
})
const pct = (sec: number) => (100 * sec) / p.video.duration + '%'
function span(item: Item) {
  return live.value?.kind === item.kind && live.value.id === item.id ? live.value : item
}
function position(item: Item) {
  const t = span(item)
  return { left: pct(t.start), width: item.kind === '点击' ? '10px' : pct(t.end - t.start) }
}
function wave(item: Item) {
  const clip = span(item)
  const music = item.kind === '音乐'
  const source = music ? p.video.music : p.video.audioClip
  const offset = (source?.inPoint ?? 0) + (drag?.edge === 'left' ? clip.start - item.start : 0)
  const hash = p.video.assets?.find((a) => a.id === item.id)?.sha256
  const volume = music ? (p.video.music?.volume ?? 0.6) : (p.video.audioVolume ?? 1)
  return {
    asset: item.id,
    hash,
    offset,
    seconds: clip.end - clip.start,
    start: clip.start,
    envelope: music ? musicGain.value : undefined,
    volume,
  }
}
function down(item: Item, e: PointerEvent) {
  if (e.button !== 0 || drag) return
  const btn = e.currentTarget as HTMLElement
  const edge = ((e.target as HTMLElement).dataset.edge || 'move') as Edge
  btn.setPointerCapture(e.pointerId)
  emit('pause')
  drag = {
    item,
    video: p.video,
    x: e.clientX,
    width: btn.parentElement!.clientWidth,
    edge,
    pointer: e.pointerId,
  }
}
function move(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointer || p.disabled) return
  const { x, item, width, edge } = drag
  if (!live.value && Math.abs(e.clientX - x) < 3) return
  const v = p.video
  const offset = Math.round(((e.clientX - x) / width) * v.duration * v.fps) / v.fps
  const delta = clamp(
    offset,
    edge === 'right' ? item.start - item.end + 1 / v.fps : -item.start,
    edge === 'left' ? item.end - item.start - 1 / v.fps : v.duration - item.end,
  )
  live.value = {
    kind: item.kind,
    id: item.id,
    delta,
    start: item.start + (edge === 'right' ? 0 : delta),
    end: item.end + (edge === 'left' ? 0 : delta),
  }
}
function finish(e: PointerEvent) {
  if (!drag || drag.pointer !== e.pointerId) return
  const { item, video, edge } = drag
  const delta = live.value?.delta
  cancel()
  if (p.disabled) return emit('tip', '当前画面只读，请先返回编辑')
  if (!delta) return emit('pick', item)
  try {
    emit('change', adjust(video, item, edge, delta))
  } catch (err) {
    emit('tip', (err as Error).message)
  }
}
function cancel() {
  drag = undefined
  live.value = undefined
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && drag) {
    cancel()
    e.stopImmediatePropagation()
  }
}
window.addEventListener('keydown', escape, true)
onBeforeUnmount(() => window.removeEventListener('keydown', escape, true))
watch(() => p.video, cancel)
function seek(e: MouseEvent) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  emit('seek', ((e.clientX - r.left) / r.width) * p.video.duration)
}
function cameraAt(e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const marker = (e.target as Element).closest<HTMLElement>('[data-seek]')
  const t = marker
    ? Number(marker.dataset.seek)
    : e.detail && e.clientX >= rect.left
      ? ((e.clientX - rect.left) / rect.width) * p.video.duration
      : p.time
  if (p.disabled) emit('seek', moment(p.video, t))
  else emit('camera', moment(p.video, t))
}
</script>
<template>
  <div class="rail-set">
    <button v-if="studio" class="camera-lane" title="点击定位并编辑运镜" @click="cameraAt">
      <span class="name"><Spline />运镜</span>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="curves" aria-hidden="true">
        <g v-for="s of curves" :key="s.id">
          <polyline
            v-for="line of s.lines"
            :key="line.channel"
            :points="line.points"
            vector-effect="non-scaling-stroke"
          >
            <title>{{ labels[line.channel] }}</title>
          </polyline>
        </g>
      </svg>
      <template v-for="s of curves" :key="s.id">
        <i
          v-for="key of s.markers"
          :key="key.time"
          class="camera-key"
          :class="{ fixed: key.fixed }"
          :data-seek="key.seek"
          :style="{ left: pct(key.time), top: key.y + '%' }"
          :title="(key.fixed ? '固定' : '') + '运镜关键帧 · ' + key.time.toFixed(2) + ' 秒'"
        />
      </template>
    </button>
    <div class="lane" v-for="kind of lanes" :key="kind" @click.self="seek">
      <span class="name"
        ><component :is="icons[kind]" />{{ kind === '音频' && video.music ? '旁白' : kind }}</span
      >
      <span v-if="!strips[kind].length" class="empty-lane">{{
        kind === '音频' ? '暂无配音' : '暂无片段'
      }}</span>
      <button
        v-for="item in strips[kind]"
        :key="item.id"
        :data-id="item.id"
        :data-kind="kind"
        :style="position(item)"
        class="clip"
        :class="{ chosen: selected === item.id || action === item.id, locked: item.locked }"
        :title="item.title + '　' + item.start.toFixed(2) + ' – ' + item.end.toFixed(2) + ' 秒'"
        @pointerdown="down(item, $event)"
        @pointermove="move"
        @pointerup="finish"
        @pointercancel="cancel"
        @lostpointercapture="cancel"
        @click.stop
        @keydown.enter="emit('pick', item)"
      >
        <i data-edge="left" />
        <Waveform v-if="kind === '音频' || kind === '音乐'" v-bind="wave(item)" />
        <span v-else>{{ item.title }}</span>
        <i data-edge="right" />
      </button>
      <template v-if="kind === '鼠标'">
        <button
          v-for="c in strips.点击"
          class="click-dot"
          :data-id="c.id"
          :key="c.id"
          :style="position(c)"
          :class="{ chosen: action === c.id, locked: c.locked }"
          :title="c.title + ' · ' + c.start + ' 秒，拖动修改时间'"
          @pointerdown="down(c, $event)"
          @pointermove="move"
          @pointerup="finish"
          @pointercancel="cancel"
          @lostpointercapture="cancel"
          @click.stop
          @keydown.enter="emit('pick', c)"
        />
      </template>
    </div>
    <span class="playhead" :style="{ left: pct(time) }" />
    <span v-if="live" class="bubble" :style="{ left: pct(live.start) }"
      >{{ live.start.toFixed(2) }}{{ live.end !== live.start ? ' – ' + live.end.toFixed(2) : '' }} s</span
    >
  </div>
</template>
<style scoped>
.rail-set {
  --height: var(--track-height, 23px);
  position: relative;
  margin-top: 5px;
  display: grid;
  gap: 3px;
  user-select: none;
  touch-action: none;
}
.lane,
.camera-lane {
  position: relative;
  height: var(--height);
  background: #ffffff06;
  border-radius: 5px;
  cursor: crosshair;
}
.name {
  display: flex;
  align-items: center;
  gap: 7px;
  position: absolute;
  right: 100%;
  top: 0;
  padding-left: 15px;
  width: var(--track-gutter, 82px);
  color: #b7bcc9;
  font-size: 11px;
  height: var(--height);
  white-space: nowrap;
}
.name svg {
  width: 14px;
  height: 14px;
  stroke-width: 1.7;
}
.camera-lane {
  padding: 0;
  width: 100%;
  background: #f7994f0a;
}
.camera-lane .name {
  color: #f9b16e;
}
.camera-lane .curves {
  width: 100%;
  height: 100%;
  fill: none;
  stroke: #f79f56;
  stroke-width: 1.5;
}
.curves polyline + polyline {
  stroke: #ffce85;
  stroke-width: 1;
  stroke-dasharray: 3 2;
}
.camera-key {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  border: 1px solid #413021;
  background: #ffb366;
}
.camera-key.fixed {
  border-color: white;
}
.camera-key:before,
.click-dot:before {
  position: absolute;
  content: '';
  inset: -3px;
}
.camera-key:hover {
  cursor: pointer;
  box-shadow: 0 0 0 3px #ffbe6b66;
}
.empty-lane {
  padding: 0 10px;
  line-height: var(--height);
  font-size: 11px;
  color: #898e9d;
  pointer-events: none;
}
.clip {
  display: flex;
  position: absolute;
  container-type: inline-size;
  height: 100%;
  padding: 0;
  justify-content: flex-start;
  overflow: hidden;
  cursor: grab;
  border-radius: 4px;
  background: #313c51;
  color: #c1d8fd;
  border: 1px solid #202328;
  gap: 0;
  min-width: 2px;
  font-size: 11px;
}
.clip[data-kind='鼠标'] {
  background: #473b65;
  color: #e1d4ff;
}
.clip[data-kind='字幕'] {
  background: #37404d;
  color: #d5ddea;
}
.clip[data-kind='音频'] {
  background: #204238;
  color: #9de2c2;
}
.clip[data-kind='音乐'] {
  background: #243951;
  color: #90ceff;
}
.clip.chosen,
.clip:hover:not(:disabled) {
  border-color: var(--accent);
  background: #304c4a;
  color: white;
}
.clip.locked {
  cursor: default;
  opacity: 0.6;
}
.clip span {
  padding: 0 7px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  pointer-events: none;
}
.clip i {
  position: absolute;
  z-index: 1;
  top: 0;
  bottom: 0;
  width: 6px;
  width: clamp(1px, 24cqw, 6px);
  left: 0;
  cursor: ew-resize;
  background: #ffffff12;
}
.clip i:last-child {
  left: auto;
  right: 0;
}
.clip i:hover {
  background: #fff8;
}
.click-dot {
  position: absolute;
  top: 50%;
  height: 10px;
  transform: translate(-50%, -50%) rotate(45deg);
  padding: 0;
  background: #edceff;
  border: 1px solid #fff5ff;
  box-shadow: 0 0 0 1.5px #442c65;
  cursor: ew-resize;
  border-radius: 2px;
}
.click-dot:hover:not(:disabled),
.click-dot.chosen {
  background: var(--accent);
  box-shadow: 0 0 0 2px #173735;
}
.click-dot.locked {
  cursor: default;
  background: #ab94c6;
}
.playhead {
  pointer-events: none;
  position: absolute;
  top: -7px;
  bottom: 0;
  width: 2px;
  z-index: 2;
  background: #ff806f;
}
.bubble {
  top: -25px;
  z-index: 5;
  position: absolute;
  transform: translateX(-50%);
  padding: 4px 8px;
  border-radius: 5px;
  background: var(--accent);
  color: #181716;
  white-space: nowrap;
  font-size: 12px;
  pointer-events: none;
}
@media (max-height: 760px) {
  .rail-set {
    --height: var(--track-height, 19px);
    gap: 2px;
  }
}
</style>
