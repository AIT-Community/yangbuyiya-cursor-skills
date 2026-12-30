import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as runtime from '../assets/cursor/index.js';
import { buildMotion } from '../workbench/motion.js';

const viewport = { width: 1280, height: 720 };
const from = { x: 100, y: 100 }, to = { x: 900, y: 260 };
const layout = { A: [100, 100], B: to, C: [490, 330] };
const project = (options = {}) => ({
  ...viewport, layout, duration: 6, size: 80, clicks: [4],
  motions: [{ type: 'move', id: 'move', start: 2, duration: 2, from: 'A', to: 'B', ...options }],
});
const near = (p, q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6,
  `(${p.x}, ${p.y}) 与 (${q.x}, ${q.y}) 不重合`);

test('工作台把对象、坐标数组和布局锚点解析为路线，途经时间相对起点', () => {
  const first = { x: 270, y: 390, at: .31 }, last = { x: 680, y: 140, at: 1.47 };
  const options = { heading: 'travel', fromTiltDeg: 15, toTiltDeg: -30, turnSec: .22,
    minScale: .87, carry: [.1, .28], curve: 'strike' };
  const cfg = project({ ...options, via: [first, 'C', [last.x, last.y, last.at]] });
  const before = structuredClone(cfg);
  const built = buildMotion(cfg, runtime), [seg] = built.segments;
  const via = [first, { x: 490, y: 330 }, last];
  const ref = runtime.cursorMove({ ...options, from, to, viewport, size: 80, start: 2, duration: 2, via });
  assert.equal(seg.sample.motion, 'route');
  assert.deepEqual(seg.viaP, via);
  assert.deepEqual(seg.sample.contacts, [2 + first.at, 2 + last.at]);
  assert.equal(seg.durationEnd, 4);
  for (let i = 48; i >= 0; i--) assert.deepEqual(built.poseAt(2 + i / 24), ref(2 + i / 24));
  near(built.poseAt(2.31), first);
  near(built.poseAt(3.47), last);
  near(built.poseAt(4), to);
  assert.equal(built.clickAt(3.99), undefined);
  assert.equal(built.clickAt(4), 4);
  near(built.poseAt(4 + 4 / 30), to);
  assert.deepEqual(cfg, before);
});

test('定时途经点进入预览折线，经过很短的区间也不会漏点或越过下个动作', () => {
  const via = [{ x: 255, y: 370, at: .31 }, { x: 280, y: 300, at: .32 }, { x: 720, y: 80, at: 1.7 }];
  const cfg = project({ motion: 'route', timing: 'keyframes', maxTiltDeg: 12, via });
  cfg.motions.push({ type: 'move', start: 3, from: 'B', to: 'A', duration: .6 });
  const built = buildMotion(cfg, runtime), [seg] = built.segments;
  const path = built.samplePath(seg, 8);
  near(path[0], from);
  near(path.at(-1), seg.sample(3));
  for (const q of via.slice(0, 2)) assert.ok(path.some(p => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6));
  assert.ok(path.every(p => p.x < 720 && Math.abs(p.tiltDeg) <= 12));
  assert.deepEqual(built.samplePath(seg, 8), path);
});

test('没有显式时长时，预览使用底层动作的实际时长，空途经点保留普通移动', () => {
  for (const [options, mode] of [
    [{}, 'classic'], [{ via: [] }, 'classic'], [{ motion: 'route' }, 'route'],
    [{ via: [[285, 360]] }, 'route'], [{ motion: 'flight', path: 's' }, 'flight'],
  ]) {
    const cfg = project({ ...options, duration: undefined });
    const built = buildMotion(cfg, runtime), [seg] = built.segments;
    assert.equal(seg.sample.motion, mode);
    assert.equal(seg.duration, seg.sample.sfx.duration_sec);
    assert.equal(seg.durationEnd, 2 + seg.duration);
    near(built.samplePath(seg).at(-1), to);
    assert.equal(cfg.motions[0].duration, undefined);
  }
});

test('途经点、时间及路径模式冲突会明确报错', () => {
  for (const options of [
    { via: {} }, { via: [null] }, { via: ['未定义'] }, { via: [[1]] }, { via: ['A'] },
    { via: [[300, 500, 0]] }, { via: [[300, 500, 2]] }, { via: [[300, 500, .6], [400, 500, .5]] },
    { via: ['C'], path: 's' }, { via: ['C'], motion: 'flight' },
    { via: ['C'], heading: 'travel', maxTiltDeg: 5 },
    { via: ['C'], timing: 'keyframes', curve: 'strike' },
  ]) assert.throws(() => buildMotion(project(options), runtime), Error, JSON.stringify(options));
});

test('单文件内联运行与 Node 一致，旧工程拖拽第三项仍是停留时间', () => {
  const context = { ...runtime };
  runInNewContext(readFileSync(new URL('../workbench/motion.js', import.meta.url), 'utf8'), context);
  const cfg = project({ via: [[400, 500, .4]] });
  near(context.buildMotion(cfg).poseAt(2.4), { x: 400, y: 500 });
  const old = JSON.parse(readFileSync(new URL('../workbench/project.json', import.meta.url)));
  const built = context.buildMotion(old);
  assert.equal(built.segments.length, old.motions.length);
  const drag = built.segments.find(s => s.type === 'drag');
  assert.equal(drag.viaP[0].hold, .15);
  assert.equal(drag.durationEnd, 27.15);
  near(drag.sample(25.4), drag.viaP[0]);
  assert.equal(built.segments.find(s => s.id === 'm19').sample.motion, 'flight');
});
