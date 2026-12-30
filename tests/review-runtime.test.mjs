import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { check } from '../workbench/review/runtime/check.mjs';
import { initProject, inspect } from '../workbench/review/project.mjs';
import { act, read as readProject } from '../workbench/review/store.mjs';

const read = path => readFileSync(new URL('../workbench/' + path, import.meta.url), 'utf8');
const demo = () => JSON.parse(read('review/runtime/demo.json'));
function loadPlayer() {
  const sandbox = { Path2D: class {} };
  runInNewContext(read('runtime.bundle.js'), sandbox);
  runInNewContext(read('review/runtime/player.js'), sandbox);
  return sandbox.ReviewPlayer;
}

function invalid(update, expected) {
  const v = demo();
  update(v);
  const report = check(v);
  assert.equal(report.ok, false);
  assert.match(report.errors.join('\n'), expected);
}

test('AC24 交付声明、可编辑对象和组件能力可核对，缺少标题或 ID 冲突可定位', () => {
  const video = demo();
  assert.deepEqual(check(video), { ok: true, errors: [], warnings: [] });
  const player = loadPlayer();
  for (const scene of video.scenes) {
    const objects = player.objects(video, scene.start);
    for (const element of scene.elements) {
      const target = objects.find(o => o.id === element.id);
      assert.equal(target.x, element.x);
      assert.equal(target.w, element.w);
      assert.equal(target.text, element.text);
    }
  }
  invalid(v => v.scenes[0].elements.shift(), /可编辑元素 headline/);
  invalid(v => { v.scenes[1].elements[1].id = 'headline'; }, /重复.*headline/);
  invalid(v => { v.scenes[0].elements[0].text = ''; }, /intro.*headline.*文字/);
  invalid(v => { v.scenes[0].elements[0].x = v.width; }, /intro.*headline.*画面外/);
  invalid(v => { v.required.push('crane'); }, /自定义动画.*crane/);
  invalid(v => { v.scenes[0].elements.at(-1).component = 'unknown'; }, /crane.*组件/);
  invalid(v => { v.scenes[0].elements[2].anchor = [1.1, .3]; }, /launch.*锚点/);
  invalid(v => { v.scenes[2].end = v.duration + 1; }, /outro.*时间/);
  invalid(v => { v.cues[1].start = 2; }, /cue-2/);
});

test('每个播放帧至多一个分镜，拒绝部分重叠和从未显示的隐藏分镜', () => {
  invalid(v => { v.scenes[1].start = v.scenes[0].end - 1 / v.fps; }, /prism.*重叠.*intro/);
  invalid(v => {
    delete v.cursor;
    v.scenes[1].start = v.scenes[0].start;
  }, /prism.*重叠.*intro/);
  const video = demo();
  video.scenes[1].start += .5;
  assert.equal(check(video).ok, true);
});

test('命中以首个可见点击帧计算，绑定按钮改变位置后刷新采样，保留固定途经点', () => {
  const player = loadPlayer();
  const video = demo();
  const button = video.scenes[0].elements.find(e => e.id === 'launch');
  const at = player.eventTime(1.2, video.fps);
  assert.equal(at, 29 / 24);
  assert.equal(player.eventTime(at, video.fps), at);
  const before = player.motion(video)(at);
  assert.equal(before.x, button.x + button.w * button.anchor[0]);
  assert.equal(before.y, button.y + button.h * button.anchor[1]);
  button.x += 40;
  const after = player.motion(video)(at);
  assert.equal(after.x, before.x + 40);
  const via = player.motion(video)(1.8 + .8);
  assert.ok(Math.hypot(via.x - 535, via.y - 493) < 1e-6);
  invalid(v => { v.cursor.clicks[0].target = 'prism-action'; }, /不可见/);
  invalid(v => { v.cursor.motions[0].to = [920, 600]; }, /未命中目标 launch/);
  invalid(v => { v.cursor.motions[0].to = 'absent'; }, /hover.*锚点/);
  invalid(v => { v.cursor.motions[1].via[0][2] = 1.5; }, /途经时刻/);
});

test('画面、名牌和指针跳转回原帧可复现，抽取帧不改动视频，无鼠标分镜可以播放', () => {
  const video = demo(), source = structuredClone(video);
  const player = loadPlayer();
  function capture(t) {
    const events = [];
    const ctx = new Proxy({
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 100 }),
    }, {
      get: (ctx, prop) => ctx[prop] ?? ((...args) => events.push([prop, ...args])),
    });
    player.draw(ctx, video, t);
    return events;
  }
  const first = capture(2.2);
  const active = player.objects(video, 2.2);
  assert.ok(active.find(el => el.id === 'tag' && el.text === 'Cursor'));
  assert.ok(active.find(el => el.type === 'cursor'));
  assert.equal(capture(28/24).some(([key]) => key === 'arc'), false);
  assert.equal(capture(29/24).some(([key]) => key === 'arc'), true);
  for (const at of [6.2, 12, video.duration]) capture(at);
  assert.deepEqual(player.objects(video, 2.2), active);
  assert.deepEqual(capture(2.2), first);
  assert.deepEqual(video, source);
  delete video.cursor;
  assert.equal(check(video).ok, true);
  assert.ok(!player.objects(video, 0).find(el => el.type === 'cursor'));
  assert.ok(capture(2.2).some(([k, val]) => k === 'fillText' && val === video.cues[0].text));
});

test('检查图片、音频、缺失资源和工程目录边界，提示交付前处理隐私素材', t => {
  const root = mkdtempSync(join(tmpdir(), 'review-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const video = demo();
  video.audio = 'voice';
  video.scenes[0].elements.push({ id: 'cover', type: 'image', asset: 'picture', x: 10, y: 20, w: 50, h: 50 });
  video.assets = [
    { id: 'picture', path: 'assets/海报.png', type: 'image', private: true },
    { id: 'voice', path: 'audio/旁白.wav', type: 'audio' },
  ];
  assert.match(check(video, root).errors.join(' '), /海报.*缺失.*旁白.*缺失/);
  for (const prefix of ['assets', 'audio']) mkdirSync(join(root, prefix));
  // Here only file presence matters. Decoding is exercised in the export tests.
  for (const a of video.assets) writeFileSync(join(root, a.path), 'file');
  assert.equal(check(video, root).ok, true);
  assert.match(check(video, root).warnings[0], /picture/);
  video.assets[0].path = 'assets/../outside.png';
  assert.match(check(video, root).errors[0], /路径/);
  video.audio = 'picture';
  assert.match(check(video, root).errors.join(' '), /找不到音频/);
});

test('同名素材被替换时禁止发布、保留草稿和版本，导入不能静默重算已有摘要', t => {
  const base = mkdtempSync(join(tmpdir(), 'review-hash-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const video = demo();
  video.audio = 'voice';
  video.assets = [{ id: 'voice', path: 'audio/旁白.wav', type: 'audio' }];
  mkdirSync(join(base, 'audio'));
  writeFileSync(join(base, video.assets[0].path), 'original');
  const source = join(base, 'source.json');
  writeFileSync(source, JSON.stringify(video));
  const root = initProject(base, '视频', source);
  const initial = readProject(root);
  assert.match(inspect(root, video).errors.join(' '), /voice.*缺少.*摘要/);
  assert.match(initial.video.assets[0].sha256, /^[a-f0-9]{64}$/);
  const draft = structuredClone(initial.video);
  draft.scenes[0].elements[0].text = '新标题';
  const op = { projectId: initial.id, version: initial.version, draftRevision: initial.draftRevision };
  const saved = act(root, { ...op, type: 'draft', video: draft });
  const save = () => act(root, { ...op, type: 'save', draftRevision: saved.draftRevision });
  const audio = join(root, video.assets[0].path);
  writeFileSync(audio, 'replaced');
  assert.match(inspect(root).errors.join(' '), /voice.*旁白.*不一致/);
  assert.throws(save, /voice.*旁白.*不一致/);
  assert.deepEqual(readProject(root), saved);
  const exported = join(root, 'exported.json');
  writeFileSync(exported, JSON.stringify(initial.video));
  assert.throws(() => initProject(base, '副本', exported), /voice.*旁白.*不一致/);
  writeFileSync(audio, 'original');
  assert.equal(inspect(root).ok, true);
  assert.equal(save().version, 2);
});
