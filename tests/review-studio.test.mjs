import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { check } from '../workbench/review/runtime/check.mjs'
import { sharedElements } from '../workbench/review/runtime/studio-check.mjs'
import * as cursorAPI from '../assets/cursor/index.js'
import { initProject, here, inspect, runtimeInfo, trustedScript, json } from '../workbench/review/project.mjs'
import { read, act, version } from '../workbench/review/store.mjs'
import { digest } from '../workbench/review/store-io.mjs'
import { differences, merge } from '../workbench/review/store-diff.mjs'
import { upgradeProject } from '../workbench/review/upgrade.mjs'
import { exportVideo } from '../workbench/review/export.mjs'

const file = join(here, 'runtime/studio.json')
const studio = () => json(file)
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'cursor-studio-'))
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 4 }))
  return path
}
function operation(root, type, body = {}) {
  const { version, draftRevision, id: projectId } = read(root)
  return act(root, { type, version, draftRevision, projectId, ...body })
}

test('内置动效样片是真实可编辑工程，包含六种拖拽、六种转场和逐句音频', async (t) => {
  const root = initProject(temp(t), '周末出走', file)
  const v = read(root).video
  assert.deepEqual(inspect(root, v).errors, [])
  assert.deepEqual(inspect(root, v).warnings, [])
  assert.ok(v.scenes.every((scene) => scene.elements.some((element) => v.required.includes(element.id))))
  assert.equal(runtimeInfo(root, v).studio, true)
  assert.equal(v.cues.length, 7)
  assert.deepEqual(
    v.cues.map((c) => c.text),
    v.narration.lines.map((c) => c.text),
  )
  assert.equal(v.audio, v.assets[0].id)
  assert.deepEqual(
    new Set(v.cursor.motions.filter((m) => m.type === 'drag').map((m) => m.effect)),
    new Set(['move', 'snap', 'enter', 'exit', 'throw', 'discard']),
  )
  assert.equal(new Set(v.scenes.slice(0, -1).map((s) => s.transition.type)).size, 6)
  const copy = json(await exportVideo(root, v, { format: 'json', name: '检查', version: 1 }))
  assert.deepEqual(copy.cursor, v.cursor)
  assert.deepEqual(copy.scenes, v.scenes)
  assert.deepEqual(copy.narration, v.narration)
  assert.deepEqual(check(copy, root).errors, [])
  const prior = structuredClone(v)
  v.cursor.motions.find((m) => m.target === 'pass-group').grip = [0.32, 0.22]
  v.scenes[0].transition.duration = 0.7
  const changed = operation(root, 'edit', { video: v })
  assert.deepEqual(changed.video, prior)
  assert.deepEqual(changed.draft, v)
  operation(root, 'save')
  assert.equal(read(root).version, 2)
  assert.deepEqual(version(root, 1), prior)
  assert.deepEqual(version(root, 2), v)
})

test('拒绝跨镜组合、非法手势、抓取点、循环绑定与覆盖点击或释放动作的转场', () => {
  const broken = [
    [(v) => v.scenes[0].groups[0].members.push('view-art'), /不在本分镜/],
    [(v) => v.scenes[0].groups[0].members.push('pass-group'), /循环/],
    [(v) => v.scenes[0].groups[0].members.push('pass-card'), /成员重复/],
    [(v) => (v.cursor.gesture = 'custom'), /鼠标手势/],
    [(v) => (v.cursor.motions[0].gesture = 'invisible'), /手势/],
    [(v) => (v.cursor.motions[2].grip = [0.22, -0.1]), /抓取位置/],
    [(v) => (v.cursor.motions[2].to = 'pass-card'), /循环绑定/],
    [(v) => (v.cursor.motions[2].landing = 'pass-card'), /吸附或丢弃/],
    [(v) => (v.cursor.motions.find((m) => m.effect === 'snap').landing = 'pass-card'), /吸附或丢弃/],
    [(v) => (v.cursor.motions[2].duration = 2.1), /拖拽与转场/],
    [
      (v) => {
        delete v.cursor.motions[2].effect
        v.cursor.motions[2].duration = 2.1
      },
      /拖拽与转场/,
    ],
    [(v) => (v.cursor.clicks[0].at = 4.9), /点击.*与转场/],
    [(v) => (v.scenes[2].transition.duration = 14), /转场/],
    [(v) => (v.scenes[5].transition.target = 'pass-art'), /共享元素/],
    [(v) => (v.scenes[0].transition.component = 'custom'), /类型/],
    [(v) => (v.scenes.at(-1).transition = v.scenes[0].transition), /相邻/],
    [(v) => (v.scenes[1].groups = [null]), /组合/],
    [(v) => (v.scenes[1].transition.direction = 'random'), /方向/],
  ]
  for (const [mutate, expected] of broken) {
    const v = studio()
    mutate(v)
    assert.match(check(v, join(here, 'runtime')).errors.join('\n'), expected, mutate.toString())
  }
})

test('共享转场候选与校验同步排除已拖出的组合成员和透明帧，支持无指针分镜', () => {
  const v = studio()
  const [left, right] = v.scenes.slice(5)
  const tr = left.transition
  const available = (scene, before) =>
    sharedElements(v, scene, tr.duration, before, globalThis.ReviewPlayer, cursorAPI).map((el) => el.id)
  const errors = () => check(v, join(here, 'runtime')).errors.join('\n')
  assert.ok(available(left, true).includes(tr.source))
  assert.ok(!available(left, true).includes('send-washi'))
  tr.source = 'send-washi'
  assert.match(errors(), /共享元素/)
  tr.source = 'send-art'
  delete v.cursor
  for (const scene of v.scenes) if (scene.transition) scene.transition.guide = false
  assert.equal(errors(), '')
  const dest = right.elements.find((el) => el.id === tr.target)
  dest.opacity = 0
  assert.ok(!available(right, false).includes(tr.target))
  assert.match(errors(), /共享元素/)
  dest.keyframes = {
    opacity: [
      { time: right.start, value: 1 },
      { time: right.start + 0.2, value: 0 },
      { time: right.start + 0.3, value: 1 },
    ],
  }
  assert.ok(!available(right, false).includes(tr.target))
  assert.match(errors(), /共享元素/)
  dest.keyframes.opacity[1].value = 0.5
  assert.ok(available(right, false).includes(tr.target))
  assert.equal(errors(), '')
})

test('组合锁保护子层、抓点和回改合并，单独解锁之后才允许再改并保存', (t) => {
  const root = initProject(temp(t), '保护', file)
  const v = read(root).video
  const edited = structuredClone(v)
  edited.scenes[0].elements.find((e) => e.id === 'pass-arrival').text = '月亮湾'
  const diff = differences(v, edited)
  v.scenes[0].groups[1].locked = true
  operation(root, 'edit', { video: v })
  operation(root, 'save')
  assert.throws(() => merge(v, null, [], diff, 'candidate'), /解锁/)
  const indirect = structuredClone(v)
  indirect.cursor.motions[2].grip = [0.5, 0.5]
  assert.throws(() => operation(root, 'edit', { video: indirect }), /解锁/)
  delete indirect.scenes[0].groups[1].locked
  assert.throws(() => operation(root, 'edit', { video: indirect }), /解锁/)
  delete v.scenes[0].groups[1].locked
  operation(root, 'edit', { video: v })
  operation(root, 'edit', { video: indirect })
  const saved = operation(root, 'save')
  assert.deepEqual(saved.video.cursor.motions[2].grip, [0.5, 0.5])
})

test('就地标注携带独立的批次要求、组合和本地帧，保留原始提示词与截图', (t) => {
  const root = initProject(temp(t), '标注', file)
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0msAAAAASUVORK5CYII='
  const directive = '保留原来的手势和旁白'
  const req = {
    prompt: '向上移一点',
    anchor: {
      sceneId: 'pass',
      time: 2.8,
      localTime: 2.8,
      frame: 84,
      elementId: 'pass-group',
      actionId: 'carry-1',
    },
    shots: { original: png, annotated: png },
  }
  const other = {
    ...req,
    prompt: '点击停久一点',
    anchor: { sceneId: 'pass', time: 32 / 30, frame: 32, localTime: 32 / 30, actionId: 'select-1' },
  }
  assert.throws(() => operation(root, 'submit', { requests: [req], directive: { html: 'bad' } }), /统一要求/)
  const state = operation(root, 'submit', { requests: [req, other], directive })
  assert.equal(state.items.length, 2)
  const batch = state.items[0].batch
  assert.equal(json(join(root, 'annotations', batch, 'index.json')).directive, directive)
  for (const [i, r] of state.items.entries()) {
    const file = json(join(root, r.requestFile))
    assert.equal(file.prompt, [req, other][i].prompt)
    assert.equal(file.directive, directive)
    assert.deepEqual(file.anchor, [req, other][i].anchor)
    assert.equal(readFileSync(join(root, r.shots.original)).toString('base64'), png.split(',')[1])
  }
  const item = operation(root, 'claim', { id: state.items[0].id })
  assert.equal(item.items[0].directive, directive)
})

function v2(t, dual) {
  const root = initProject(temp(t), '旧版')
  const f = join(root, 'project.json')
  const index = json(f)
  const rt = join(root, 'runtime')
  unlinkSync(join(rt, 'hands.js'))
  copyFileSync(join(here, 'runtime/player-v2.js'), join(rt, 'player.js'))
  const scripts = ['runtime.bundle.js', 'player.js']
  writeFileSync(
    join(rt, 'manifest.json'),
    JSON.stringify({ api: 1, version: 2, mode: 'full', dual, scripts }),
  )
  index.engineVersion = index.history[0].engineVersion = 2
  if (dual) {
    const bytes = readFileSync(join(here, 'runtime/player-v1.js'))
    writeFileSync(join(rt, 'player-v1.js'), bytes)
    index.previousPlayerHash = digest(bytes)
    index.history[0].engineVersion = 1
    const current = read(root).video
    current.runtime = 2
    const data = JSON.stringify(current)
    writeFileSync(join(root, 'versions', 'current.json'), data)
    index.history.push({
      ...index.history[0],
      version: 2,
      parent: 1,
      file: 'versions/current.json',
      hash: digest(data),
      engineVersion: 2,
    })
    index.version = 2
  }
  writeFileSync(f, JSON.stringify(index))
  return root
}

for (const dual of [false, true])
  test('升级副本保留' + (dual ? '一、二代混合' : '第二代') + '播放器和历史，原件不改', (t) => {
    const old = v2(t, dual)
    const state = read(old),
      prior = readFileSync(join(old, 'project.json'))
    assert.equal(runtimeInfo(old, state.video).version, 2)
    assert.equal(runtimeInfo(old, state.video).studio, false)
    const modern = structuredClone(state.video)
    modern.cursor.gesture = 'auto'
    assert.throws(() => operation(old, 'edit', { video: modern }), /升级/)
    assert.equal(upgradeProject(old).to, 3)
    const { root } = upgradeProject(old, { apply: true })
    assert.notEqual(read(root).id, state.id)
    assert.equal(read(root).sourceId, state.id)
    assert.equal(runtimeInfo(root, read(root).video).studio, true)
    const latest = read(root).version
    for (let n = 1; n <= state.version; n++) {
      const renderer = dual ? n : 2
      const original = version(old, n)
      assert.deepEqual(version(root, n), original)
      assert.equal(runtimeInfo(root, original).version, renderer)
      assert.deepEqual(
        trustedScript(root, 'player.js', original),
        readFileSync(join(here, 'runtime/player-v' + renderer + '.js')),
      )
      const restored = operation(root, 'restore', { target: n })
      assert.equal(restored.engineVersion, renderer)
      assert.equal(runtimeInfo(root, restored.video).studio, false)
      assert.equal(operation(root, 'restore', { target: latest }).engineVersion, 3)
    }
    assert.deepEqual(readFileSync(join(old, 'project.json')), prior)
    writeFileSync(join(root, 'runtime/player-v2.js'), 'altered')
    assert.throws(() => operation(root, 'restore', { target: state.version }), /旧播放器/)
    assert.equal(runtimeInfo(root, read(root).video).studio, true)
  })

test('快速运镜、甩出及转场期间，水平名牌跟随指针，保留有限弹性', () => {
  const ctx = { Path2D: class {} }
  for (const key of ['../runtime.bundle.js', 'runtime/hands.js', 'runtime/player.js'])
    runInNewContext(readFileSync(join(here, key), 'utf8'), ctx)
  const video = studio()
  const { dx, dy } = video.cursor.tag
  for (let frame = 0; frame < video.duration * video.fps; frame++) {
    const { pose, tag, pointer, transition } = ctx.ReviewPlayer.frame(video, frame / video.fps)
    if (
      transition &&
      pose.guideGrip >= 0.95 &&
      ['slide', 'reveal', 'cover', 'shared'].includes(transition.type)
    ) {
      assert.ok(
        pointer.x >= 0 &&
          pointer.y >= 0 &&
          pointer.x + pointer.w <= video.width &&
          pointer.y + pointer.h <= video.height,
        '转场握紧时手势被裁切，第 ' + frame + ' 帧',
      )
    }
    assert.ok(
      Math.hypot(tag.x - pose.x - dx, tag.y - pose.y - dy) <= pose.size * 0.32 + 0.0001,
      '名牌脱离手势，第 ' + frame + ' 帧',
    )
  }
})
