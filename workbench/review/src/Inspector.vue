<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { Diamond, Lock, LockOpen, Plus, Trash2, X } from 'lucide-vue-next'
import { clone, moment, type Video } from './model'
import {
  defaults,
  findElement,
  labels,
  numberLabels,
  rename,
  rounded,
  setProperty,
  tagOffset,
  themes,
  type Property,
} from './elementEditing'
import MotionInspector from './MotionInspector.vue'

const p = defineProps<{
  video: Video
  time: number
  selected: string
  actionId: string
  autoKey: boolean
  drawPath: boolean
  fullPath: boolean
  comparePath?: boolean
  cursorOnly?: boolean
  busy: boolean
}>()
const emit = defineEmits<{
  change: [video: Video, selectId?: string]
  tip: [msg: string]
  action: [id: string]
  autoKey: [v: boolean]
  drawPath: [v: boolean]
  fullPath: [v: boolean]
  comparePath: [v: boolean]
  select: [id: string]
  addTag: []
}>()
const cursor = computed(() => p.video.cursor)
const pointer = computed(() => cursor.value?.id === p.selected)
const tag = computed(() => (cursor.value?.tag?.id === p.selected ? cursor.value.tag : undefined))
const source = computed(() => (p.cursorOnly ? undefined : findElement(p.video, p.selected)))
const target = computed(() => tag.value ?? (pointer.value ? cursor.value : source.value))
const at = computed(() => moment(p.video, p.time))
const el = computed(() =>
  source.value ? defaults(window.ReviewPlayer.sampleElement(source.value, at.value)) : undefined,
)
const offset = computed(() => tagOffset(p.video))
const linked = computed(() =>
  p.video.cursor?.motions?.some(
    (m) => m.from === p.selected || m.to === p.selected || m.origin === p.selected,
  ),
)
const dragged = computed(() =>
  p.video.cursor?.motions?.some(
    (m) => m.type === 'drag' && m.target === p.selected && (m.at ?? m.start) <= at.value,
  ),
)
const text = shallowRef('')
const written = computed(() => tag.value?.text ?? source.value?.text)
watch([written, () => p.selected], () => (text.value = written.value ?? ''), { immediate: true })
const numeric = computed(() =>
  (Object.keys(numberLabels) as (keyof typeof numberLabels)[]).filter((k) => {
    if (k === 'radius')
      return ['card', 'button'].includes(el.value?.type ?? '') || source.value?.radius != null
    if (k === 'size' || k === 'weight') return source.value?.text != null
    return true
  }),
)
const colors = computed(() =>
  (['color', 'fill'] as const).filter((k) =>
    k === 'color'
      ? source.value?.text != null
      : ['custom', 'card', 'button'].includes(el.value?.type ?? '') || source.value?.fill != null,
  ),
)
const tracks = computed(() =>
  Object.entries(source.value?.keyframes ?? {}).map(([key, values]) => ({ key: key as Property, values })),
)
const axes = ['X', 'Y'] as const
const title = computed(() =>
  pointer.value ? '鼠标指针' : tag.value ? '名牌' : source.value?.name || source.value?.text || p.selected,
)
const toggleLocked = computed(() => !!target.value?.locked)
const canLock = computed(() => !p.busy && !(tag.value && cursor.value?.locked))
const number = (e: Event) => (e.target as HTMLInputElement).valueAsNumber
const value = (e: Event) => (e.target as HTMLInputElement).value
const stamp = shallowRef(0)
function edit(change: (copy: Video) => void, id = p.selected) {
  if (p.busy) return
  try {
    const copy = clone(p.video)
    change(copy)
    if (copy.cursor) window.ReviewPlayer.motion(copy)
    if (JSON.stringify(copy) !== JSON.stringify(p.video)) emit('change', copy, id)
  } catch (e) {
    emit('tip', (e as Error).message)
  }
  stamp.value++
}
function lock() {
  edit((copy) => {
    const obj = pointer.value ? copy.cursor : tag.value ? copy.cursor!.tag : findElement(copy, p.selected)
    if (obj) obj.locked = !obj.locked
  })
}
function applyText() {
  if (text.value === written.value) return
  edit((v) => rename(v, p.selected, text.value))
  if (!text.value.trim()) text.value = written.value ?? ''
}
function property(key: Property, newValue: number | string, force = false) {
  edit((v) => setProperty(v, p.selected, key, newValue, at.value, p.autoKey || force))
}
function anchor(i: number, e: Event) {
  edit((v) => {
    const el = findElement(v, p.selected)!
    const n = number(e)
    if (!Number.isFinite(n) || n < 0 || n > 1) throw Error('锚点范围为 0 至 1')
    ;(el.anchor ??= [0.5, 0.5])[i] = n
  })
}
function updateTag(key: 'dx' | 'dy' | 'color' | 'start' | 'end', e: Event) {
  edit((v) => {
    const label = v.cursor!.tag!
    if (key === 'color') label.color = value(e)
    else {
      if (!Number.isFinite(number(e))) throw Error('请输入有效的数值')
      label[key] = number(e)
      if (
        (label.start ?? 0) < 0 ||
        (label.end ?? v.duration) > v.duration ||
        (label.start ?? 0) >= (label.end ?? v.duration)
      )
        throw Error('请检查名牌的显示区间')
    }
  })
}
function keyAction(key: Property, i: number, remove = false) {
  edit((v) => {
    const el = findElement(v, p.selected)!
    const list = el.keyframes![key]
    if (remove) {
      list.splice(i, 1)
      if (!list.length) delete el.keyframes![key]
      if (!Object.keys(el.keyframes!).length) delete el.keyframes
    } else list[i].fixed = !list[i].fixed
  })
}
function colorHex(s: string) {
  return s.length <= 5 ? '#' + [...s.slice(1, 4)].map((c) => c + c).join('') : s.slice(0, 7)
}
function cursorSize(e: Event) {
  edit((v) => {
    if (!(number(e) > 0)) throw Error('请输入大于 0 的指针尺寸')
    v.cursor!.size = number(e)
  })
}
</script>
<template>
  <div class="inspector" v-if="target">
    <div class="row">
      <strong class="name">{{ title }}</strong><span class="grow" />
      <button class="soft" :disabled="!canLock" @click="lock">
        <Lock v-if="toggleLocked" /><LockOpen v-else />{{ toggleLocked ? '解锁' : '锁定' }}
      </button>
    </div>
    <p v-if="toggleLocked">已锁定。可以查看或标注，解锁后可修改。</p>
    <fieldset :key="stamp" :disabled="busy || toggleLocked || !!(tag && cursor?.locked)">
      <form v-if="written != null" @submit.prevent="applyText">
        <label
          >{{ tag ? '名牌文字' : '文字' }}<input v-model="text" @keydown.esc.stop="text = written"
        /></label>
        <button class="wide soft" :disabled="written === text">应用到草稿</button>
      </form>
      <template v-if="el">
        <div class="rule-row">
          <b>属性</b><span class="grow" />
          <button :class="{ on: autoKey }" :aria-pressed="autoKey" @click="emit('autoKey', !autoKey)">
            <Diamond :fill="autoKey ? 'currentColor' : 'none'" />自动关键帧
          </button>
        </div>
        <div class="fields">
          <label v-for="k in numeric" :key="k"
            >{{ labels[k] }}
            <div class="field">
              <input
                :aria-label="labels[k]"
                type="number"
                :step="k === 'opacity' ? 0.05 : 1"
                :value="rounded(el[k])"
                :disabled="
                  !!((source?.mask && (k === 'w' || k === 'h')) || (dragged && (k === 'x' || k === 'y')))
                "
                @change="property(k, number($event))"
              />
              <button
                :title="'添加' + labels[k] + '关键帧'"
                :class="{ on: el.keyframes?.[k]?.length }"
                :disabled="
                  !!((source?.mask && (k === 'w' || k === 'h')) || (dragged && (k === 'x' || k === 'y')))
                "
                @click="property(k, el[k], true)"
              >
                <Diamond
                  :fill="
                    el.keyframes?.[k]?.some((f) => Math.abs(f.time - at) < 1e-8) ? 'currentColor' : 'none'
                  "
                />
              </button>
            </div>
          </label>
          <label v-for="k in colors" :key="k"
            >{{ labels[k] }}
            <div class="field">
              <input
                type="color"
                :aria-label="labels[k]"
                :value="colorHex(el[k])"
                @change="property(k, value($event))"
              />
              <button
                :title="'添加' + labels[k] + '关键帧'"
                :class="{ on: el.keyframes?.[k]?.length }"
                @click="property(k, el[k], true)"
              >
                <Diamond />
              </button>
            </div>
          </label>
          <label v-if="el.text"
            >对齐<select
              :value="el.align ?? (el.type === 'button' ? 'center' : 'left')"
              @change="edit((v) => (findElement(v, selected)!.align = value($event)))"
            >
              <option value="left">左对齐</option>
              <option value="center">居中</option>
              <option value="right">右对齐</option>
            </select></label
          >
        </div>
        <p v-if="dragged">当前位置由抓取动作控制，请调整动作手柄。</p>
        <p v-if="el.mask">视频含遮挡，宽高已固定。</p>
        <template v-if="linked || el.anchor || el.type === 'button'">
          <div class="rule-row">
            <b>点击锚点</b><span class="grow" /><small>{{ linked ? '跟随对象' : '相对位置' }}</small>
          </div>
          <div class="fields">
            <label v-for="(axis, i) in axes" :key="axis"
              >锚点 {{ axis }}
              <input
                type="number"
                min="0"
                max="1"
                step=".01"
                :value="el.anchor?.[i] ?? 0.5"
                @change="anchor(i, $event)"
              />
            </label>
          </div>
        </template>
        <details v-if="tracks.length" open>
          <summary>关键帧 · {{ rounded(at) }} 秒</summary>
          <template v-for="track in tracks" :key="track.key">
            <div class="row key" v-for="(f, i) in track.values" :key="f.time">
              <small>{{ labels[track.key] }}　{{ rounded(f.time) }} s</small><span class="grow" />
              <span>{{ typeof f.value === 'number' ? rounded(f.value) : f.value }}</span>
              <button
                :title="f.fixed ? '取消固定时刻' : '固定时刻'"
                :class="{ on: f.fixed }"
                @click="keyAction(track.key, i)"
              >
                <Lock v-if="f.fixed" /><LockOpen v-else />
              </button>
              <button title="删除关键帧" @click="keyAction(track.key, i, true)"><X /></button>
            </div>
          </template>
        </details>
      </template>
      <template v-else-if="tag && cursor">
        <div class="fields">
          <label
            >水平偏移<input type="number" :value="rounded(offset.dx)" @change="updateTag('dx', $event)"
          /></label>
          <label
            >垂直偏移<input type="number" :value="rounded(offset.dy)" @change="updateTag('dy', $event)"
          /></label>
          <label
            >开始（秒）<input
              type="number"
              step=".01"
              :value="tag.start ?? 0"
              @change="updateTag('start', $event)"
          /></label>
          <label
            >结束（秒）<input
              type="number"
              step=".01"
              :value="tag.end ?? video.duration"
              @change="updateTag('end', $event)"
          /></label>
          <label
            >颜色<input
              type="color"
              :value="colorHex(tag.color ?? '#2f81f7')"
              @change="updateTag('color', $event)"
          /></label>
        </div>
        <button
          class="wide soft"
          @click="
            edit((v) => {
              delete v.cursor!.tag
            }, cursor.id)
          "
        >
          <Trash2 />删除名牌
        </button>
      </template>
      <template v-else-if="pointer && cursor">
        <div class="fields">
          <label
            >样式<select
              :value="cursor.theme ?? 'yangbuyiya'"
              @change="edit((v) => (v.cursor!.theme = value($event)))"
            >
              <option v-for="(name, key) in themes" :key="key" :value="key">{{ name }}</option>
            </select></label
          >
          <label
            >大小<input
              type="number"
              :value="cursor.size ?? video.height * 0.075"
              min="1"
              @change="cursorSize"
          /></label>
        </div>
        <div class="row">
          <button class="soft" v-if="!cursor.tag" @click="emit('addTag')"><Plus />名牌</button>
          <button class="soft" v-else @click="emit('select', cursor.tag.id)">编辑名牌</button>
          <button
            :class="{ on: cursor.ripple !== false }"
            @click="edit((v) => (v.cursor!.ripple = v.cursor!.ripple === false))"
          >
            点击波纹
          </button>
        </div>
      </template>
    </fieldset>
    <MotionInspector
      v-if="pointer"
      :video="video"
      :time="at"
      :action-id="actionId"
      :busy="busy"
      :draw-path="drawPath"
      :full-path="fullPath"
      :compare-path="comparePath"
      :cursor-only="cursorOnly"
      @tip="emit('tip', $event)"
      @action="emit('action', $event)"
      @change="emit('change', $event, selected)"
      @draw-path="emit('drawPath', $event)"
      @full-path="emit('fullPath', $event)"
      @compare-path="emit('comparePath', $event)"
    />
  </div>
</template>
<style scoped>
.inspector {
  font-size: 13px;
}
.name {
  font-size: 15px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.inspector :deep(fieldset) {
  min-width: 0;
  margin: 0;
  border: 0;
  padding: 0;
}
.inspector :deep(fieldset:disabled) {
  opacity: 0.65;
}
.inspector :deep(button) {
  padding: 6px 8px;
  gap: 4px;
  font-size: 12px;
}
.inspector :deep(label) {
  font-size: 12px;
  margin: 0;
  min-width: 0;
}
.inspector :deep(input),
.inspector :deep(select) {
  margin: 4px 0 0;
  padding: 6px 8px;
  min-width: 0;
  height: 32px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.inspector :deep(input[type='color']) {
  padding: 2px;
}
.inspector :deep(.fields) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 10px 0;
}
.inspector :deep(.rule-row) {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 14px 0 10px;
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.inspector :deep(details) {
  margin-top: 14px;
}
.inspector :deep(summary) {
  cursor: pointer;
  font-size: 12px;
  color: #b9bcc5;
}
.field {
  position: relative;
}
.field input {
  padding-right: 24px;
}
.field input[type='color'] {
  padding-right: 26px;
}
.field button {
  position: absolute;
  top: 1px;
  right: 1px;
  padding: 7px 4px;
}
.field svg,
.key svg {
  width: 13px;
  height: 13px;
}
.key {
  font-size: 12px;
  gap: 2px;
  margin-top: 5px;
}
.key button {
  padding: 5px;
}
.inspector form {
  margin-top: 10px;
}
.inspector input[type='number'] {
  appearance: textfield;
}
.inspector input::-webkit-inner-spin-button {
  appearance: none;
}
</style>
