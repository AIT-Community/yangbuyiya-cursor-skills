<script setup lang="ts">
import { computed } from 'vue'
import { Check, Hand, X } from 'lucide-vue-next'
import { clock, type Box, type DragEffect, type Scene, type Video } from './model'
import {
  absoluteGrip,
  defaultRelease,
  directions,
  effects,
  physics,
  type DragPlan,
  type Slot,
} from './dragEditing'
import { leafIds } from './groupEditing'
const p = defineProps<{ video: Video; box: Box; scene: Scene; slots: Slot[] }>()
const plan = defineModel<DragPlan>({ required: true })
const emit = defineEmits<{ cancel: []; add: [] }>()
const current = computed(() => p.slots[plan.value.slot])
const destinations = computed(() => {
  const own = leafIds(p.scene, plan.value.target)
  const at = current.value ? current.value.start + current.value.duration : 0
  return p.scene.elements.filter(
    (e) => !own.includes(e.id) && at >= (e.start ?? p.scene.start) && at < (e.end ?? p.scene.end),
  )
})
function patch(change: Partial<DragPlan>) {
  plan.value = { ...plan.value, ...change }
}
function effect(value: DragEffect) {
  const d = plan.value
  const release =
    value === 'enter'
      ? absoluteGrip(p.box, d.grip)
      : d.effect === 'enter'
        ? defaultRelease(p.video, p.box, d.grip)
        : d.release
  const side = value === 'enter' ? 'left' : 'right'
  patch({ effect: value, side, slot: 0, release, seconds: undefined, landing: undefined })
}
const value = (e: Event) => (e.target as HTMLSelectElement).value
</script>
<template>
  <div
    class="drag-composer"
    :class="{ above: plan.release[1] > video.height * 0.66 }"
    role="group"
    aria-label="添加拖拽"
  >
    <div class="head">
      <Hand />
      <strong v-if="!current">没有空档，请缩短鼠标动作后再试</strong>
      <span v-else-if="plan.effect === 'exit'">点选抓取位置，选择离场方向</span>
      <span v-else>从对象上拖到落点，也可直接点选落点</span>
      <button title="取消拖拽 · Esc" @click="emit('cancel')"><X /></button>
    </div>
    <div class="editor-row">
      <select aria-label="新拖拽类型" :value="plan.effect" @change="effect(value($event) as DragEffect)">
        <option v-for="(label, key) in effects" :key="key" :value="key">{{ label }}</option>
      </select>
      <select
        aria-label="新拖拽物理效果"
        :value="plan.physics"
        @change="patch({ physics: value($event) as DragPlan['physics'] })"
      >
        <option v-for="(label, key) in physics" :key="key" :value="key">{{ label }}</option>
      </select>
      <select
        v-if="plan.effect === 'enter' || plan.effect === 'exit'"
        aria-label="画面边缘"
        :value="plan.side"
        @change="patch({ side: value($event) as DragPlan['side'] })"
      >
        <option v-for="(label, key) in directions" :key="key" :value="key">{{ label }}</option>
      </select>
      <select
        v-if="plan.effect === 'snap' || plan.effect === 'discard'"
        aria-label="新拖拽落点对象"
        :value="plan.landing ?? ''"
        @change="patch({ landing: value($event) || undefined })"
      >
        <option value="">自由落点</option>
        <option v-for="o in destinations" :key="o.id" :value="o.id">{{ o.name || o.text || o.id }}</option>
      </select>
      <select
        v-if="current"
        class="time"
        aria-label="抓取时段"
        :value="plan.slot"
        @change="patch({ slot: Number(value($event)), landing: undefined })"
      >
        <option v-for="(slot, index) in slots" :key="slot.start" :value="index">
          {{ clock(slot.start, video.fps) }} · {{ slot.duration.toFixed(2) }}s
        </option>
      </select>
      <button class="accent" :disabled="!current" @click="emit('add')"><Check />添加动作</button>
    </div>
  </div>
</template>
<style scoped>
.drag-composer {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100% - 12px);
  max-height: calc(100% - 24px);
  overflow: auto;
  border: 1px solid #45464f;
  border-radius: 12px;
  box-shadow: 0 6px 22px #0005;
  color: #ebecef;
  background: #1c1e23f7;
  font-size: 12px;
  padding: 7px 10px 10px;
  z-index: 1;
}
.drag-composer.above {
  top: 12px;
  bottom: auto;
}
.drag-composer svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}
.head,
.editor-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.editor-row {
  flex-wrap: wrap;
}
.head {
  margin-bottom: 6px;
}
.head > svg {
  color: var(--accent);
}
.head button {
  margin-left: auto;
  padding: 4px;
}
.head strong {
  color: #ffac83;
}
.editor-row select {
  width: auto;
  max-width: 114px;
  height: 30px;
  padding: 2px 4px;
  margin: 0;
  font-size: 12px;
}
.editor-row .time {
  max-width: 159px;
  font-variant-numeric: tabular-nums;
}
.editor-row button {
  height: 30px;
  gap: 4px;
  padding: 5px 8px;
  font-size: 12px;
  white-space: nowrap;
}
.desk:fullscreen .drag-composer {
  display: none;
}
</style>
