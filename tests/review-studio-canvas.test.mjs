import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as api from '../assets/cursor/index.js'
import { check } from '../workbench/review/runtime/check.mjs'
import { differences } from '../workbench/review/store-diff.mjs'
import {
  assertEditable,
  breakGroup,
  createGroup,
  groupById,
  hasDrag,
  hitVisual,
  inheritedLock,
  leafIds,
  moveTogether,
  resolveTarget,
  studioObjects,
} from '../workbench/review/src/groupEditing.ts'
import {
  absoluteGrip,
  appendDrag,
  beyond,
  canBind,
  dragSlots,
  effects,
  inferSide,
  relativeGrip,
  setSide,
  suggestDrag,
  updateEffect,
} from '../workbench/review/src/dragEditing.ts'
import {
  dragHandle,
  editVia,
  handles,
  preset,
  pull,
  samplePath,
  setEndpoint,
} from '../workbench/review/src/pathEditing.ts'

const player = globalThis.ReviewPlayer
globalThis.window = {
  ReviewPlayer: {
    ...player,
    path: (v, m) => player.path(v, m, api),
    objects: (v, t) => player.objects(v, t, api),
    groupBox: (v, id, t) => player.groupBox(v, id, t, api),
    gripBox: (v, id, m) => player.gripBox(v, id, m, api),
  },
}
const demo = () =>
  JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url), 'utf8'))
const position = (p) => [p.x, p.y]
const close = (n, k) => assert.ok(Math.abs(n - k) < 1e-5, n + ' != ' + k)

test('多选同层成组、双击逐级进入和解组保持叶节点顺序、独立关键帧和点击引用', () => {
  const v = demo(),
    s = v.scenes[0]
  const order = s.elements.map((e) => e.id)
  const text = s.elements[0]
  text.keyframes = {
    x: [
      { time: 0, value: 84, fixed: true },
      { time: 1, value: 99 },
    ],
  }
  const before = structuredClone(v)
  const sub = createGroup(v, ['strap', 'headline'])
  const outer = createGroup(v, [sub, 'brand'])
  assert.deepEqual(leafIds(s, outer), ['headline', 'strap', 'brand'])
  assert.equal(resolveTarget(s, text.id), outer)
  assert.equal(resolveTarget(s, text.id, outer), sub)
  assert.equal(resolveTarget(s, text.id, sub), text.id)
  assert.equal(resolveTarget(s, 'crane', sub), 'crane')
  assert.throws(() => createGroup(v, ['strap', 'prism-title']), /同一层级/)
  assert.throws(() => createGroup(v, ['brand', 'strap']), /同一层级/)
  assert.throws(() => createGroup(v, ['headline', 'strap']), /已经组成/)
  assert.deepEqual(s.elements, before.scenes[0].elements)
  assert.deepEqual(
    studioObjects(v, 0)
      .filter((o) => o.type === 'group')
      .map((o) => o.id),
    [sub, outer],
  )
  const layers = studioObjects(v, 0)
    .reverse()
    .map((o) => o.id)
  const first = layers.indexOf(outer)
  assert.deepEqual(layers.slice(first, first + 5), [outer, 'brand', sub, 'strap', 'headline'])
  assert.deepEqual(
    studioObjects(v, 0, 'canvas')
      .filter((o) => order.includes(o.id))
      .map((o) => o.id),
    order,
  )
  moveTogether(v, [outer], 30, -15, 0.5)
  assert.deepEqual(text.keyframes.x, [
    { time: 0, value: 114, fixed: true },
    { time: 1, value: 129 },
  ])
  assert.deepEqual(position(s.elements[1]), [120, 330])
  assert.deepEqual(position(s.elements[4]), [180, 45])
  assert.deepEqual(s.elements[5], before.scenes[0].elements[5])
  assert.equal(breakGroup(v, sub), 'headline')
  assert.deepEqual(groupById(v, outer).members, ['headline', 'strap', 'brand'])
  assert.equal(breakGroup(v, outer), 'headline')
  assert.equal(s.groups, undefined)
  assert.deepEqual(
    s.elements.map((e) => e.id),
    order,
  )
  assert.deepEqual(v.cursor, before.cursor)
  assert.deepEqual(check(v).errors, [])
})
test('组合锁保护子层、组内锁阻止整体移动，结束锁定方可修改图层', () => {
  const v = demo(),
    s = v.scenes[0]
  const sub = createGroup(v, ['headline', 'strap'])
  const outer = createGroup(v, [sub, 'brand'])
  groupById(v, outer).locked = true
  assert.equal(inheritedLock(v, 'headline').id, outer)
  assert.throws(() => assertEditable(s, 'headline'), /解锁/)
  assert.throws(() => breakGroup(v, sub), /解锁/)
  assert.throws(() => moveTogether(v, [sub], 20, 20, 0), /解锁/)
  const unsafe = structuredClone(v)
  unsafe.scenes[0].elements[0].x++
  assert.throws(() => differences(v, unsafe, true), /解锁/)
  groupById(v, outer).locked = false
  s.elements[0].locked = true
  const snapshot = structuredClone(s.elements)
  assert.throws(() => moveTogether(v, [outer], 10, 10, 0), /解锁/)
  assert.deepEqual(s.elements, snapshot)
  assert.equal(hitVisual({ x: 10, y: 10, w: 80, h: 20, angle: Math.PI / 2 }, { x: 50, y: 53 }), true)
  assert.equal(hitVisual({ x: 10, y: 10, w: 80, h: 20, angle: Math.PI / 2 }, { x: 15, y: 22 }), false)
})
test('按帧选取鼠标空档，保留固定点击、转场和原动作时间及坐标', () => {
  const v = demo(),
    s = v.scenes[0]
  v.cursor.clicks[0].fixed = true
  v.cursor.motions[0].locked = true
  s.transition = { type: 'slide', direction: 'left', duration: 1, guide: true }
  const sub = createGroup(v, ['headline', 'strap'])
  const ids = leafIds(s, sub)
  const before = structuredClone(v)
  const slots = dragSlots(v, s, ids, 0, 'move')
  assert.equal(slots.length, 1)
  const [slot] = slots
  close(slot.start, Math.ceil(3.88 * v.fps) / v.fps)
  assert.ok(slot.start + slot.max <= 4.62 + 1e-8)
  const box = player.groupBox(v, sub, slot.start, api)
  const plan = suggestDrag(v, box, sub)
  plan.release = [940, 330]
  const m = appendDrag(v, box, plan, slot)
  assert.equal(v.cursor.motions[2], m)
  assert.equal(hasDrag(v, 'headline', m.start), true)
  assert.equal(hasDrag(v, 'headline', m.start - 0.01), false)
  assert.throws(() => breakGroup(v, sub), /解除绑定/)
  assert.throws(() => moveTogether(v, [sub], 4, 5, m.start), /动作手柄/)
  const path = samplePath(v, m)
  const grab = handles(m, path).find((h) => h.key === 'grip')
  assert.deepEqual(position(grab), absoluteGrip(box, m.grip))
  dragHandle(v, m, path, grab, box.w * 0.1, box.h * 0.2)
  close(m.grip[0], 0.6)
  close(m.grip[1], 0.36)
  const when = m.start + m.duration * 0.5
  const mid = player.path(v, m, api)(when)
  const [x, y] = m.from
  const [toX, toY] = m.to
  const dx = (y - toY) * 0.03,
    dy = (toX - x) * 0.03
  const oldEnd = structuredClone(m.to)
  pull(v, m, samplePath(v, m), when, dx, dy)
  const next = player.path(v, m, api)(when)
  close(next.x - mid.x, dx)
  close(next.y - mid.y, dy)
  assert.deepEqual(m.to, oldEnd)
  assert.deepEqual(m.from, [x, y])
  setEndpoint(v, m, 'to', [820, 365])
  assert.deepEqual(
    v.cursor.motions.filter((a) => a.id !== m.id),
    before.cursor.motions,
  )
  assert.deepEqual(v.cursor.clicks, before.cursor.clicks)
  for (const c of v.cursor.clicks) {
    const t = player.eventTime(c.at, v.fps)
    assert.deepEqual(position(player.motion(v, api)(t)), position(player.motion(before, api)(t)))
  }
  assert.deepEqual(check(v).errors, [])
})
test('六种拖拽效果有可用抓点、画外进出和放手后动画，创建无指针项目首个动作', () => {
  for (const effect in effects) {
    const v = demo(),
      s = v.scenes[0]
    delete v.cursor
    const box = player.groupBox(v, 'brand', 0, api)
    const plan = suggestDrag(v, box, 'brand')
    plan.effect = effect
    plan.grip = relativeGrip(box, [box.x + box.w / 4, box.y + box.h / 2])
    plan.release = [730, 330]
    if (['discard', 'snap'].includes(effect)) plan.landing = 'launch'
    const slot = dragSlots(v, s, ['brand'], 0.5, effect)[0]
    const m = appendDrag(v, box, plan, slot)
    assert.equal(v.cursor.gesture, 'auto')
    if (effect === 'enter') assert.ok(m.from[0] > v.width + box.w)
    if (effect === 'exit') assert.ok(m.to[0] > v.width + box.w)
    assert.deepEqual(check(v).errors, [], effect)
    const sample = player.motion(v, api)
    const mid = sample(m.start + m.duration / 2)
    assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.y))
    const view = player.objects(v, m.start + m.duration + 0.65, api)
    assert.equal(
      view.some((o) => o.id === 'brand'),
      !['discard', 'throw', 'exit'].includes(effect),
    )
    updateEffect(v, m, box, 'exit')
    assert.equal(m.landing, undefined)
    for (const side of ['left', 'up', 'right', 'down']) {
      setSide(v, m, box, side)
      assert.equal(inferSide(v, m.to), side)
      assert.deepEqual(beyond(v, box, m.grip, side), m.to)
    }
    updateEffect(v, m, box, 'move')
    assert.ok(m.to[1] < v.height && m.to[1] > 0)
  }
})
test('在同一剧情区间没有可容纳拖拽的间隙时返回空值，禁止压缩或移动旧动作', () => {
  const v = demo(),
    s = v.scenes[0]
  v.cursor.clicks.push({ id: 'fixed', at: 4.4, target: null, fixed: true })
  const before = structuredClone(v)
  assert.deepEqual(dragSlots(v, s, ['headline'], 0, 'move'), [])
  assert.deepEqual(v, before)
  v.cursor.locked = true
  const box = player.groupBox(v, 'headline', 0, api)
  assert.throws(
    () => appendDrag(v, box, suggestDrag(v, box, 'headline'), { start: 1, duration: 0.8, max: 1 }),
    /解锁/,
  )
})
test('绑定现有移动时仅开放同镜简单动作，含途经点、固定事件或跨转场时保留原轨迹', () => {
  const v = demo()
  assert.deepEqual(
    v.cursor.motions.map((m) => canBind(v, m)),
    [true, false, false, true, false, true],
  )
  v.cursor.clicks.push({ id: 'fixed', at: 0.45, fixed: true, target: null })
  assert.equal(canBind(v, v.cursor.motions[0]), false)
  v.scenes[0].transition = { type: 'slide', direction: 'left', duration: 1, guide: false }
  assert.equal(canBind(v, { start: 5.1, duration: 0.2, from: [50, 50], to: [200, 200] }), false)
  assert.equal(canBind(v, { start: 5.7, duration: 0.2, from: [50, 50], to: [200, 200] }), false)
  const box = player.groupBox(v, 'headline', 0, api)
  const action = { type: 'drag', target: 'headline', from: 'headline', to: 'launch', grip: [0.5, 0.5] }
  assert.throws(() => updateEffect(v, action, box, 'exit'), /解除终点/)
  assert.throws(() => updateEffect(v, action, box, 'enter'), /解除起点/)
  assert.equal(action.from, 'headline')
  assert.equal(action.to, 'launch')
})
test('固定途经点可以微调位置，但禁止无意改时、覆盖或拉动固定点击', () => {
  const v = demo(),
    m = v.cursor.motions[1]
  m.via[0] = { x: 535, y: 493, at: 0.8, fixed: true }
  const before = structuredClone(m)
  assert.throws(() => preset(m, 'line'), /固定/)
  assert.throws(() => editVia(m, 0, { x: 222, y: 330 }, 0.5), /固定/)
  assert.deepEqual(m, before)
  editVia(m, 0, { x: 515, y: 475 }, 0.8)
  assert.deepEqual(m.via[0], { x: 515, y: 475, at: 0.8, fixed: true })
  v.cursor.clicks.push({ id: 'protected-click', at: 2.75, target: null, fixed: true })
  assert.throws(() => pull(v, m, samplePath(v, m), 2.75, 15, 30), /点击/)
  assert.equal(m.bends, undefined)
})
test('局部拉线生成独立控制点，再次拖动保持固定点、邻段和点击不变', () => {
  const v = demo(),
    m = v.cursor.motions[1]
  const before = structuredClone(v)
  pull(v, m, samplePath(v, m), 2.95, 30, -30)
  const path = samplePath(v, m)
  const handle = handles(m, path).find((h) => h.key === 'bend')
  close(handle.guides[0].t, 2.6)
  close(handle.guides[1].t, 3.1)
  dragHandle(v, m, path, handle, 10, 5)
  assert.equal(m.bends[0].dx, 40)
  assert.equal(m.bends[0].dy, -25)
  assert.equal(m.bends.length, 1)
  for (const t of [1.2, 2.6, 3.1, 4.8, 6.57])
    assert.deepEqual(position(player.motion(v, api)(t)), position(player.motion(before, api)(t)))
  assert.deepEqual(check(v).errors, [])
})
