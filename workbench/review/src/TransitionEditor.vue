<script setup lang="ts">
import { computed } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  ArrowRight,
  ArrowLeft,
  ArrowRightLeft,
  Play,
  Trash2,
  MousePointer2,
} from 'lucide-vue-next'
import { clone, type Video, type Transition, clock } from './model'
import { transitionNames } from './events'
import { limitAt, firstPair, cutAt } from './transition'
import { sharedElements } from '../runtime/studio-check.mjs'

const p = defineProps<{ video: Video; index: number; busy: boolean }>()
const emit = defineEmits<{
  apply: [v: Video, preview: boolean]
  select: [i: number]
  play: [a: number, b: number]
  tip: [message: string]
}>()
const scene = computed(() => p.video.scenes[p.index])
const next = computed(() => p.video.scenes[p.index + 1])
const effect = computed(() => scene.value.transition)
const max = computed(() => limitAt(p.video, p.index, window.ReviewPlayer.motionRange))
const duration = computed(
  () => effect.value?.duration ?? Math.min(max.value, Math.round(0.8 * p.video.fps) / p.video.fps),
)
const options = Object.keys(transitionNames) as Transition['type'][]
const directions = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown }
const directionNames = { left: '向左', right: '向右', up: '向上', down: '向下' }
const value = (e: Event) => (e.target as HTMLInputElement).value
const sources = computed(() =>
  sharedElements(p.video, scene.value, duration.value, true, window.ReviewPlayer),
)
const targets = computed(() =>
  sharedElements(p.video, next.value, duration.value, false, window.ReviewPlayer),
)
function set(change: Partial<Transition>, play = false) {
  const v = clone(p.video)
  const out = v.scenes[p.index]
  const tr: Transition = {
    type: 'slide',
    direction: 'left',
    duration: duration.value,
    guide: !!v.cursor && !v.cursor.locked,
    ...effect.value,
    ...change,
  }
  if (tr.duration > max.value + 1e-6 || tr.duration < 2 / v.fps - 1e-6)
    return emit('tip', '转场超出可用时长，请避开相邻点击、拖拽或转场')
  if (tr.type === 'shared') {
    if (!tr.source || !tr.target) Object.assign(tr, firstPair(sources.value, targets.value))
    if (!tr.source || !tr.target) return emit('tip', '两侧都需要持续可见的元素才能共享')
  } else {
    delete tr.source
    delete tr.target
  }
  out.transition = tr
  emit('apply', v, play)
}
function reset() {
  const v = clone(p.video)
  delete v.scenes[p.index].transition
  emit('apply', v, false)
}
function length(e: Event) {
  const input = e.target as HTMLInputElement
  const d = Math.round(input.valueAsNumber * p.video.fps) / p.video.fps
  input.value = duration.value.toFixed(2)
  if (!Number.isFinite(d)) return
  set({ duration: d })
}
</script>
<template>
  <div class="cuts" v-if="scene && next">
    <div class="row">
      <small>分镜交界</small><span class="grow" /><time>{{ clock(scene.end, video.fps) }}</time>
    </div>
    <select :value="index" aria-label="选择转场位置" @change="emit('select', Number(value($event)))">
      <option v-for="(s, i) in video.scenes.slice(0, -1)" :value="i" :key="s.id">
        {{ s.name }}　→　{{ video.scenes[i + 1].name }}
      </option>
    </select>
    <p v-if="max < 2 / video.fps">这里有点击、拖拽或片段间隔，无法安排两帧以上的转场。请先检查动作时间。</p>
    <div class="cut-grid">
      <button
        v-for="k in options"
        :key="k"
        :class="['preset', k, { chosen: effect?.type === k }]"
        :disabled="busy || max < 2 / video.fps"
        @click="set({ type: k }, true)"
      >
        <span class="diagram"><i /><i /><ArrowRightLeft v-if="k === 'shared'" /></span
        >{{ transitionNames[k] }}
      </button>
    </div>
    <template v-if="effect">
      <div v-if="effect.type === 'shared'" class="pair">
        <label
          >来源元素<select :value="effect.source" @change="set({ source: value($event) })">
            <option v-for="el in sources" :key="el.id" :value="el.id">
              {{ el.name || el.text || el.id }}
            </option>
          </select></label
        >
        <label
          >目标元素<select :value="effect.target" @change="set({ target: value($event) })">
            <option v-for="el in targets" :key="el.id" :value="el.id">
              {{ el.name || el.text || el.id }}
            </option>
          </select></label
        >
      </div>
      <div v-else class="row">
        <span>方向</span><span class="grow" />
        <button
          v-for="(icon, d) in directions"
          :key="d"
          class="direction"
          :title="directionNames[d]"
          :disabled="busy"
          :class="{ on: effect.direction === d }"
          @click="set({ direction: d }, true)"
        >
          <component :is="icon" />
        </button>
      </div>
      <label class="length"
        >时长
        <input
          type="range"
          aria-label="转场时长滑块"
          :min="2 / video.fps"
          :step="1 / video.fps"
          :max="Math.min(max, Math.max(duration, 3))"
          :value="duration"
          :disabled="busy"
          @change="length"
        />
        <input
          aria-label="转场秒数"
          type="number"
          :value="duration.toFixed(2)"
          :disabled="busy"
          min="0"
          step="0.1"
          @change="length"
        />
        秒
      </label>
      <label class="guided"
        ><MousePointer2 />鼠标引导转场 <span class="grow" />
        <input
          type="checkbox"
          :disabled="busy || !video.cursor || video.cursor.locked"
          :checked="effect.guide"
          @change="set({ guide: !effect.guide }, true)"
        />
      </label>
      <small>占用前后分镜各 {{ (duration / 2).toFixed(2) }} 秒，口播与总时长保持不变。</small>
      <button class="wide accent" :disabled="busy" @click="emit('play', ...cutAt(scene, effect))">
        <Play />预览转场
      </button>
      <button class="wide" :disabled="busy" @click="reset"><Trash2 />移除转场</button>
    </template>
    <p v-else>选择一种方式预览，原有动作和点击时间将保留。可随时撤销。</p>
  </div>
</template>
<style scoped>
.cuts {
  font-size: 13px;
}
.cuts time {
  font:
    12px Consolas,
    monospace;
  color: var(--accent);
}
.cuts select {
  margin-top: 7px;
  background: var(--dim);
  border: 1px solid #393c42;
  width: 100%;
  max-width: 100%;
  padding: 8px 6px;
  border-radius: 6px;
}
.cut-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 17px 0;
  padding-bottom: 17px;
  border-bottom: 1px solid var(--line);
}
.preset {
  flex-direction: column;
  font-size: 12px;
  gap: 5px;
  border: 1px solid #35363c;
  padding: 6px 3px;
}
.chosen {
  color: var(--accent);
  background: #74e8cc12;
  border-color: #74e8cc88;
}
.diagram {
  position: relative;
  display: block;
  width: 54px;
  height: 35px;
  overflow: hidden;
  border-radius: 4px;
  background: #30333c;
}
.diagram i {
  position: absolute;
  inset: 5px 6px;
  border-radius: 2px;
  background: #b7aae9;
}
.diagram i + i {
  background: #75d9c7;
}
.slide i:first-child {
  left: -50%;
  right: 50%;
}
.slide i + i {
  left: 54%;
  right: -46%;
}
.reveal i + i {
  clip-path: polygon(55% 0, 100% 0, 100% 100%, 12% 100%);
}
.card i:first-child {
  z-index: 1;
  transform: scale(0.7) translateX(-18px) rotate(-11deg);
}
.throw i:first-child {
  z-index: 1;
  transform: scale(0.64) translate(16px, -13px) rotate(22deg);
}
.cover i + i {
  top: 42%;
  left: 20%;
}
.shared i:first-child {
  inset: 13px 40px 13px 5px;
}
.shared i + i {
  inset: 8px 4px 8px 32px;
}
.shared .diagram svg {
  position: absolute;
  width: 11px;
  left: 17px;
  top: 9px;
}
.preset:hover .diagram i {
  animation: nudge 0.68s ease-in-out infinite alternate;
}
@keyframes nudge {
  to {
    translate: -5px;
  }
}
.direction {
  padding: 8px;
}
.cuts label {
  margin: 12px 0;
  display: flex;
  align-items: center;
  gap: 7px;
}
.length input[type='range'] {
  min-width: 0;
  flex: 1;
}
.cuts input {
  accent-color: var(--accent);
}
.cuts input[type='number'] {
  width: 64px;
  padding: 6px;
  font:
    13px Consolas,
    monospace;
}
.cuts .guided svg {
  width: 15px;
}
.cuts .guided input {
  width: 16px;
  margin: 0;
}
.cuts .guided {
  white-space: nowrap;
}
.cuts .length input[type='range'] {
  padding: 0;
}
.pair label {
  display: block;
}
</style>
