<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { Lock, LockOpen, Pencil, Plus, X } from 'lucide-vue-next'
import { clone, clock, type Video, type Motion } from './model'
import { rounded } from './elementEditing'
import DragControls from './DragControls.vue'
import GesturePicker from './GesturePicker.vue'
import { movement } from './events'
import { canBind } from './dragEditing'
import { leafIds, sceneFor, lockedTarget } from './groupEditing'
import {
  currentMotion,
  getMotion,
  samplePath,
  editVia,
  ends,
  viaPoint,
  viaTime,
  normal,
  preset,
  setEndpoint,
  addPoint,
  type End,
} from './pathEditing'

const p = defineProps<{
  video: Video
  time: number
  actionId: string
  busy: boolean
  drawPath: boolean
  fullPath: boolean
  comparePath?: boolean
  cursorOnly?: boolean
  studio?: boolean
}>()
const emit = defineEmits<{
  change: [video: Video]
  tip: [msg: string]
  action: [id: string]
  drawPath: [v: boolean]
  fullPath: [v: boolean]
  comparePath: [v: boolean]
}>()
const m = computed(() => currentMotion(p.video, p.time, p.actionId))
const drag = computed(() => m.value?.type === 'drag')
const protectedObject = computed(() => drag.value && lockedTarget(p.video, m.value?.target))
const rows = computed(() =>
  (m.value?.via ?? []).map((v) => ({
    ...viaPoint(v),
    time: viaTime(m.value, v),
    fixed: !Array.isArray(v) && v.fixed,
  })),
)
const span = computed(() => m.value && window.ReviewPlayer.motionRange(m.value))
const mode = computed(() =>
  rows.value.length ? 'route' : m.value?.path === 's' ? 's' : m.value?.arc === 0 ? 'line' : 'arc',
)
const options = { line: '直线', arc: '弧线', s: 'S 形', route: '自定义' }
const names = { origin: '中心', from: '起点', to: '终点' }
const parameters = {
  duration: '每程秒数',
  arc: '弧度',
  tilt: '倾角',
  swing: '摆动',
  settle: '回弹',
  span: '跨度',
}
const defaults = { duration: 1, arc: -0.09, tilt: 30, swing: 0.33, settle: 0.075, span: 220 }
const fields = computed(() =>
  (Object.keys(parameters) as (keyof typeof parameters)[]).filter((k) =>
    drag.value ? k !== 'span' : k === 'span',
  ),
)
const stamp = shallowRef(0)
const value = (e: Event) => (e.target as HTMLInputElement).value
const number = (e: Event) => (e.target as HTMLInputElement).valueAsNumber
const elements = computed(() => p.video.scenes.flatMap((s) => s.elements))
const availableEnds = computed(() =>
  m.value ? ends(m.value).filter((k) => !m.value?.grip || (k === 'to' && m.value.effect !== 'exit')) : [],
)
const availableElements = computed(() => {
  const target = m.value?.target
  const scene = target ? sceneFor(p.video, target) : undefined
  if (!target || !scene) return elements.value
  const ids = new Set(leafIds(scene, target))
  return elements.value.filter((e) => !ids.has(e.id))
})
const hasShape = computed(() => rows.value.length || m.value?.bends?.length)
function confirmation() {
  if (rows.value.some((r) => r.fixed)) {
    emit('tip', '请先解除固定途经点，再替换路径')
    return false
  }
  return (
    !hasShape.value || window.confirm('将替换本段途经点、到达时间和拉线偏移，保留起终点和总时长。继续吗？')
  )
}
function edit(change: (m: Motion, v: Video) => void) {
  if (!m.value || p.busy || p.video.cursor?.locked || protectedObject.value) return
  const copy = clone(p.video)
  const action = getMotion(copy, m.value.id)!
  try {
    change(action, copy)
    window.ReviewPlayer.motion(copy)
    if (JSON.stringify(p.video) !== JSON.stringify(copy)) emit('change', copy)
  } catch (e) {
    emit('tip', (e as Error).message)
  }
  stamp.value++
}
function setMode(key: keyof typeof options) {
  if (key === mode.value && !m.value?.bends?.length) return
  if (key === 'route') return append()
  if (confirmation()) edit((m) => preset(m, key))
}
function draw() {
  if (p.drawPath || confirmation()) emit('drawPath', !p.drawPath)
}
function append() {
  edit((m, v) => addPoint(m, samplePath(v, m)))
}
function point(i: number, key: 'x' | 'y' | 'time', e: Event) {
  edit((m) => {
    const row = { ...rows.value[i] }
    if (key === 'time' && !value(e) && !(e.target as HTMLInputElement).validity.badInput) {
      if (row.fixed) throw Error('取消固定后才可自动分配时间')
      row.time = undefined
    } else {
      const n = number(e)
      if (!Number.isFinite(n)) throw Error('请填写有效数值')
      if (key === 'time') row.time = n
      else row[key] = n
    }
    editVia(m, i, row, row.time)
  })
}
function fixed(i: number) {
  edit((m) => {
    const { x, y, time, fixed } = rows.value[i]
    const old = m.via![i]
    m.via![i] = { ...(Array.isArray(old) ? {} : old), x, y, at: time, fixed: !fixed }
  })
}
function remove(i: number) {
  edit((m) => {
    m.via!.splice(i, 1)
    if (!m.via!.length) delete m.via
  })
}
function parameter(key: keyof typeof parameters, e: Event) {
  edit((m) => {
    if (!Number.isFinite(number(e))) throw Error('请输入有效的动作参数')
    m[key] = number(e)
  })
}
function binding(key: End, e: Event) {
  edit((m, v) => {
    const id = value(e)
    const t = key === 'to' ? span.value!.end : span.value!.start
    const { x, y } = window.ReviewPlayer.path(v, m)(t)
    setEndpoint(v, m, key, id || [x, y], true)
  })
}
function pin(index: number, e: Event) {
  edit((m) => {
    if (!Number.isFinite(number(e))) throw Error('请填写有效的抓取偏移')
    ;(m.pin ??= [0, -80])[index] = number(e)
  })
}
function clickTarget(i: number, e: Event) {
  edit((_m, v) => {
    v.cursor!.clicks![i].target = value(e) || null
  })
}
function chooseMotion(e: Event) {
  emit('drawPath', false)
  emit('action', value(e))
}
</script>
<template>
  <div v-if="m && span" class="motion">
    <div class="rule-row">
      <b>{{ drag ? (m.grip ? '拖拽动作' : '惯性拖拽') : normal(m) ? '运动轨迹' : '八字盘旋' }}</b>
      <span class="grow" /><small>{{ rounded(span.start) }} – {{ rounded(span.end) }} s</small>
      <button
        :disabled="busy || video.cursor?.locked || protectedObject"
        :title="m.locked ? '解锁动作' : '锁定动作'"
        @click="edit((a) => (a.locked = !a.locked))"
      >
        <Lock v-if="m.locked" /><LockOpen v-else />
      </button>
    </div>
    <label
      >当前动作
      <select :value="m.id" @change="chooseMotion">
        <option v-for="a in video.cursor?.motions" :key="a.id" :value="a.id">
          {{ studio ? clock(a.at ?? a.start, video.fps) + ' · ' + movement(video, a) : a.id }}
        </option>
      </select>
    </label>
    <div class="row switches">
      <button :class="{ on: fullPath }" :aria-pressed="fullPath" @click="emit('fullPath', !fullPath)">
        完整路径
      </button>
      <button
        :class="{ on: comparePath }"
        :aria-pressed="!!comparePath"
        @click="emit('comparePath', !comparePath)"
      >
        对比原轨迹
      </button>
    </div>
    <small v-if="comparePath">灰色虚线表示上次正式保存的轨迹</small>
    <p v-if="protectedObject">拖拽对象已锁定，请先解锁组合及成员。</p>
    <fieldset :key="stamp" :disabled="busy || m.locked || video.cursor?.locked || protectedObject">
      <GesturePicker
        v-if="studio"
        action
        :selected="m.gesture"
        :theme="video.cursor?.theme"
        :fallback="video.cursor?.gesture ?? (m.grip ? 'auto' : 'classic')"
        @change="
          (gesture) =>
            edit((a) => {
              if (gesture) a.gesture = gesture
              else delete a.gesture
            })
        "
      />
      <DragControls v-if="studio && drag && !cursorOnly" :video="video" :action="m" @edit="edit" />
      <template v-if="normal(m)">
        <div class="modes">
          <button
            v-for="(name, key) in options"
            :key="key"
            :class="{ on: mode === key }"
            :aria-pressed="mode === key"
            @click="setMode(key)"
          >
            {{ name }}
          </button>
        </div>
        <div class="row">
          <button class="soft" @click="append"><Plus />途经点</button>
          <button class="soft" :class="{ on: drawPath }" :aria-pressed="drawPath" @click="draw">
            <Pencil />{{ drawPath ? '取消手绘' : '手绘' }}
          </button>
        </div>
        <p>拖动轨迹局部避让，双击轨迹加点。交叉时按播放头选中橙色分支。</p>
        <div class="fields">
          <label v-if="mode !== 'route'"
            >弧度<input type="number" step=".01" :value="m.arc ?? 0.16" @change="parameter('arc', $event)"
          /></label>
          <label
            >速度曲线
            <select
              :value="m.curve ?? ''"
              @change="
                edit((a) => {
                  if (value($event)) a.curve = value($event)
                  else delete a.curve
                })
              "
            >
              <option value="">自动</option>
              <option value="approach">靠近</option>
              <option value="strike">指向</option>
              <option value="exit">离开</option>
            </select>
          </label>
        </div>
        <button
          v-if="m.bends?.length"
          class="inline"
          @click="
            edit((a) => {
              delete a.bends
            })
          "
        >
          清除拉线偏移（{{ m.bends.length }}）
        </button>
      </template>
      <template v-else>
        <p v-if="m.grip && m.effect === 'enter'">拖动「放」改变入场落点。</p>
        <p v-else-if="m.grip && m.effect === 'exit'">拖动「抓」调整抓取位置，选择画面边缘改变离场方向。</p>
        <p v-else-if="m.grip">
          拖动「抓」和「放」调整抓放位置，{{
            m.via?.length ? '编号点可改变途经位置' : '拖动轨迹中段改变弧度'
          }}。
        </p>
        <p v-else>
          {{
            drag
              ? '拖动编号点调整换向位置，紫色手柄调整抓取偏移。'
              : '拖动中心改变盘旋位置，紫色手柄调整跨度。'
          }}
        </p>
        <div class="fields">
          <label v-for="key in fields" :key="key"
            >{{ parameters[key] }}
            <input
              type="number"
              step=".01"
              :value="rounded(m[key] ?? (key === 'arc' && m.physics === 'rigid' ? 0 : defaults[key]))"
              @change="parameter(key, $event)"
            />
          </label>
          <template v-if="drag && !m.grip">
            <label v-for="(axis, i) in ['X', 'Y']" :key="axis"
              >抓取偏移 {{ axis
              }}<input type="number" :value="m.pin?.[i] ?? (i ? -80 : 0)" @change="pin(i, $event)"
            /></label>
          </template>
        </div>
      </template>
      <details v-if="studio && !cursorOnly && canBind(video, m)">
        <summary>将本段移动改为拖拽</summary>
        <p>保留时长和终点，从选中对象起拖。</p>
        <DragControls :video="video" :action="m" @edit="edit" />
      </details>
      <template v-if="rows.length">
        <div class="via">
          <small>#</small><small>X</small><small>Y</small><small>{{ drag ? '停留秒' : '到达秒' }}</small>
        </div>
        <div class="via" v-for="(row, i) in rows" :key="i">
          <small>{{ i + 1 }}</small>
          <input
            type="number"
            step="1"
            :aria-label="'途经点 ' + (i + 1) + ' X'"
            :value="rounded(row.x)"
            @change="point(i, 'x', $event)"
          />
          <input
            type="number"
            step="1"
            :aria-label="'途经点 ' + (i + 1) + ' Y'"
            :value="rounded(row.y)"
            @change="point(i, 'y', $event)"
          />
          <input
            type="number"
            step=".01"
            :placeholder="drag ? '0' : '自动'"
            :aria-label="'途经点 ' + (i + 1) + (drag ? ' 停留秒数' : ' 到达秒数')"
            :value="row.time ?? ''"
            :disabled="row.fixed"
            @change="point(i, 'time', $event)"
          />
          <button
            v-if="!drag"
            :title="row.fixed ? '取消固定时刻' : '固定时刻'"
            :disabled="row.time == null"
            :class="{ on: row.fixed }"
            @click="fixed(i)"
          >
            <Lock v-if="row.fixed" /><LockOpen v-else />
          </button>
          <button :title="'移除途经点 ' + (i + 1)" :disabled="row.fixed" @click="remove(i)"><X /></button>
        </div>
        <small>{{ drag ? '停留秒数不计入每一程的运动时长。' : '时间相对本段起点，留空自动分配。' }}</small>
      </template>
      <div v-if="!cursorOnly && availableEnds.length" class="rule-row">
        <b>绑定</b><span class="grow" /><small v-if="!m.grip">共享端点同步调整</small>
      </div>
      <div v-if="!cursorOnly && availableEnds.length" class="fields">
        <label v-for="key in availableEnds" :key="key"
          >{{ names[key] }}
          <select :value="typeof m[key] === 'string' ? m[key] : ''" @change="binding(key, $event)">
            <option value="">{{ typeof m[key] === 'string' ? '解除绑定' : '自由位置' }}</option>
            <option v-for="el in key === 'to' ? availableElements : elements" :key="el.id" :value="el.id">
              {{ el.name || el.text || el.id }}
            </option>
          </select>
        </label>
      </div>
    </fieldset>
    <details v-if="!cursorOnly && video.cursor?.clicks?.length">
      <summary>点击目标 · {{ video.cursor.clicks.length }}</summary>
      <fieldset :disabled="busy || video.cursor.locked">
        <label v-for="(click, i) in video.cursor.clicks" :key="click.id" class="click-label"
          >点击 {{ rounded(click.at) }} s
          <select :disabled="click.locked" :value="click.target ?? ''" @change="clickTarget(i, $event)">
            <option value="">{{ click.target ? '解除绑定' : '自由位置' }}</option>
            <option v-for="el in elements" :key="el.id" :value="el.id">
              {{ el.name || el.text || el.id }}
            </option>
          </select>
        </label>
        <small>解除点击绑定后保留指针按压和波纹，目标不再响应。</small>
      </fieldset>
    </details>
  </div>
</template>
<style scoped>
.motion .switches {
  gap: 2px;
  margin: 8px 0;
}
.motion .modes {
  display: flex;
  background: #111215;
  border-radius: 8px;
  padding: 3px;
  gap: 1px;
  margin: 10px 0;
}
.motion .modes button {
  padding: 6px 2px;
  flex: 1;
}
.motion .via {
  display: grid;
  grid-template-columns: 14px 1fr 1fr 1.1fr 20px 20px;
  align-items: center;
  gap: 3px;
  margin: 5px 0;
}
.motion .via button {
  padding: 3px;
}
.motion .via svg {
  width: 14px;
  height: 14px;
}
.motion .via input {
  appearance: textfield;
  margin: 0;
  padding: 4px;
  font-size: 12px;
}
.motion .via input::-webkit-inner-spin-button {
  appearance: none;
}
.motion .click-label {
  margin: 9px 0;
}
</style>
