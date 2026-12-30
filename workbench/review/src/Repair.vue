<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { api, skillName, type State } from './model'
const p = defineProps<{ state: State }>()
const emit = defineEmits<{ tip: [s: string]; copy: [s: string] }>()
type Upload = { name: string; data: string }
type Report = {
  items: { id: string; path: string; reason: string; status: string; match?: string }[]
  restored: string[]
}
const files = shallowRef<Upload[]>([]),
  report = shallowRef<Report>(),
  replacing = ref(''),
  selected = shallowRef<Upload>()
const busy = ref(false)
const labels: Record<string, string> = {
  matched: '摘要相同，可恢复',
  restored: '已恢复',
  missing: '未找到原件',
  conflict: '同名内容不同，未覆盖',
  ambiguous: '多个匹配，请单选原件',
  unverified: '缺少原始摘要',
}
function upload(file: File) {
  return new Promise<Upload>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({ name: file.webkitRelativePath || file.name, data: String(reader.result).split(',')[1] })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
function request<T>(path: string, body: object) {
  return api<T>(path, { projectId: p.state.id, revision: p.state.revision, ...body })
}
async function choose(e: Event, id?: string) {
  const input = e.target as HTMLInputElement
  const list = Array.from(input.files || []).filter(
    (f) => f.size && /\.(png|jpg|jpeg|webp|wav|mp3|ogg|m4a|aac|flac|mp4|mov|webm)$/i.test(f.name),
  )
  input.value = ''
  if (!list.length) return
  if (list.reduce((n, f) => n + f.size, 0) > 45 * 1024 * 1024)
    return emit('tip', '超过 45 MB，请复制修复指令，用本地命令查找')
  busy.value = true
  try {
    if (id) {
      selected.value = await upload(list[0])
      replacing.value = id
    } else {
      report.value = undefined
      files.value = await Promise.all(list.map(upload))
      report.value = await request<Report>('relink', { files: files.value })
    }
  } catch (e) {
    emit('tip', (e as Error).message)
  } finally {
    busy.value = false
  }
}
async function confirm(replace = false) {
  busy.value = true
  try {
    if (replace) await request('replace', { apply: true, id: replacing.value, file: selected.value })
    else await request('relink', { apply: true, files: files.value })
    location.reload()
  } catch (e) {
    emit('tip', (e as Error).message)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="repair">
    <p>先核对文件内容。恢复原件不会改变版本，换用不同素材则单独写入草稿。</p>
    <section v-for="m in state.missing" :key="m.id">
      <b>{{ m.path }}</b>
      <p>{{ m.scenes.join('、') || '配音或音效' }} · {{ m.reason }}</p>
      <label v-if="!state.draft" class="replace"
        >另选素材替换<input type="file" hidden @change="choose($event, m.id)"
      /></label>
    </section>
    <label class="picker"
      >选择素材目录<input type="file" hidden webkitdirectory multiple @change="choose($event)"
    /></label>
    <label class="picker">指定原件<input type="file" hidden multiple @change="choose($event)" /></label>
    <p v-for="m in report?.items" :key="m.id">{{ m.path }} · {{ labels[m.status] }} {{ m.match }}</p>
    <button
      class="accent wide"
      v-if="report?.items.some((i) => i.status === 'matched')"
      :disabled="busy"
      @click="confirm()"
    >
      恢复匹配原件
    </button>
    <div v-if="selected">
      <p>确认以 {{ selected.name }} 替换 {{ replacing }}？旧版本仍引用原文件，只有找回原件后才能完整播放。</p>
      <button class="accent wide" :disabled="busy" @click="confirm(true)">确认用作草稿</button>
      <button class="soft wide" @click="selected = undefined">取消替换</button>
    </div>
    <button
      class="soft wide"
      @click="
        emit(
          'copy',
          `请用 $${skillName} 的 relink 查找工程 ` +
            state.root +
            '（' +
            state.id +
            '）缺少的原件 ' +
            state.missing?.map((x) => x.path).join('、') +
            '，只恢复唯一匹配摘要的文件。',
        )
      "
    >
      复制修复指令
    </button>
  </div>
</template>
<style scoped>
.repair {
  overflow-wrap: anywhere;
}
.repair label {
  cursor: pointer;
  color: #ffac83;
}
.picker {
  display: block;
  margin: 10px 0;
  padding: 9px;
  background: #28292e;
  border-radius: 8px;
  text-align: center;
}
.repair input[hidden] {
  display: none;
}
</style>
