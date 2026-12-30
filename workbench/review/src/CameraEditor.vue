<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  DiamondPlus,
  DiamondMinus,
  LockKeyhole,
  MoveHorizontal,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-vue-next'
import { clock, sceneAt, type Video, type Span } from './model'
import { cameraFrame, cameraKey, cameraKeys, cameraPreset, centered, projected, type Preset } from './camera'

const p = defineProps<{ video: Video; time: number; busy: boolean }>()
const emit = defineEmits<{
  change: [video: Video, preview?: Span]
  seek: [t: number]
  play: [start: number, end: number]
  tip: [message: string]
}>()
const scene = computed(() => sceneAt(p.video, p.time))
const keys = computed(() =>
  scene.value
    ? cameraKeys(scene.value).map((k) => ({ ...k, seek: cameraFrame(scene.value!, p.video.fps, k.time) }))
    : [],
)
const fixed = computed(() => keys.value.some((k) => k.fixed))
const selected = ref<number>()
watch(
  () => scene.value?.id,
  () => (selected.value = undefined),
)
const current = computed(
  () =>
    keys.value.find((k) => k.time === selected.value && k.seek === p.time) ??
    keys.value.find((k) => k.seek === p.time),
)
const prev = computed(() => keys.value.filter((k) => k.time < (current.value?.time ?? p.time)).at(-1))
const next = computed(() => keys.value.find((k) => k.time > (current.value?.time ?? p.time)))
const pose = computed(() =>
  centered(p.video, window.ReviewPlayer.cameraAt(scene.value!, current.value?.time ?? p.time)),
)
const presets = {
  push: { label: '推近', icon: ZoomIn },
  pull: { label: '拉远', icon: ZoomOut },
  pan: { label: '平移', icon: MoveHorizontal },
  reset: { label: '复原', icon: RotateCcw },
}
function preset(kind: Preset) {
  const s = scene.value!
  try {
    const video = cameraPreset(p.video, s, kind)
    selected.value = undefined
    emit('change', video, kind === 'reset' ? undefined : [cameraFrame(s, p.video.fps, s.start), s.end])
  } catch (err) {
    emit('tip', (err as Error).message)
  }
}
function seekKey(key?: { time: number; seek: number }) {
  if (!key) return
  selected.value = key.time
  emit('seek', key.seek)
}
function write(value: typeof pose.value | null) {
  try {
    const s = scene.value!
    const t = current.value?.time ?? cameraFrame(s, p.video.fps, p.time)
    emit('change', cameraKey(p.video, s, t, value && projected(p.video, value)))
  } catch (err) {
    emit('tip', (err as Error).message)
  }
}
const labels = { zoom: '缩放 %', x: '水平 px', y: '垂直 px' }
function display(k: keyof typeof labels) {
  return Number((pose.value[k] * (k === 'zoom' ? 100 : 1)).toFixed(2))
}
function edit(e: Event, k: keyof typeof labels) {
  const input = e.target as HTMLInputElement
  const n = input.valueAsNumber
  input.value = String(display(k))
  if (!Number.isFinite(n) || n === display(k)) return
  if (k === 'zoom' && (n < 1 || n > 1000)) return emit('tip', '缩放范围为 1% 到 1000%')
  write({ ...pose.value, [k]: k === 'zoom' ? n / 100 : n })
}
function go(id: string) {
  const s = p.video.scenes.find((s) => s.id === id)
  if (s) emit('seek', cameraFrame(s, p.video.fps, s.start))
}
</script>

<template>
  <div class="camera-editor">
    <div class="row">
      <small>当前分镜</small><span class="grow" /><time>{{ clock(time, video.fps) }}</time>
    </div>
    <select
      aria-label="运镜分镜"
      :value="scene?.id ?? ''"
      :disabled="busy"
      @change="go(($event.target as HTMLSelectElement).value)"
    >
      <option v-if="!scene" value="" disabled>选择一个分镜</option>
      <option v-for="s in video.scenes" :key="s.id" :value="s.id">{{ s.name || s.id }}</option>
    </select>
    <template v-if="scene">
      <div class="presets">
        <button
          v-for="({ label, icon }, kind) in presets"
          :key="kind"
          :data-camera="kind"
          :disabled="busy || fixed || (kind === 'reset' && !scene.camera)"
          @click="preset(kind)"
        >
          <component :is="icon" />{{ label }}
        </button>
      </div>
      <small v-if="fixed" class="warning">含固定关键帧，可单独调整其他帧。</small>
      <small v-else>预设会替换本分镜的运镜，保留原有点击。</small>
      <button
        class="wide accent preview-camera"
        :disabled="busy"
        @click="emit('play', cameraFrame(scene, video.fps, scene.start), scene.end)"
      >
        <Play />预览本镜
      </button>
      <details>
        <summary>
          自定义运镜 <span>{{ keys.length }} 个关键帧</span>
        </summary>
        <div class="row navigator">
          <button title="上一个运镜关键帧" :disabled="!prev || busy" @click="seekKey(prev)">
            <ChevronLeft />
          </button>
          <button
            :disabled="busy || current?.fixed"
            class="grow toggle-key"
            @click="write(current ? null : pose)"
          >
            <template v-if="current?.fixed"><LockKeyhole />已固定</template>
            <template v-else-if="current"><DiamondMinus />删除关键帧</template>
            <template v-else><DiamondPlus />添加关键帧</template>
          </button>
          <button title="下一个运镜关键帧" :disabled="!next || busy" @click="seekKey(next)">
            <ChevronRight />
          </button>
        </div>
        <div class="fields">
          <label v-for="(name, field) in labels" :key="field"
            >{{ name }}
            <input
              type="number"
              :aria-label="name"
              step="1"
              :value="display(field)"
              :disabled="busy || current?.fixed"
              @change="edit($event, field)"
            />
          </label>
        </div>
        <small>偏移以画面中心为原点。改动会写入当前帧，点击橙色曲线可定位。</small>
      </details>
    </template>
  </div>
</template>

<style scoped>
.camera-editor {
  font-size: 13px;
}
.camera-editor small {
  color: #a8b2b7;
  font-size: 12px;
}
.camera-editor .warning {
  color: #ffc08a;
}
.camera-editor time {
  font:
    12px Consolas,
    monospace;
  color: var(--accent);
}
.camera-editor select,
.fields input {
  background: var(--dim);
  border: 1px solid #393c42;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  padding: 8px 6px;
  border-radius: 6px;
  margin-top: 6px;
}
@media (max-height: 760px) {
  .camera-editor select {
    padding: 5px;
  }
  .presets,
  .fields,
  .preview-camera {
    margin: 8px 0;
  }
  .presets button {
    padding: 6px 3px;
    gap: 3px;
  }
  .camera-editor details {
    padding-top: 7px;
  }
  .navigator {
    margin-top: 6px;
  }
}
.presets,
.fields {
  display: grid;
  gap: 6px;
}
.presets {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 15px 0 9px;
}
.presets button,
.navigator button {
  padding: 7px 4px;
  border: 1px solid #393c42;
  background: #ffffff04;
  font-size: 12px;
}
.presets button {
  flex-direction: column;
  gap: 6px;
  padding: 12px 4px;
}
.presets button svg,
.toggle-key svg {
  color: var(--accent);
}
.presets button:hover:not(:disabled),
.navigator button:hover:not(:disabled) {
  border-color: var(--accent);
}
.preview-camera {
  margin: 16px 0;
}
.camera-editor details {
  border-top: 1px solid var(--line);
  padding-top: 13px;
}
.camera-editor summary {
  cursor: pointer;
  user-select: none;
}
.camera-editor summary span {
  float: right;
  font-size: 12px;
  color: #adb5bf;
}
.navigator {
  margin-top: 11px;
}
.fields {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 14px 0;
}
.fields label {
  font-size: 12px;
  color: #adb5bf;
}
.fields input {
  font:
    13px Consolas,
    monospace;
  color: white;
  padding: 6px 3px 6px 6px;
}
</style>
