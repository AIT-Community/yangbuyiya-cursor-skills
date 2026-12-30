<script setup lang="ts">
import { computed } from 'vue'
import { sceneAt, type DragEffect, type Motion, type Physics, type Video } from './model'
import {
  absoluteGrip,
  canBind,
  directions,
  effects,
  flightTypes,
  inferSide,
  physics,
  relativeGrip,
  setSide,
  updateEffect,
  type Direction,
  type Pair,
} from './dragEditing'
import { assertEditable, leafIds } from './groupEditing'

const p = defineProps<{ video: Video; action: Motion }>()
const emit = defineEmits<{ edit: [apply: (m: Motion, v: Video) => void] }>()
const range = computed(() => window.ReviewPlayer.motionRange(p.action))
const scene = computed(() => sceneAt(p.video, range.value.start))
const targets = computed(() => {
  const s = scene.value
  if (!s) return []
  const { start, end } = range.value
  const visible = new Set(
    s.elements
      .filter((el) => (el.start ?? s.start) <= start && (el.end ?? s.end) >= end - 1e-8)
      .map((el) => el.id),
  )
  return [...(s.groups ?? []), ...s.elements]
    .filter((o) => o.id === p.action.target || leafIds(s, o.id).some((id) => visible.has(id)))
    .map((o) => {
      let locked = false
      const ids = leafIds(s, o.id)
      const conflict = typeof p.action.to === 'string' && ids.includes(p.action.to)
      const differentOrigin = typeof p.action.from === 'string' && !ids.includes(p.action.from)
      try {
        assertEditable(s, o.id)
      } catch {
        locked = true
      }
      return {
        id: o.id,
        label: o.name || ('text' in o && o.text) || o.id,
        disabled: locked || conflict || differentOrigin,
        reason: locked ? '（已锁定）' : conflict ? '（绑定终点）' : differentOrigin ? '（其他起点）' : '',
      }
    })
})
const landingOptions = computed(() => {
  const s = scene.value,
    at = range.value.end
  if (!s || !p.action.target) return []
  const own = leafIds(s, p.action.target)
  return s.elements.filter(
    (el) => !own.includes(el.id) && (el.start ?? s.start) <= at && (el.end ?? s.end) > at,
  )
})
const side = computed(() => inferSide(p.video, p.action.effect === 'enter' ? p.action.from : p.action.to))
const current = (e: Event) => (e.target as HTMLSelectElement).value
const anchors: Pair[] = Array.from({ length: 9 }, (_, i) => [(i % 3) / 2, Math.floor(i / 3) / 2])
const anchorNames = ['左上', '上中', '右上', '左中', '中心', '右中', '左下', '下中', '右下']
const selected = computed(() => {
  const grip = p.action.grip
  return grip ? Math.round(grip[0] * 2) + 3 * Math.round(grip[1] * 2) : -1
})
function box(v: Video, m: Motion) {
  const b = m.target && window.ReviewPlayer.gripBox(v, m.target, m.id)
  if (!b || !b.w || !b.h) throw Error('该对象在动作开始时不可见')
  return b
}
function target(id: string) {
  emit('edit', (m, v) => {
    const from = window.ReviewPlayer.path(v, m)(range.value.start)
    if (!id) {
      if (m.grip && m.effect !== 'enter' && Array.isArray(m.from)) m.from = [from.x, from.y]
      delete m.target
      delete m.grip
      delete m.physics
      delete m.effect
      delete m.landing
      delete m.flight
      return
    }
    if (!scene.value) throw Error('请选择同一分镜的对象')
    assertEditable(scene.value, id)
    if (m.type !== 'drag') {
      if (!canBind(v, m)) throw Error('该动作包含固定时间点或跨镜头，请另行添加拖拽')
      m.type = 'drag'
    }
    m.target = id
    const b = box(v, m)
    if (!m.grip) {
      const inside = from.x >= b.x && from.x <= b.x + b.w && from.y >= b.y && from.y <= b.y + b.h
      m.grip = inside ? relativeGrip(b, [from.x, from.y]) : [0.5, 0.16]
    }
    if (m.effect !== 'enter' && Array.isArray(m.from)) m.from = absoluteGrip(b, m.grip)
    if (m.landing && leafIds(scene.value, id).includes(m.landing)) delete m.landing
    setSide(v, m, b, side.value)
  })
}
function detachFrom() {
  emit('edit', (m, v) => {
    const point = window.ReviewPlayer.path(v, m)(range.value.start)
    m.from = [point.x, point.y]
  })
}
function grip(pair: Pair) {
  emit('edit', (m, v) => {
    if (!pair.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) throw Error('抓取比例应为 0 到 100')
    m.grip = [...pair]
    const b = box(v, m)
    if (m.effect !== 'enter' && Array.isArray(m.from)) m.from = absoluteGrip(b, m.grip)
    setSide(v, m, b, side.value)
  })
}
function percent(i: number, e: Event) {
  const pair: Pair = [...p.action.grip!]
  pair[i] = (e.target as HTMLInputElement).valueAsNumber / 100
  grip(pair)
}
function effect(e: Event) {
  emit('edit', (m, v) => updateEffect(v, m, box(v, m), current(e) as DragEffect))
}
function changeSide(e: Event) {
  emit('edit', (m, v) => setSide(v, m, box(v, m), current(e) as Direction))
}
function mode(e: Event) {
  emit('edit', (m) => {
    m.physics = current(e) as Physics
  })
}
function land(e: Event) {
  emit('edit', (m) => {
    if (current(e)) m.landing = current(e)
    else delete m.landing
  })
}
</script>
<template>
  <div class="drag-controls">
    <label
      >拖拽对象
      <select :value="action.target ?? ''" @change="target(current($event))">
        <option value="">{{ action.target ? '解除绑定' : '仅移动指针' }}</option>
        <option v-for="o in targets" :value="o.id" :key="o.id" :disabled="o.disabled">
          {{ o.label }}{{ o.reason }}
        </option>
      </select>
    </label>
    <button v-if="action.target && !action.grip" class="soft" @click="target(action.target)">
      改用相对抓点
    </button>
    <template v-if="action.grip">
      <button v-if="typeof action.from === 'string'" class="soft" @click="detachFrom">解除起点绑定</button>
      <div class="fields">
        <label
          >拖拽类型<select :value="action.effect ?? 'move'" @change="effect">
            <option v-for="(name, key) in effects" :value="key" :key="key">{{ name }}</option>
          </select></label
        >
        <label
          >物理效果<select :value="action.physics ?? 'swing'" @change="mode">
            <option v-for="(name, key) in physics" :value="key" :key="key">{{ name }}</option>
          </select></label
        >
      </div>
      <label v-if="action.effect === 'throw'"
        >甩出方式<select
          :value="action.flight ?? 'spin'"
          @change="emit('edit', (m) => (m.flight = current($event) as Motion['flight']))"
        >
          <option v-for="(name, key) in flightTypes" :value="key" :key="key">{{ name }}</option>
        </select></label
      >
      <label v-if="action.effect === 'enter' || action.effect === 'exit'"
        >画面边缘<select :value="side" @change="changeSide">
          <option v-for="(name, key) in directions" :value="key" :key="key">{{ name }}</option>
        </select></label
      >
      <label v-if="action.effect === 'snap' || action.effect === 'discard'"
        >落点对象<select :value="action.landing ?? ''" @change="land">
          <option value="">自由落点</option>
          <option v-for="o in landingOptions" :value="o.id" :key="o.id">
            {{ o.name || o.text || o.id }}
          </option>
        </select></label
      >
      <div class="grip-row">
        <div class="matrix" role="group" aria-label="抓取位置">
          <button
            v-for="(pair, index) in anchors"
            :key="index"
            :title="'抓取' + anchorNames[index]"
            :aria-pressed="index === selected"
            @click="grip(pair)"
          >
            <span />
          </button>
        </div>
        <label v-for="(n, i) in action.grip" :key="i"
          >抓点 {{ i ? 'Y' : 'X' }} %
          <input
            type="number"
            min="0"
            max="100"
            step="0.1"
            :value="Math.round(n * 1000) / 10"
            @change="percent(i, $event)"
          />
        </label>
      </div>
    </template>
  </div>
</template>
<style scoped>
.drag-controls {
  margin-top: 10px;
}
.drag-controls > .soft {
  margin-top: 6px;
}
.grip-row {
  display: grid;
  grid-template-columns: 60px repeat(2, minmax(0, 1fr));
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}
.matrix {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #14161a;
}
.matrix button {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  min-height: 0;
}
.matrix span {
  width: 5px;
  height: 5px;
  background: #757982;
  border-radius: 100%;
}
.matrix button:hover span,
.matrix button[aria-pressed='true'] span {
  background: var(--accent);
  box-shadow: 0 0 0 3px #62ebc333;
}
</style>
