<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  SlidersHorizontal,
  Route,
  MousePointerClick,
  Scan,
  Play,
  MousePointer2,
  Hand,
  Video,
  BetweenHorizontalStart,
  ChevronDown,
  PanelRightClose,
} from 'lucide-vue-next'
import { clock, type Video as Film } from './model'
import { actionEntries, type ActionEntry } from './events'
const props = defineProps<{
  video: Film
  time: number
  route: boolean
  safe: boolean
  ripple: boolean
  disabled: boolean
  studio: boolean
}>()
const emit = defineEmits<{
  seek: [entry: ActionEntry]
  play: [entry: ActionEntry]
  close: []
  route: []
  ripple: []
  safe: []
  camera: []
  transition: []
}>()
const filter = ref('all')
const events = computed(() =>
  actionEntries(props.video).filter(
    (e) =>
      filter.value === 'all' ||
      e.kind === filter.value ||
      (filter.value === 'grab' && e.kind === 'release') ||
      (filter.value === 'cut' && e.kind === 'camera'),
  ),
)
const current = computed(() => {
  for (let i = events.value.length - 1; i >= 0; i--) if (props.time >= events.value[i].time - 1e-5) return i
  return -1
})
const marks = {
  move: MousePointer2,
  click: MousePointerClick,
  grab: Hand,
  release: Hand,
  cut: BetweenHorizontalStart,
  camera: Video,
}
const list = ref<HTMLElement>()
let scrollUntil = 0
function manualScroll() {
  scrollUntil = performance.now() + 4000
}
watch(
  current,
  (index) => {
    const el = list.value
    if (!el || performance.now() < scrollUntil || index < 0) return
    const row = el.children[index] as HTMLElement
    if (!row) return
    if (row.offsetTop < el.scrollTop || row.offsetTop + row.clientHeight > el.scrollTop + el.clientHeight)
      el.scrollTo({ top: Math.max(0, row.offsetTop - el.clientHeight / 3), behavior: 'smooth' })
  },
  { flush: 'post' },
)
</script>
<template>
  <aside class="right actions" aria-label="动作列表">
    <div class="assist">
      <div class="row head">
        <SlidersHorizontal /><strong>预览辅助</strong><span class="grow" /><button
          title="收起动作列表"
          @click="emit('close')"
        >
          <PanelRightClose />
        </button>
      </div>
      <button role="switch" :aria-checked="route" :disabled="!video.cursor" @click="emit('route')">
        <Route />鼠标轨迹<i />
      </button>
      <button role="switch" :aria-checked="ripple" :disabled="!video.cursor" @click="emit('ripple')">
        <MousePointerClick />点击波纹<i />
      </button>
      <button role="switch" :aria-checked="safe" @click="emit('safe')"><Scan />安全框<i /></button>
    </div>
    <div class="row head events">
      <label
        >动作事件 <small>{{ String(events.length).padStart(2, '0') }}</small></label
      ><span class="grow" />
      <div class="filter">
        <select v-model="filter" aria-label="筛选动作事件">
          <option value="all">全部</option>
          <option value="click">点击</option>
          <option value="move">移动</option>
          <option value="grab">抓放</option>
          <option value="cut">镜头</option></select
        ><ChevronDown />
      </div>
    </div>
    <div ref="list" class="scroll entries" @wheel.passive="manualScroll">
      <div
        v-for="(e, i) in events"
        :key="e.kind + e.id"
        :class="['entry', e.kind, { current: i === current }]"
      >
        <button
          class="go"
          :disabled="disabled"
          :title="e.name + ' · ' + clock(e.time, video.fps)"
          @click="emit('seek', e)"
        >
          <component :is="marks[e.kind]" /><span>{{ e.name }}</span
          ><time>{{ clock(e.time, video.fps) }}</time>
        </button>
        <button class="run" :disabled="disabled" :title="'回放 ' + e.name" @click="emit('play', e)">
          <Play fill="currentColor" />
        </button>
      </div>
      <p v-if="!events.length">当前没有{{ filter === 'all' ? '动作' : '匹配的' }}事件</p>
    </div>
    <div v-if="studio" class="quick">
      <button :disabled="disabled" @click="emit('camera')"><Video />运镜</button>
      <button :disabled="disabled || video.scenes.length < 2" @click="emit('transition')">
        <BetweenHorizontalStart />转场
      </button>
    </div>
  </aside>
</template>
<style scoped>
.actions {
  width: clamp(242px, 18.5vw, 306px);
  font-size: 13px;
  overflow: hidden;
}
.assist {
  border-bottom: 1px solid var(--line);
  padding: 7px 13px 12px;
  flex: none;
}
.head {
  gap: 8px;
  font-size: 13px;
  height: 39px;
  padding-left: 6px;
}
.head button {
  padding: 5px 6px;
}
.head > svg,
.assist > button svg,
.head button {
  color: var(--muted);
}
.assist > button {
  width: 100%;
  height: 34px;
  padding: 4px 8px;
  gap: 10px;
}
.assist > button i {
  position: relative;
  margin-left: auto;
  background: #484b52;
  width: 29px;
  height: 16px;
  border-radius: 14px;
}
.assist > button i:after {
  content: '';
  background: #d1d3db;
  position: absolute;
  inset: 2px auto auto 2px;
  border-radius: 100%;
  width: 12px;
  height: 12px;
  transition: transform 0.16s;
}
.assist > button[aria-checked='true'] i {
  background: var(--accent);
}
.assist > button[aria-checked='true'] i:after {
  background: #14231e;
  transform: translateX(13px);
}
.events {
  padding: 4px 18px 3px 19px;
  flex: none;
  height: 46px;
}
.events label {
  font-weight: 600;
}
.events small {
  display: inline-block;
  color: var(--muted);
  margin-left: 5px;
  font:
    12px Consolas,
    monospace;
}
.filter {
  position: relative;
  display: flex;
  align-items: center;
}
.filter select {
  font-size: 12px;
  color: #abaeb9;
  appearance: none;
  padding: 3px 16px 3px 6px;
}
.filter svg {
  position: absolute;
  right: 0;
  width: 13px;
  pointer-events: none;
}
.entries {
  padding: 0 10px 12px;
  position: relative;
}
.entries p {
  color: var(--muted);
  padding: 12px 8px;
}
.entry {
  --tone: #b7a5f8;
  position: relative;
  margin-bottom: 3px;
  border-radius: 6px;
  display: flex;
}
.entry.move {
  --tone: #afb4c5;
}
.entry.grab,
.entry.release {
  --tone: #f5be78;
}
.entry.cut,
.entry.camera {
  --tone: #61d7c7;
}
.entry.current {
  background: color-mix(in srgb, var(--tone) 14%, transparent);
}
.go {
  justify-content: flex-start;
  padding: 9px 9px;
  gap: 9px;
  width: 100%;
  font-size: 12px;
  color: #d6d7df;
}
.current .go,
.current .go time,
.go svg {
  color: var(--tone);
}
.go svg {
  width: 14px;
  height: 14px;
}
.go span {
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  text-align: left;
}
.go time {
  color: #9fa3b1;
  font:
    11px Consolas,
    monospace;
}
.run {
  opacity: 0;
  position: absolute;
  right: 0;
  top: 0;
  height: 100%;
  width: 36px;
  pointer-events: none;
}
.run svg {
  width: 13px;
}
.entry:hover .run,
.run:focus-visible {
  opacity: 1;
  pointer-events: auto;
}
.entry:hover time,
.entry:focus-within time {
  visibility: hidden;
}
.quick {
  display: flex;
  gap: 6px;
  padding: 10px 14px;
  border-top: 1px solid var(--line);
}
.quick button {
  background: var(--dim);
  flex: 1;
  font-size: 12px;
}
.quick button:hover {
  color: var(--accent);
  background: #34363d;
}
@media (max-height: 680px) {
  .assist {
    padding-block: 4px;
  }
  .assist > button {
    height: 26px;
  }
  .head {
    height: 33px;
  }
  .go {
    padding-block: 7px;
  }
}
</style>
