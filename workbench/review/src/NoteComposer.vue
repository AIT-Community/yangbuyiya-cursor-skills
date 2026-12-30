<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Image, X, MessageSquarePlus, GripHorizontal } from 'lucide-vue-next'
import { anchorAt, clock, markedBox, type Box, type Images, type Video, type Span } from './model'
import { frameCapture } from './videoFrames'

const p = defineProps<{
  video: Video
  images: Images
  time: number
  box?: Box
  range?: Span
  element: string
  action: string
  name: string
  previous?: string
  follow: boolean
  busy: boolean
}>()
const emit = defineEmits<{
  cancel: []
  save: []
  preview: [src: string]
  clear: [kind: 'action' | 'element' | 'rect' | 'range']
}>()
const prompt = defineModel<string>({ required: true })
const input = ref<HTMLTextAreaElement>()
const pane = ref<HTMLElement>()
const frame = ref(''),
  failed = ref(false)
const focusBox = computed(() => p.box || (p.element ? markedBox(p.video, p.time, p.element) : undefined))
const position = ref<{ left: string; top: string }>()
function place() {
  const board = document.querySelector('.desk .frame')?.getBoundingClientRect()
  const deck = document.querySelector('.desk')?.getBoundingClientRect()
  const el = pane.value
  if (!board || !deck || !el) return
  const { width: w, height: h } = el.getBoundingClientRect()
  if (drag) return
  const bounds = focusBox.value
  const margin = 10
  const limit = deck.bottom - h - margin
  const anchor = bounds
    ? {
        x: board.left + (board.width * (bounds.x + bounds.w / 2)) / p.video.width,
        left: board.left + (board.width * bounds.x) / p.video.width,
        right: board.left + (board.width * (bounds.x + bounds.w)) / p.video.width,
        top: board.top + (board.height * bounds.y) / p.video.height,
        bottom: board.top + (board.height * (bounds.y + bounds.h)) / p.video.height,
      }
    : undefined
  // Prefer the empty space above / below a selected object. Without a target
  // leave the middle of the board available for a marquee or a point.
  let x = anchor ? anchor.x - w / 2 : deck.left + (deck.width - w) / 2
  let y = limit
  if (anchor) {
    if (anchor.bottom + 16 <= limit) y = anchor.bottom + 16
    else if (anchor.top - h - 16 >= deck.top) y = anchor.top - h - 16
    else if (anchor.left > deck.left + w + margin) {
      x = anchor.left - w - margin
      y = (anchor.top + anchor.bottom - h) / 2
    } else if (anchor.right + w + margin < deck.right) {
      x = anchor.right + margin
      y = (anchor.top + anchor.bottom - h) / 2
    } else if ((anchor.top + anchor.bottom) / 2 > board.top + board.height * 0.55) y = deck.top + margin
  } else if (board.top - h - margin >= deck.top) y = board.top - h - margin
  if (deck.width < w + 2 * margin) x = (innerWidth - w) / 2
  else x = Math.min(deck.right - w - margin, Math.max(deck.left + margin, x))
  position.value = {
    left: Math.max(5, x) + 'px',
    top: Math.max(deck.top, Math.min(y, innerHeight - h - 5)) + 'px',
  }
}
let drag: { x: number; y: number; id: number } | undefined
function down(e: PointerEvent) {
  if (e.button !== 0 || !pane.value) return
  const r = pane.value.getBoundingClientRect()
  drag = { x: e.clientX - r.x, y: e.clientY - r.y, id: e.pointerId }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId || !pane.value) return
  const r = pane.value.getBoundingClientRect()
  position.value = {
    left: Math.min(Math.max(5, e.clientX - drag.x), innerWidth - 5 - r.width) + 'px',
    top: Math.min(Math.max(5, e.clientY - drag.y), innerHeight - 5 - r.height) + 'px',
  }
}
function end() {
  drag = undefined
}
const observer = new ResizeObserver(place)
onMounted(() => {
  if (pane.value) observer.observe(pane.value)
  const stage = document.querySelector('.desk')
  if (stage) observer.observe(stage)
  window.addEventListener('resize', place)
  place()
})
onBeforeUnmount(() => {
  observer.disconnect()
  window.removeEventListener('resize', place)
})
watch(
  () => [p.element, p.box, p.range, p.action],
  async () => {
    await nextTick()
    place()
    input.value?.focus({ preventScroll: true })
  },
  { immediate: true },
)
watch(
  () => [p.video, p.time, p.element, p.box, p.images],
  (_, __, cleanup) => {
    frame.value = ''
    failed.value = false
    let stale = false
    const id = setTimeout(async () => {
      try {
        const a = anchorAt(p.video, p.time, p.element || undefined, p.box, p.range, p.action || undefined)
        const { annotated } = await frameCapture(p.video, a, p.images)
        if (!stale) frame.value = annotated
      } catch {
        if (!stale) failed.value = true
      }
    }, 90)
    cleanup(() => {
      stale = true
      clearTimeout(id)
    })
    void nextTick(place)
  },
  { immediate: true },
)
</script>

<template>
  <aside ref="pane" class="right composer-pane" :style="position">
    <form class="composer" @submit.prevent="emit('save')">
      <div class="thumbs">
        <button v-if="frame" class="thumb" type="button" title="放大本帧" @click="emit('preview', frame)">
          <img :src="frame" alt="当前画面" />
        </button>
        <Image v-else />
        <button v-if="previous" type="button" class="old" @click="emit('preview', previous)">
          原参考画面
        </button>
      </div>
      <div class="write">
        <div class="row">
          <span
            class="handle"
            title="拖动标注窗口"
            @pointerdown.prevent="down"
            @pointermove="move"
            @lostpointercapture="end"
            @pointercancel="end"
            @pointerup="end"
            ><GripHorizontal
          /></span>
          <time>{{ clock(time, video.fps) }}</time>
          <small>{{
            follow ? '追加意见' : failed ? '请核对画面素材' : frame ? '已附当前帧' : '正在取帧…'
          }}</small>
          <span class="grow" />
          <button type="button" title="取消" :disabled="busy" @click="emit('cancel')"><X /></button>
        </div>
        <div v-if="element || action || box || range" class="tags">
          <button v-if="element" type="button" @click="emit('clear', 'element')">
            <span>{{ name }}</span> <X />
          </button>
          <button v-if="action" type="button" @click="emit('clear', 'action')">
            <span>{{ action }}</span> <X />
          </button>
          <button v-if="box" type="button" @click="emit('clear', 'rect')">
            区域 {{ Math.round(box.w) }} × {{ Math.round(box.h) }} <X />
          </button>
          <button v-if="range" type="button" @click="emit('clear', 'range')">
            {{ range[0].toFixed(2) }} – {{ range[1].toFixed(2) }}s <X />
          </button>
        </div>
        <textarea
          ref="input"
          v-model="prompt"
          :disabled="busy"
          rows="2"
          :placeholder="element || box || range ? '希望 Codex 怎么改？' : '直接写意见，或先点选、框选画面'"
          @keydown.ctrl.enter.prevent="emit('save')"
          @keydown.meta.enter.prevent="emit('save')"
        />
        <div class="row">
          <small>Ctrl + Enter</small><span class="grow" />
          <button class="accent" :disabled="busy || !prompt.trim()"><MessageSquarePlus />保存标注</button>
        </div>
      </div>
    </form>
  </aside>
</template>
<style scoped>
.right.composer-pane {
  position: fixed;
  inset: auto;
  width: min(454px, 95vw);
  z-index: 6;
  max-height: min(320px, 50vh);
  background: #2a2c35f7;
  border: 1px solid #50535e;
  border-radius: 14px;
  box-shadow: 0 14px 44px #0006;
  backdrop-filter: blur(18px);
  overflow: auto;
}
.composer {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 14px 12px;
  overflow: auto;
}
.thumbs {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 25%;
  flex: none;
}
.thumb {
  padding: 0;
  width: 100%;
}
.thumb img {
  width: 100%;
  max-height: 128px;
  object-fit: contain;
  border-radius: 5px;
}
.old {
  padding: 3px 4px;
  color: var(--accent);
  font-size: 12px;
}
.write {
  min-width: 0;
  flex: 1;
}
.handle {
  cursor: grab;
  color: var(--muted);
  touch-action: none;
  user-select: none;
}
.handle:active {
  cursor: grabbing;
}
time {
  font:
    600 13px Consolas,
    monospace;
  color: var(--accent);
}
.row {
  gap: 12px;
}
.row small {
  font-size: 11px;
}
.row button {
  padding: 5px;
}
.row .accent {
  padding: 6px 14px;
  font-size: 13px;
}
.tags {
  margin: 3px 0 0;
  gap: 3px;
}
.tags button {
  max-width: 100%;
  padding: 2px 6px;
  background: #383b46;
  gap: 2px;
}
.tags span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.tags svg {
  width: 13px;
  height: 13px;
}
textarea {
  background: #202128;
  min-height: 48px;
  max-height: 104px;
  resize: vertical;
  margin: 7px 0;
  font-size: 14px;
  display: block;
}
textarea:focus {
  outline: none;
  border-color: var(--accent);
}
@media (max-width: 520px), (max-height: 610px) {
  .composer {
    padding: 6px 10px 8px;
    gap: 8px;
  }
  .row {
    gap: 6px;
  }
  .thumbs {
    width: 18%;
  }
  .row .accent {
    padding: 5px 10px;
  }
  textarea {
    min-height: 35px;
    height: 38px;
    margin: 5px 0;
  }
}
</style>
