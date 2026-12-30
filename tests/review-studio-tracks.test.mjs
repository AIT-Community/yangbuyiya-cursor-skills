import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as api from '../assets/cursor/index.js'
import { check } from '../workbench/review/runtime/check.mjs'
import {
  cameraCurves,
  cameraFrame,
  cameraKey,
  cameraKeys,
  cameraPreset,
  centered,
  projected,
} from '../workbench/review/src/camera.ts'
import { audioPeaks, clipPeaks } from '../workbench/review/src/waveform.ts'

const demo = () =>
  JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url), 'utf8'))
const player = globalThis.ReviewPlayer
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-7, x + ' ≠ ' + y)

test('运镜预设只修改选定分镜，实际渲染保持点击锚点、字幕和其余分镜', () => {
  const v = demo(),
    original = structuredClone(v)
  for (const preset of ['push', 'pull', 'pan'])
    for (const scene of v.scenes) {
      const next = cameraPreset(v, scene, preset)
      const report = check(next)
      assert.deepEqual(report.errors, [])
      assert.deepEqual(next.cursor, original.cursor)
      assert.equal(next.cues, v.cues)
      const s = next.scenes.find((s) => s.id === scene.id)
      const first = cameraFrame(scene, v.fps, scene.start)
      const last = cameraFrame(scene, v.fps, scene.end)
      const left = centered(v, player.camera(next, first))
      const right = centered(v, player.camera(next, last))
      near(left.y, 0)
      near(right.y, 0)
      if (preset === 'pan') {
        near(left.zoom, right.zoom)
        near(left.x - right.x, 0.12 * v.width)
      } else {
        near(left.x, 0)
        near(right.x, 0)
        near(right.zoom - left.zoom, preset === 'push' ? 0.16 : -0.16)
      }
      const keys = cameraKeys(s)
      assert.equal(keys.length, 9)
      for (const { time } of keys) near(time * v.fps, Math.round(time * v.fps))
      for (const click of next.cursor.clicks) {
        const t = player.eventTime(click.at, v.fps)
        const { pose, scene } = player.frame(next, t, api)
        const anchor = player.anchor(scene.elements.find((e) => e.id === click.target))
        near(anchor.x, pose.x)
        near(anchor.y, pose.y)
      }
      assert.deepEqual(cameraPreset(next, s, 'reset'), v)
    }
  assert.deepEqual(v, original)
})

test('自定义运镜保持中心，按绝对时间插入、覆盖和删除，固定关键帧禁止替换', () => {
  const v = demo()
  const original = structuredClone(v)
  const s = v.scenes[1]
  const pose = projected(v, { zoom: 1.2, x: 10, y: -20 })
  const next = cameraKey(v, s, 7, pose)
  assert.deepEqual(v, original)
  const scene = next.scenes[1]
  assert.deepEqual(
    cameraKeys(scene).map((k) => k.time),
    [s.start, 7],
  )
  assert.deepEqual(centered(next, player.cameraAt(scene, 7)), { zoom: 1.2, x: 10, y: -20 })
  const first = player.cameraAt(scene, s.start)
  assert.deepEqual(first, { x: 0, y: 0, zoom: 1 })
  const changed = cameraKey(next, scene, 7, { ...pose, x: 101 })
  assert.equal(cameraKeys(changed.scenes[1]).length, 2)
  assert.equal(player.cameraAt(changed.scenes[1], 7).x, 101)
  const removed = cameraKey(next, scene, 7, null)
  assert.deepEqual(player.cameraAt(removed.scenes[1], 7), first)
  assert.deepEqual(check(removed).errors, [])
  scene.camera.keyframes.zoom[1].fixed = true
  const frozen = structuredClone(next)
  assert.throws(() => cameraPreset(next, scene, 'push'), /固定/)
  assert.throws(() => cameraPreset(next, scene, 'reset'), /固定/)
  assert.throws(() => cameraKey(next, scene, 7, null), /固定/)
  assert.throws(() => cameraKey(next, scene, 7, pose), /固定/)
  assert.throws(() => cameraKey(next, scene, 18, pose), /分镜/)
  assert.throws(() => cameraKey(next, scene, 6, { ...pose, zoom: 0 }), /缩放/)
  assert.throws(() => cameraKey({ ...next, legacy: {} }, scene, 6, pose), /不支持/)
  const inserted = cameraKey(next, scene, 6, pose)
  assert.deepEqual(
    cameraKeys(inserted.scenes[1]).map((k) => k.time),
    [s.start, 6, 7],
  )
  assert.equal(cameraKeys(inserted.scenes[1]).at(-1).fixed, true)
  assert.deepEqual(next, frozen)
})

test('镜头移出点击范围时由编辑校验拦截，不重写、脱绑或平移原点击', () => {
  const v = demo()
  const clicks = structuredClone(v.cursor.clicks)
  const far = cameraKey(v, v.scenes[0], 0, { x: v.width, y: 0, zoom: 1 })
  assert.deepEqual(far.cursor.clicks, clicks)
  assert.equal(check(far).ok, false)
  const shot = demo()
  shot.cursor.motions[0].to = [268, 482]
  assert.equal(check(shot).ok, true)
  const missed = cameraKey(shot, shot.scenes[0], 0, { x: 190, y: 0, zoom: 1 })
  assert.match(check(missed).errors.join(' '), /未命中目标/)
  assert.deepEqual(missed.cursor, shot.cursor)
})

test('运镜曲线按独立属性采样，分镜边界不跨接，单帧和不足整帧的尾部可定位', () => {
  const v = demo()
  const s = v.scenes[0]
  s.camera = {
    x: 0,
    y: 0,
    zoom: 1,
    keyframes: {
      x: [
        { time: 0.3, value: -10 },
        { time: s.end, value: 10, fixed: true },
      ],
      y: [
        { time: 0, value: -24 },
        { time: 2.68, value: 24 },
      ],
    },
  }
  const [first, second] = cameraCurves(v, player.cameraAt)
  assert.deepEqual(
    first.lines.map((l) => l.channel),
    ['x', 'y'],
  )
  assert.deepEqual(
    first.markers.map((k) => k.time),
    [0, 0.3, 2.68, s.end],
  )
  assert.equal(first.markers.at(-1).fixed, true)
  assert.equal(first.markers.at(-1).seek, s.end - 1 / v.fps)
  assert.deepEqual(second.markers, [])
  const pan = cameraPreset(v, v.scenes[1], 'pan')
  const zoom = cameraPreset(pan, pan.scenes[2], 'push')
  const curves = cameraCurves(zoom, player.cameraAt)
  assert.deepEqual(
    curves[1].lines.map((l) => l.channel),
    ['x'],
  )
  assert.deepEqual(
    curves[2].lines.map((l) => l.channel),
    ['zoom'],
  )
  const one = { ...s, start: 0.005, end: 0.06, camera: undefined }
  const short = { ...v, scenes: [one] }
  assert.throws(() => cameraPreset(short, one, 'push'), /至少需要两帧/)
  one.end = 0.09
  const keys = cameraKeys(cameraPreset(short, one, 'push').scenes[0])
  assert.deepEqual(
    keys.map((k) => k.time),
    [1 / v.fps, 2 / v.fps],
  )
})

test('真实音频波形合并各声道峰值，保留静音和剪辑入点，缩小时不漏窄脉冲', () => {
  const left = Float32Array.of(0, 0, 0.25, -0.5, 0, 0, 0.25, 0)
  const right = Float32Array.of(0, 0, -0.25, 0.5, 0, -1, 0.75, 0)
  const source = audioPeaks({
    numberOfChannels: 2,
    duration: 4,
    length: left.length,
    getChannelData: (i) => (i === 0 ? left : right),
  })
  assert.deepEqual([...source.data], [0, 0, 0.25, 0.5, 0, 1, 0.75, 0])
  assert.deepEqual([...clipPeaks(source, 1, 2, 4)], [0.25, 0.5, 0, 1])
  assert.deepEqual([...clipPeaks(source, 2, 4, 4)], [1, 0.75, 0, 0])
  assert.deepEqual([...clipPeaks(source, 0, 4, 2)], [0.5, 1])
  assert.deepEqual([...clipPeaks(source, 0, 1, 8)], Array(8).fill(0))
  const transient = new Float32Array(8192)
  transient[8189] = -0.5
  const thin = audioPeaks({
    numberOfChannels: 1,
    duration: 1,
    length: transient.length,
    getChannelData: () => transient,
  })
  assert.equal(thin.data.length, 240)
  assert.deepEqual([...clipPeaks(thin, 0, 1, 4)], [0, 0, 0, 0.5])
})
