<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Music2, Trash2 } from 'lucide-vue-next'
import { api, clone, type State, type Video } from './model'
const p = defineProps<{ video: Video; state: State; busy: boolean }>()
const emit = defineEmits<{ change: [v: Video]; tip: [text: string] }>()
const input = ref<HTMLInputElement>()
const loading = ref(false)
let closed = false
onBeforeUnmount(() => (closed = true))
function clear() {
  if (p.busy || loading.value) return
  const next = clone(p.video)
  delete next.music
  emit('change', next)
}
async function pick() {
  const file = input.value?.files?.[0]
  if (input.value) input.value.value = ''
  if (!file || p.busy || loading.value) return
  if (file.size > 45 * 1024 * 1024) return emit('tip', '配乐请选用 45 MB 以内的音频，可先转成 MP3')
  const current = p.video
  const { id: projectId, version, draftRevision } = p.state
  loading.value = true
  try {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(Error('音乐文件读取失败'))
      reader.readAsDataURL(file)
    })
    if (closed) return
    const result = await api<{ video: Video }>('music', {
      projectId,
      version,
      draftRevision,
      file: { name: file.name, data },
    })
    if (closed) return
    if (p.busy || p.video !== current) return emit('tip', '画面已更新，请重新选择配乐')
    emit('change', result.video)
  } catch (e) {
    if (!closed) emit('tip', (e as Error).message)
  } finally {
    loading.value = false
  }
}
</script>
<template>
  <div class="music-import">
    <input ref="input" hidden type="file" accept=".mp3,.wav,.m4a,.ogg,.aac,.flac" @change="pick" />
    <button
      class="soft"
      :disabled="loading || busy"
      @click="input?.click()"
      title="选取本机音乐，从片头开始，最长截取到片尾。仅存入本地工程。"
    >
      <Music2 />{{ loading ? '正在读取音乐…' : video.music ? '更换音乐' : '添加背景音乐' }}
    </button>
    <small v-if="video.music">{{ (video.music.end - video.music.start).toFixed(1) }} 秒</small>
    <button v-if="video.music" title="移除背景音乐" :disabled="loading || busy" @click="clear">
      <Trash2 />
    </button>
  </div>
</template>
<style scoped>
.music-import {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px;
}
.music-import .soft {
  flex: 1;
  min-width: 0;
}
.music-import small {
  color: var(--muted);
  white-space: nowrap;
}
.music-import input[hidden] {
  display: none;
}
</style>
