import test from 'node:test';
import assert from 'node:assert/strict';
import sketch from '../workbench/sketch.js';
import { cursorMove } from '../assets/cursor/index.js';

const { sketchViaPoints } = sketch;
const from = { x: 80, y: 360 }, to = { x: 1200, y: 360 };

test('直线、重复点和笔尖轻微抖动不产生额外途经点', () => {
  assert.deepEqual(sketchViaPoints(from, to, []), []);
  const stroke = Array.from({ length: 113 }, (_, i) => ({ x: 80 + i * 10, y: 360 + Math.sin(i) * 4 }));
  assert.deepEqual(sketchViaPoints(from, to, [from, from, ...stroke, to, to]), []);
});

test('手绘保留转折，反向绘制得到相同的点序，原始笔迹不变', () => {
  const a = { x: 250, y: 80 }, b = { x: 760, y: 590 };
  const stroke = Object.freeze([from, { x: 81, y: 361 }, a, a, b, { x: 1198, y: 364 }, to]);
  for (const points of [stroke, Object.freeze([...stroke].reverse())]) {
    assert.deepEqual(sketchViaPoints(from, to, points), [a, b]);
  }
});

test('画外入场和离场锚点不被手绘笔迹截断，密集笔迹最多保留 12 个内部点', () => {
  const start = { x: -80, y: 360 }, end = { x: 1360, y: 360 };
  const stroke = Array.from({ length: 1281 }, (_, x) => ({ x, y: 360 + 180 * Math.sin(x * Math.PI / 80) }));
  const via = sketchViaPoints(start, end, stroke);
  assert.ok(via.length > 1 && via.length <= 12);
  assert.ok(via.some(p => p.y < 190) && via.some(p => p.y > 530));
  assert.ok(via.every((p, i) => !i || p.x > via[i - 1].x));
  const move = cursorMove({ from: start, to: end, motion: 'route', via, size: 66, duration: 2 });
  for (const [t, p] of [[0, start], [2, end]]) {
    assert.equal(move(t).x, p.x);
    assert.equal(move(t).y, p.y);
  }
});

test('原地绕行及折返保留远端，重复笔迹不会产生相邻重合点', () => {
  const tip = { x: 860, y: 360 };
  assert.deepEqual(sketchViaPoints(from, from, [from, tip, tip, from]), [tip]);
  const mid = { x: 520, y: 360 };
  assert.deepEqual(sketchViaPoints(from, mid, [from, tip, mid]), [tip]);
});
