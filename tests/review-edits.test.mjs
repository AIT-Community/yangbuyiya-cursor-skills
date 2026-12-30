import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initProject } from '../workbench/review/project.mjs'
import { act, read, version, preview, diffPaths } from '../workbench/review/store.mjs'
import { prepareVoice, voiceFile } from '../workbench/review/voice.mjs'
import { adjust } from '../workbench/review/src/timing.ts'
import { exportVideo } from '../workbench/review/export.mjs'

const pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'edit-workbench-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }))
  const root = initProject(tmp, '手调')
  function run(type, body = {}) {
    const { version, draftRevision, id: projectId } = read(root)
    return act(root, { type, version, draftRevision, projectId, ...body })
  }
  const v = read(root).video
  return { v, root, run, edit: (video) => run('edit', { video }) }
}
test('手调可以移动和锁定，先解锁才可继续编辑，保存或恢复不会移除原版本', (t) => {
  const { root, v, edit, run } = fixture(t)
  const button = v.scenes[0].elements[2]
  button.x += 20
  assert.equal(edit(v).version, 1)
  button.locked = true
  edit(v)
  run('save')
  button.x += 10
  assert.throws(() => edit(v), /解锁/)
  button.locked = false
  assert.throws(() => edit(v), /解锁/)
  button.x -= 10
  edit(v)
  button.x += 10
  edit(v)
  assert.equal(run('save').version, 3)
  assert.equal(run('restore', { target: 2 }).video.scenes[0].elements[2].locked, true)
  assert.equal(version(root, 3).scenes[0].elements[2].x, 121)
})
test('时间轴只改一条，4 秒缩到 2 秒，固定点和独立点击不随片段移动', (t) => {
  const { v } = fixture(t)
  const item = { kind: '鼠标', index: 0, start: 0, end: 4 }
  const m = v.cursor.motions[0]
  m.start = 0
  m.duration = 4
  m.via = [[200, 200, 2]]
  m.bends = [{ from: 0, to: 2, at: 1, dx: 6, dy: 5 }]
  const next = adjust(v, item, 'right', -2)
  assert.deepEqual(next.cursor.motions[0].via, [[200, 200, 1]])
  assert.equal(next.cursor.motions[0].bends[0].at, 0.5)
  assert.deepEqual(next.cursor.clicks, v.cursor.clicks)
  assert.deepEqual(next.cursor.motions[1], v.cursor.motions[1])
  m.via = [{ x: 1, y: 2, at: 1, fixed: true }, [200, 300, 2.5]]
  assert.equal(adjust(v, item, 'right', -2).cursor.motions[0].via[1][2], 1.5)
  assert.throws(() => adjust(v, item, 'left', 2), /固定/)
})
test('音视频入点和时间、字幕与画面动画的拖边各自独立', (t) => {
  const { v } = fixture(t)
  const cue = v.cues[0]
  const sub = adjust(v, { kind: '字幕', index: 0, ...cue }, 'left', 0.5)
  assert.equal(sub.cues[0].text, cue.text)
  assert.equal(sub.cues[0].start, 1.85)
  v.audio = 'sound'
  v.assets = [{ id: 'sound', duration: 6 }]
  const trimmed = adjust(v, { kind: '音频', start: 0, end: 5 }, 'left', 1)
  assert.deepEqual(trimmed.audioClip, { start: 1, end: 5, inPoint: 1 })
  assert.throws(() => adjust(v, { kind: '音频', start: 0, end: 5 }, 'right', 2), /超出/)
  const el = v.scenes[0].elements[0],
    o = { kind: '画面', index: 0, id: el.id, start: 0, end: 5 }
  el.keyframes = {
    x: [
      { time: 1, value: 5 },
      { time: 2, value: 10, fixed: true },
    ],
  }
  assert.equal(adjust(v, o, 'right', -2).scenes[0].elements[0].keyframes.x[0].time, 0.6)
  Object.assign(el, { type: 'video', asset: 'sound', inPoint: 0.5 })
  assert.equal(adjust(v, o, 'left', 0.5).scenes[0].elements[0].inPoint, 1)
})
const settings = { voice: 'zh-CN-YunxiNeural', rate: '+10%', lines: ['第一段', '第二段', '第三段'] }
const fake = async () => Buffer.alloc(24000, 3)
test('试听失败、局部重配和字幕保留。保存草稿前正式版仍使用原音频', async (t) => {
  const { v, root, run, edit } = fixture(t)
  v.cues[1].text = '保留这个专有名词'
  v.cues[1].manual = true
  edit(v)
  const first = await prepareVoice(root, v, settings, fake)
  assert.equal(read(root).draft.audio, undefined)
  assert.equal(first.video.cues[1].text, v.cues[1].text)
  assert.equal(first.video.cues[1].end, v.cues[1].start + 0.5)
  edit(first.video)
  run('save')
  const base = read(root)
  const again = await prepareVoice(root, base.video, { ...settings, only: 1 }, async () =>
    Buffer.alloc(48000, 4),
  )
  assert.equal(again.changes.length, 1)
  assert.equal(again.changes[0].i, 1)
  const a = voiceFile(root, first.video.audio),
    b = voiceFile(root, again.video.audio)
  assert.deepEqual(a.subarray(0, 240000), b.subarray(0, 240000))
  assert.notDeepEqual(a, b)
  assert.equal(read(root).video.audio, base.video.audio)
  await assert.rejects(
    prepareVoice(root, base.video, settings, async () => Buffer.alloc(48000 * 6)),
    /超出/,
  )
  assert.deepEqual(read(root), base)
  edit(again.video)
  assert.equal(run('save').video.audio, again.video.audio)
  assert.equal(run('restore', { target: 2 }).video.audio, first.video.audio)
})
test('候选新音频试听与正式交付分开，手动保存不夹带新音轨，单条接受后才进入正式版', async (t) => {
  const { v, root, run, edit } = fixture(t)
  const [req] = run('submit', {
    requests: [
      {
        prompt: '修改配音',
        anchor: { sceneId: 'intro', frame: 0, time: 0, localTime: 0 },
        shots: { original: pixel, annotated: pixel },
      },
    ],
  }).items
  const { id, attempt, round } = run('claim', { id: req.id }).items[0]
  const take = await prepareVoice(root, v, settings, fake)
  run('result', { id, attempt, round, summary: '换声线', video: take.video, paths: diffPaths(v, take.video) })
  const before = read(root)
  assert.equal(before.items[0].status, 'ready')
  assert.equal(before.video.audio, undefined)
  const candidate = preview(root, id, round)
  assert.equal(candidate.audio, take.video.audio)
  v.scenes[0].elements[0].color = '#124578'
  edit(v)
  run('save')
  const json = async (video, preview) =>
    JSON.parse(
      readFileSync(
        await exportVideo(root, video, { format: 'json', name: '音轨', version: 1, preview }),
        'utf8',
      ),
    )
  assert.equal((await json(read(root).video, false)).audio, undefined)
  assert.equal((await json(candidate, true)).audio, take.video.audio)
  const accepted = run('accept', { id, attempt, round })
  assert.equal(accepted.video.audio, take.video.audio)
  assert.equal(accepted.video.scenes[0].elements[0].color, '#124578')
})
