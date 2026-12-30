<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import { gestures } from './dragEditing'
import type { Gesture } from './model'

const p = defineProps<{
  selected?: Gesture
  fallback?: Gesture
  theme?: string
  action?: boolean
}>()
const emit = defineEmits<{ change: [gesture?: Gesture] }>()
const preview = ref<HTMLCanvasElement>()
watchEffect(
  () => {
    const ctx = preview.value?.getContext('2d')
    if (ctx) window.ReviewHands?.preview(ctx, p.selected ?? p.fallback ?? 'classic', p.theme)
  },
  { flush: 'post' },
)

function choose(event: Event) {
  const gesture = (event.target as HTMLSelectElement).value
  emit('change', gesture ? (gesture as Gesture) : undefined)
}
</script>
<template>
  <div class="gesture">
    <canvas ref="preview" width="84" height="84" aria-hidden="true" />
    <label
      >{{ action ? '本段手势' : '全局手势' }}
      <select :value="selected ?? ''" @change="choose">
        <option value="">{{ action ? '跟随全局' : '默认手势' }}</option>
        <option v-for="(name, key) in gestures" :key="key" :value="key">{{ name }}</option>
      </select>
    </label>
    <slot />
  </div>
</template>
<style scoped>
.gesture {
  display: flex;
  align-items: end;
  gap: 8px;
  margin: 8px 0;
}
.gesture :deep(label) {
  flex: 1 1 auto;
}
.gesture canvas {
  width: 42px;
  height: 42px;
  border-radius: 9px;
  background: #11171d;
  border: 1px solid var(--line);
}
</style>
