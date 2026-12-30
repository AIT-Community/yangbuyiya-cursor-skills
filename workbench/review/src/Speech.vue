<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { api, clone, type Video, type State } from './model'
import MixControl from './MixControl.vue'
import MusicImport from './MusicImport.vue'
const p = defineProps<{ video: Video; state: State; index: number; busy: boolean }>()
const emit = defineEmits<{ change: [v: Video]; seek: [time: number]; tip: [text: string] }>()
const cues = computed(() => p.video.cues || [])
const voice = ref(p.video.narration?.voice || 'local-zh-CN')
const rate = ref(Number.parseInt(p.video.narration?.rate || '+0%'))
const idx = ref(0),
  saving = ref(false)
const cue = computed(() => cues.value[idx.value])
// Mix edits replace the video snapshot. Unsent words belong to the cue, not that snapshot.
const cueId = (i: number) => cues.value[i]?.id || String(i)
const scripts = computed(() => {
  const byId = new Map(p.video.narration?.lines.map((line) => [line.id, line.text]))
  return cues.value.map((c, i) => byId.get(cueId(i)) || c.text)
})
const captions = reactive(new Map<string, string>())
const words = reactive(new Map<string, string>())
function textDraft(edits: Map<string, string>, current: () => string) {
  return computed({
    get: () => edits.get(cueId(idx.value)) ?? current(),
    set: (value: string) => {
      const id = cueId(idx.value)
      if (value === current()) edits.delete(id)
      else edits.set(id, value)
    },
  })
}
const caption = textDraft(captions, () => cue.value?.text || '')
const script = textDraft(words, () => scripts.value[idx.value] || '')
type Take = {
  video: Video
  changes: { i: number; start: number; old: number; end: number; caption: string; script: string }[]
}
const take = shallowRef<Take>()
const sample = ref<HTMLAudioElement>()
watch(
  () => p.index,
  (i) => (idx.value = Math.max(0, i)),
  { immediate: true },
)
watch(
  () => p.video,
  () => {
    take.value = undefined
    if (idx.value >= cues.value.length) idx.value = 0
    cues.value.forEach((c, i) => {
      const id = cueId(i)
      if (captions.get(id)?.trim() === c.text) captions.delete(id)
      if (words.get(id)?.trim() === scripts.value[i]) words.delete(id)
    })
  },
)
function edit() {
  if (!cue.value || !caption.value.trim()) return
  const v = clone(p.video)
  // Seed the independent narration from the old script before the first spelling correction.
  v.narration ??= {
    voice: voice.value,
    rate: '+0%',
    lines: cues.value.map((c, i) => ({ id: c.id || String(i), text: c.text })),
  }
  Object.assign(v.cues![idx.value], { text: caption.value.trim(), manual: true })
  emit('change', v)
}
async function audition(only?: number) {
  const video = p.video
  saving.value = true
  try {
    const { id: projectId, version, draftRevision } = p.state
    const result = await api<Take>('voice', {
      projectId,
      version,
      draftRevision,
      voice: voice.value,
      rate: (rate.value >= 0 ? '+' : '') + rate.value + '%',
      only,
      lines: scripts.value.map((text, i) => words.get(cueId(i)) ?? text),
    })
    if (video !== p.video) return emit('tip', '工程已更新，请重新试听')
    take.value = result
  } catch (e) {
    emit('tip', (e as Error).message)
  } finally {
    saving.value = false
  }
}
function choose(i: number) {
  idx.value = i
  emit('seek', Math.ceil(cues.value[i].start * p.video.fps) / p.video.fps)
}
</script>
<template>
  <MusicImport
    v-if="state.capabilities?.studio"
    :state="state"
    :video="video"
    :busy="busy || saving || !!take"
    @change="emit('change', $event)"
    @tip="emit('tip', $event)"
  />
  <MixControl
    v-if="state.capabilities?.studio"
    :video="video"
    :busy="busy || saving || !!take"
    @change="emit('change', $event)"
  />
  <div class="speech" v-if="cue">
    <label
      >当前字幕<select :value="idx" @change="choose(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="(c, i) in cues" :key="i" :value="i">{{ i + 1 }}　{{ c.text }}</option>
      </select></label
    >
    <template v-if="!take">
      <label>字幕文字<textarea v-model="caption" :disabled="busy || saving || cue.locked" /></label>
      <button
        class="wide soft"
        :disabled="busy || saving || cue.locked || !caption.trim() || caption === cue.text"
        @click="edit"
      >
        只改字幕
      </button>
      <p>修改字幕不会重新配音。拖动字幕轨道两端可调整起止时间。</p>
      <hr />
      <label>这段的解说词<textarea v-model="script" :disabled="saving || cue.locked" /></label>
      <label
        >声线<select v-model="voice" :disabled="saving">
          <option value="local-zh-CN">本机中文 · Windows</option>
          <option value="local-en-US">本机英文 · Windows</option>
          <option value="zh-CN-XiaoxiaoNeural">晓晓 · 在线</option>
          <option value="zh-CN-YunxiNeural">云希 · 在线</option>
          <option value="zh-CN-YunjianNeural">云健 · 在线</option>
          <option value="zh-CN-XiaoyiNeural">晓伊 · 在线</option>
        </select></label
      >
      <label
        >语速　{{ rate > 0 ? '+' : '' }}{{ rate }}%
        <input v-model.number="rate" type="range" min="-40" max="50" step="5" :disabled="saving"
      /></label>
      <small v-if="!voice.startsWith('local-')">生成时将所选解说词发送到 Edge 在线配音服务。</small>
      <button
        class="wide accent"
        :disabled="saving || busy || cue.locked || caption !== cue.text"
        @click="audition(idx)"
      >
        {{ saving ? '正在合成…' : '试听这段' }}
      </button>
      <button class="wide soft" :disabled="saving || busy || caption !== cue.text" @click="audition()">
        全部重新配音并试听
      </button>
    </template>
    <template v-else>
      <h3>核对新配音</h3>
      <audio
        ref="sample"
        controls
        :src="'./media?id=' + take.video.audio"
        @loadedmetadata="sample!.currentTime = take.changes[0].start"
      ></audio>
      <section v-for="c in take.changes" :key="c.i">
        <strong>第 {{ c.i + 1 }} 段　{{ c.start.toFixed(2) }} s</strong>
        <p>解说　{{ c.script }}</p>
        <p v-if="c.caption !== c.script">保留字幕　{{ c.caption }}</p>
        <small>结束时间 {{ c.old.toFixed(2) }} → {{ c.end.toFixed(2) }} s</small>
      </section>
      <button class="accent wide" :disabled="busy" @click="emit('change', take.video)">
        采用新配音和时序
      </button>
      <button class="soft wide" @click="take = undefined">取消试听</button>
    </template>
  </div>
  <p v-else>工程中暂无字幕。可以先由 Codex 添加解说词与对应时间段。</p>
</template>
<style scoped>
.speech label {
  display: block;
  margin-top: 14px;
}
.speech textarea,
.speech select,
.speech input,
.speech audio {
  display: block;
  margin-top: 7px;
  width: 100%;
  font-size: 13px;
}
.speech textarea {
  min-height: 65px;
  padding: 9px;
  border-radius: 7px;
  resize: vertical;
}
.speech select {
  height: 35px;
  background: #131416;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 0 7px;
}
.speech hr {
  border: 0;
  border-top: 1px solid var(--line);
  margin: 16px 0;
}
.speech input {
  accent-color: var(--accent);
}
</style>
