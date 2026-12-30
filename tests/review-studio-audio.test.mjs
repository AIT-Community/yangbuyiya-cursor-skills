import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { musicEnvelope } from '../workbench/review/runtime/mix.mjs'
import { check } from '../workbench/review/runtime/check.mjs'
import { initProject, here, inspect, json } from '../workbench/review/project.mjs'
import { read, act, version } from '../workbench/review/store.mjs'
import { prepareVoice, voiceFile } from '../workbench/review/voice.mjs'
import { prepareMusic } from '../workbench/review/relink.mjs'
import { exportVideo } from '../workbench/review/export.mjs'

const studio = join(here, 'runtime/studio.json')
const example = () => json(studio)
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
const available = (exe) => {
  try {
    execFileSync(exe, ['-version'], { stdio: 'ignore', windowsHide: true })
    return true
  } catch {
    return false
  }
}
const media = {
  skip: !available(ffmpeg) || !available(process.env.FFPROBE_PATH || 'ffprobe'),
  timeout: 90000,
}
function project(t, sample = true) {
  const dir = mkdtempSync(join(tmpdir(), 'review-check-audio-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }))
  return initProject(dir, '音轨校验', sample ? studio : undefined)
}
function change(root, video, type = 'edit') {
  const { id: projectId, version, draftRevision } = read(root)
  return act(root, { type, video, projectId, version, draftRevision })
}
function upload(name) {
  return { name, data: readFileSync(join(here, 'runtime/assets', name)).toString('base64') }
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, String(a) + ' / ' + b)

test('配乐绝对采样支持片段、双向跳转、连续短句、旁白静音与独立增益', () => {
  const v = {
    duration: 10,
    audio: 'voice',
    audioClip: { start: 2, end: 5 },
    music: { asset: 'music', start: 1, end: 8, volume: 0.8, fadeIn: 0.5, fadeOut: 1, duck: true },
    cues: [
      { start: 1, end: 2.4 },
      { start: 2.6, end: 5.5 },
    ],
  }
  const level = musicEnvelope(v)
  for (const [sec, gain] of [
    [1, 0.0],
    [1.25, 0.4],
    [1.5, 0.8],
    [2, 0.44],
    [2.5, 0.44],
    [5, 0.44],
    [5.21, 0.62],
    [7.5, 0.4],
    [8, 0],
    [2.5, 0.44],
    [8.2, 0],
    [1.92, 0.62],
  ])
    near(level(sec), gain)
  near(musicEnvelope({ ...v, audioVolume: 0 })(2), 0.8)
  near(musicEnvelope({ ...v, audio: undefined })(2), 0.8)
  near(musicEnvelope({ ...v, music: undefined })(2), 0)
})

test('拒绝未知音乐参数、错误引用、非法增益、越界裁剪和重叠的淡入淡出', () => {
  for (const patch of [
    { volume: 1.5 },
    { volume: null },
    { asset: 'pass-heading' },
    { start: -1 },
    { inPoint: 0.1 },
    { fadeIn: 32 },
    { fadeOut: NaN },
    { duck: 'true' },
    { extra: true },
  ]) {
    const v = example()
    Object.assign(v.music, patch)
    assert.match(check(v).errors.join(' '), /背景音乐/)
  }
  for (const patch of [{ audioVolume: -1 }, { effectsVolume: Infinity }]) {
    assert.match(check({ ...example(), ...patch }).errors.join(' '), /音量/)
  }
})

test('音乐导入、更换、移除、撤销和正式保存独立保留源音频，坏文件不能进入草稿', media, (t) => {
  const root = project(t, false)
  const v = read(root).video
  assert.throws(() => prepareMusic(root, v, { name: 'x.mp3', data: 'aGVsbG8=' }), /媒体/)
  assert.throws(() => prepareMusic(root, v, { name: '../x.mp3', data: 'aGVsbG8=' }), /文件名/)
  assert.equal(read(root).draft, null)
  const first = prepareMusic(root, v, upload('studio-music.mp3'))
  assert.equal(first.music.end, v.duration)
  assert.equal(first.music.start, 0)
  assert.deepEqual(inspect(root, first).errors, [])
  change(root, first)
  const second = prepareMusic(root, first, upload('studio-click.wav'))
  near(second.music.end, 0.205)
  change(root, second)
  const removed = structuredClone(second)
  delete removed.music
  change(root, removed)
  change(root, second)
  change(root, first)
  change(root, v)
  assert.equal(read(root).draft, null)
  change(root, first)
  change(root, second)
  change(root, null, 'save')
  assert.deepEqual(version(root, 1), v)
  assert.deepEqual(version(root, 2), second)
  assert.ok(readdirSync(join(root, 'audio')).every((x) => /^[a-f0-9]{64}\.wav$/.test(x)))
})

test('旁白片段省略素材入点时局部重配按零处理，保留其他句、静音设置和裁剪范围', media, async (t) => {
  const root = project(t)
  const v = read(root).video
  v.audioClip = { start: 0, end: 9 }
  v.audioVolume = 0
  assert.deepEqual(check(v).errors, [])
  const options = { voice: 'local-zh-CN', rate: '+0%', only: 0, lines: v.cues.map((c) => c.text) }
  const replaceFirst = async () =>
    (await prepareVoice(root, v, options, async () => Buffer.alloc(12000))).video
  const edited = await replaceFirst()
  assert.equal(edited.audioVolume, 0)
  assert.deepEqual(edited.music, v.music)
  const pcm = voiceFile(root, edited.audio).subarray(44)
  const bytesPerSecond = 24000 * 2
  assert.ok(pcm.subarray(5 * bytesPerSecond, 9 * bytesPerSecond).some((n) => n !== 0))
  assert.ok(pcm.subarray(9 * bytesPerSecond).every((n) => n === 0))
  v.audioClip.inPoint = 0
  assert.equal((await replaceFirst()).audio, edited.audio)
})

test('工作台混音 WAV 与离线 HTML 使用同一波形，单轨静音生效，局部配音保留音乐', media, async (t) => {
  const root = project(t)
  const v = read(root).video
  const render = (video, format) => exportVideo(root, video, { name: '混音', version: 1, format })
  const wav = readFileSync(await render(v, 'wav'))
  const html = readFileSync(await render(v, 'html'), 'utf8')
  const packed = JSON.parse(
    html.match(/<script id="content" type="application\/json">([\s\S]*?)<\/script>/)[1],
  )
  assert.equal(wav.equals(Buffer.from(packed.audio.split(',')[1], 'base64')), true)
  assert.ok(!html.includes('studio-music.mp3'))
  const copy = json(await render(v, 'json'))
  assert.deepEqual(copy.music, v.music)
  assert.equal(copy.effectsVolume, v.effectsVolume)
  const silent = structuredClone(v)
  silent.music.volume = silent.effectsVolume = silent.audioVolume = 0
  const file = await render(silent, 'wav')
  const raw = execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-f', 's16le', '-'], {
    maxBuffer: 8000000,
    windowsHide: true,
  })
  assert.equal(raw.length, 32 * 48000 * 2 * 2)
  assert.equal(
    raw.some((x) => x !== 0),
    false,
  )
  const { video } = await prepareVoice(
    root,
    v,
    { voice: 'local-zh-CN', rate: '+0%', only: 0, lines: v.cues.map((c) => c.text) },
    async () => Buffer.alloc(12000),
  )
  assert.deepEqual(video.music, v.music)
  assert.notEqual(video.audio, v.audio)
  const invalid = structuredClone(v)
  invalid.music.asset = 'studio-click'
  invalid.assets.find((a) => a.id === 'studio-click').duration = 32
  await assert.rejects(render(invalid, 'wav'), /背景音乐裁剪范围/)
})
