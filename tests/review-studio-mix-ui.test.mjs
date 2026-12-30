import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { check } from '../workbench/review/runtime/check.mjs'
import { adjust } from '../workbench/review/src/timing.ts'

function sample() {
  const v = JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url)))
  v.audio = 'shared'
  v.audioVolume = 0.95
  v.audioClip = { start: 0, end: 8, inPoint: 1 }
  v.music = { asset: 'shared', start: 2, end: 9, inPoint: 1, fadeIn: 1, fadeOut: 2, volume: 0.45, duck: true }
  v.assets.push({ id: 'shared', type: 'audio', path: 'assets/shared.wav', duration: 9 })
  return v
}
const item = { id: 'shared', index: 0, kind: '音乐', start: 2, end: 9 }

test('旁白和配乐复用同一素材时，拖动、剪切和撤销各自独立', () => {
  const v = sample()
  const moved = adjust(v, item, 'move', 2)
  assert.deepEqual(moved.music, { ...v.music, start: 4, end: 11 })
  assert.deepEqual(moved.audioClip, v.audioClip)
  assert.deepEqual(check(moved).errors, [])
  const cut = adjust(v, item, 'left', 1 / v.fps)
  assert.ok(Math.abs(cut.music.inPoint - 1 - 1 / v.fps) < 1e-7)
  assert.deepEqual(cut.audioClip, v.audioClip)
  assert.deepEqual(check(cut).errors, [])
  const voice = adjust(v, { ...item, ...v.audioClip, kind: '音频' }, 'left', 2)
  assert.deepEqual(voice.audioClip, { start: 2, end: 8, inPoint: 3 })
  assert.deepEqual(voice.music, v.music)
  assert.deepEqual(v, sample())
})

test('缩短音乐片段时优先保留另一端的淡入或淡出，范围不超过片长', () => {
  const v = sample()
  const right = adjust(v, item, 'right', -5)
  assert.deepEqual(right.music, { ...v.music, end: 4, fadeOut: 1 })
  const left = adjust(v, item, 'left', 6)
  assert.deepEqual(left.music, { ...v.music, start: 8, inPoint: 7, fadeIn: 0, fadeOut: 1 })
  const single = adjust(v, item, 'right', 1 / v.fps - 7)
  assert.deepEqual(check(single).errors, [])
  assert.equal(single.music.fadeOut, 0)
  assert.ok(Math.abs(single.music.fadeIn - 1 / v.fps) < 1e-7)
  assert.deepEqual(check(left).errors, [])
  assert.deepEqual(check(right).errors, [])
})

test('音乐片段超出入点、音源长度、片长或已经换源时拒绝整次手调', () => {
  const v = sample()
  assert.throws(() => adjust(v, item, 'left', -2), /素材长度/)
  assert.throws(() => adjust(v, item, 'right', 2), /素材长度/)
  assert.throws(() => adjust(v, item, 'right', -7), /不足一帧/)
  assert.throws(() => adjust(v, item, 'move', 7), /超出时间/)
  assert.throws(() => adjust(v, { ...item, id: 'old' }, 'move', 1), /配乐已更换/)
  assert.deepEqual(v, sample())
})
