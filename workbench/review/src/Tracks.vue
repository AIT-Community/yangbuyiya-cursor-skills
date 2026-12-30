<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { clamp, type Video } from './model'
import { adjust, type Item, type Kind, type Edge } from './timing'
const p = defineProps<{ video: Video; time: number; selected: string; action: string; disabled: boolean }>()
const emit = defineEmits<{
  pause: []
  change: [video: Video]
  tip: [msg: string]
  pick: [item: Item]
  seek: [time: number]
}>()
const lanes = ['画面', '鼠标', '字幕', '音频'] as const
const strips = computed(() => {
  const v = p.video
  const rows: Record<Kind, Item[]> = { 画面: [], 鼠标: [], 点击: [], 字幕: [], 音频: [] }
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
      title: m.id,
      ...window.ReviewPlayer.motionRange(m),
      locked: m.locked || v.cursor?.locked,
    }),
  )
  v.cursor?.clicks?.forEach((c, index) =>
    rows.点击.push({
      kind: '点击',
      id: c.id,
      index,
      title: '点击 ' + (c.target || c.id),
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
  return rows
})
let drag: { video: Video; item: Item; x: number; width: number; edge: Edge; pointer: number } | undefined
const live = ref<{ id: string; start: number; end: number; delta: number }>()
const pct = (sec: number) => (100 * sec) / p.video.duration + '%'
function position(item: Item) {
  const t = live.value?.id === item.id ? live.value : item
  return { left: pct(t.start), width: item.kind === '点击' ? '10px' : pct(t.end - t.start) }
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
</script>
<template>
  <div class="rail-set">
    <div class="lane" v-for="kind of lanes" :key="kind" @click.self="seek">
      <span class="name">{{ kind }}</span>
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
        <i data-edge="left" /><span>{{ item.title }}</span
        ><i data-edge="right" />
      </button>
      <template v-if="kind === '鼠标'">
        <button
          v-for="c in strips.点击"
          class="click-dot"
          :data-id="c.id"
          :key="c.id"
          :style="position(c)"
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
  position: relative;
  margin-top: 6px;
  user-select: none;
  touch-action: none;
}
.lane {
  position: relative;
  height: 25px;
  background: #ffffff06;
  margin-top: 3px;
  border-radius: 5px;
  cursor: crosshair;
}
.name {
  position: absolute;
  right: 100%;
  color: #b7bcc9;
  font-size: 11px;
  padding-right: 10px;
  line-height: 25px;
  white-space: nowrap;
}
.empty-lane {
  padding: 0 10px;
  line-height: 25px;
  font-size: 11px;
  color: #898e9d;
  pointer-events: none;
}
.clip {
  display: flex;
  position: absolute;
  height: 100%;
  padding: 0 7px;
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
  background: #533828;
  color: #ffbc88;
}
.clip[data-kind='字幕'] {
  background: #37304a;
  color: #decdff;
}
.clip[data-kind='音频'] {
  background: #204238;
  color: #9de2c2;
}
.clip.chosen,
.clip:hover {
  border-color: #f8a37f;
}
.clip.locked {
  cursor: default;
  opacity: 0.6;
}
.clip span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  pointer-events: none;
}
.clip i {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 6px;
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
  top: 7px;
  height: 10px;
  transform: translateX(-50%) rotate(45deg);
  padding: 0;
  background: #ff9359;
  border: 1px solid #ffd3b8;
  cursor: ew-resize;
  border-radius: 2px;
}
.playhead {
  pointer-events: none;
  position: absolute;
  top: -7px;
  bottom: 0;
  width: 1px;
  background: var(--accent);
}
.bubble {
  top: -25px;
  z-index: 5;
  position: absolute;
  transform: translateX(-50%);
  padding: 4px 8px;
  border-radius: 5px;
  background: #ff986d;
  color: #181716;
  white-space: nowrap;
  font-size: 12px;
  pointer-events: none;
}
@media (max-height: 760px) {
  .lane {
    height: 20px;
  }
  .name,
  .empty-lane {
    line-height: 20px;
  }
}
</style>
