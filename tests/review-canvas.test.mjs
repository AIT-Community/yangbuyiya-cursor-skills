import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as api from '../assets/cursor/index.js'
import { check } from '../workbench/review/runtime/check.mjs'
import { defaults, rename, setProperty, transformBox } from '../workbench/review/src/elementEditing.ts'
import {
  addPoint,
  branchAt,
  dragHandle,
  editVia,
  handles,
  limits,
  preset,
  pull,
  samplePath,
  setEndpoint,
  simplifyStroke,
} from '../workbench/review/src/pathEditing.ts'

const player = globalThis.ReviewPlayer
globalThis.window = { ReviewPlayer: { ...player, path: (v, m) => player.path(v, m, api) } }
const video = () =>
  JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url), 'utf8'))
const point = ({ x, y }) => [x, y]
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' != ' + b)

test('AC02、AC05 位置和角点缩放按当前采样值编辑，普通位置不产生动画，已有属性逐键更新', () => {
  const v = video(),
    title = v.scenes[0].elements[0]
  transformBox(v, title, 20, -3, 1, false)
  assert.deepEqual(point(title), [104, 204])
  assert.equal(title.keyframes, undefined)
  transformBox(v, title, 18, 6, 2, true, 'nw')
  assert.deepEqual(point(title), [104, 204])
  const resized = player.sampleElement(title, 2)
  assert.deepEqual([resized.x, resized.y, resized.w, resized.h], [122, 210, 507, 120])
  assert.equal(resized.size, 95.238)
  assert.deepEqual(point(player.sampleElement(title, 0)), [104, 204])
  title.keyframes.x[1].fixed = true
  transformBox(v, resized, 1, 0, 2, false)
  assert.equal(title.keyframes.x.length, 2)
  assert.deepEqual(title.keyframes.x[1], { time: 2, value: 123, fixed: true })
  setProperty(v, title.id, 'color', '#6aacff', 1, true)
  assert.equal(defaults(player.sampleElement(title, 1)).color, '#6aacff')
  assert.throws(() => setProperty(v, title.id, 'opacity', 2, 1, false), /范围/)
  assert.throws(() => rename(v, title.id, ' '), /不能/)
  title.locked = true
  assert.throws(() => transformBox(v, title, 10, 0, 1, false), /锁定/)
  assert.deepEqual(check(v).errors, [])
})

test('AC03 拉线保留起终点、定时途经点、相邻动画与首个点击位置', () => {
  const v = video(),
    m = v.cursor.motions[1]
  const baseline = structuredClone(v),
    path = samplePath(v, m)
  const old = player.motion(baseline, api)
  pull(v, m, path, 2.95, 87, -26)
  assert.deepEqual({ ...m, bends: undefined }, { ...baseline.cursor.motions[1], bends: undefined })
  const sample = player.motion(structuredClone(v), api)
  for (const t of [
    0,
    1.8,
    2.6,
    3.1,
    3.7,
    5.8,
    ...v.cursor.clicks.map((c) => player.eventTime(c.at, v.fps)),
  ]) {
    assert.deepEqual(point(sample(t)), point(old(t)))
  }
  close(sample(2.95).x - old(2.95).x, 87)
  close(sample(2.95).y - old(2.95).y, -26)
  assert.deepEqual(check(v).errors, [])
  addPoint(m, samplePath(v, m))
  const changed = player.motion(v, api)
  for (const t of [2.6, 2.95, 3.1]) {
    close(changed(t).x, sample(t).x)
    close(changed(t).y, sample(t).y)
  }
  const launch = v.scenes[0].elements[2]
  setProperty(v, launch.id, 'x', 157, 2, true)
  const t = player.eventTime(v.cursor.clicks[0].at, v.fps)
  assert.deepEqual(point(player.motion(v, api)(t)), point(player.anchor(player.sampleElement(launch, t))))
  assert.deepEqual(check(v).errors, [])
})

test('AC31 重叠和交叉处按播放头选中回程，时间对称时提示歧义，拉线后去程逐帧一致', () => {
  const path = [
    { x: 0, y: 0, t: 0 },
    { x: 100, y: 100, t: 1 },
    { x: 100, y: 0, t: 2 },
    { x: 0, y: 100, t: 3 },
  ]
  const center = { x: 50, y: 50 }
  assert.equal(branchAt(path, center, 2.95, 5).t, 2.5)
  assert.equal(branchAt(path, center, 1.5, 5).ambiguous, true)
  assert.equal(branchAt(path, center, 0.7, 5).t, 0.5)
  const v = video(),
    m = { id: 'back', start: 0, duration: 4, from: [100, 200], to: [100, 200], via: [[900, 200, 2]] }
  v.cursor.motions = [m]
  v.cursor.clicks = []
  const samples = samplePath(v, m)
  const hit = branchAt(samples, { x: 400, y: 200 }, 3, 5)
  assert.ok(hit.t > 2)
  assert.deepEqual(limits(v, m, samples, hit.t), { from: 2, to: 4 })
  const before = player.motion(structuredClone(v), api)
  pull(v, m, samples, hit.t, 0, 110)
  const after = player.motion(v, api)
  for (let frame = 0; frame <= 48; frame++)
    assert.deepEqual(point(after(frame / 24)), point(before(frame / 24)))
  close(after(hit.t).y, 310)
  assert.deepEqual(check(v).errors, [])
})

test('AC03、AC31 共享端点与绑定保护，八字及惯性拖拽保留专用操作、停留时间和动作类型', () => {
  const v = video()
  const intro = v.cursor.motions[0],
    next = v.cursor.motions[1]
  assert.throws(() => setEndpoint(v, intro, 'to', [0, 0]), /绑定/)
  setEndpoint(v, intro, 'to', [256, 482], true)
  assert.deepEqual(next.from, [256, 482])
  const eight = { id: 'eight', type: 'figureEight', start: 1, duration: 1.5, origin: [100, 250], span: 200 }
  const drag = {
    id: 'drag',
    type: 'drag',
    at: 3,
    duration: 1,
    from: [100, 250],
    via: [[415, 285, 0.25]],
    to: [900, 410],
    pin: [0, -80],
  }
  v.cursor.motions = [eight, drag]
  v.cursor.clicks = []
  const ring = samplePath(v, eight),
    h = handles(eight, ring)
  dragHandle(v, eight, ring, h[0], 50, 10)
  dragHandle(v, eight, ring, h[1], 30, 0)
  assert.deepEqual(drag.from, [150, 260])
  assert.equal(eight.span, 260)
  const d = samplePath(v, drag),
    controls = handles(drag, d)
  dragHandle(
    v,
    drag,
    d,
    controls.find((p) => p.key === 'via'),
    20,
    10,
  )
  assert.deepEqual(drag.via, [[435, 295, 0.25]])
  dragHandle(
    v,
    drag,
    d,
    controls.find((p) => p.key === 'pin'),
    5,
    10,
  )
  assert.deepEqual(drag.pin, [-5, -90])
  assert.throws(() => pull(v, drag, d, 3.4, 15, 15), /专用/)
  assert.throws(() => preset(eight, 'line'), /专用/)
  assert.deepEqual(check(v).errors, [])
})

test('预设、手绘、逆向笔画、双击加点和数值修改保留可编辑结构', () => {
  const v = video(),
    m = v.cursor.motions[1]
  const original = [m.from, m.to, m.start, m.duration]
  for (const style of ['line', 'arc', 's']) {
    preset(m, style)
    assert.deepEqual(check(v).errors, [])
    assert.deepEqual([m.from, m.to, m.start, m.duration], original)
  }
  const path = samplePath(v, m),
    a = path[0],
    b = path.at(-1)
  const via = simplifyStroke(a, b, [b, { x: 740, y: 500 }, { x: 465, y: 205 }, a], 3)
  assert.deepEqual(via, [
    { x: 465, y: 205 },
    { x: 740, y: 500 },
  ])
  assert.throws(() => simplifyStroke(a, b, [a, a], 3), /太短/)
  preset(m, 'route', via)
  addPoint(m, samplePath(v, m))
  assert.equal(m.via.length, 3)
  editVia(m, 1, { x: 600, y: 450 }, 0.9)
  assert.deepEqual(m.via[1], [600, 450, 0.9])
  assert.deepEqual(check(v).errors, [])
})
