import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { findBrowser, withCanvas } from '../workbench/review/export-media.mjs';

const scripts = ['runtime.bundle.js', 'review/runtime/hands.js', 'review/runtime/player.js'].map(file =>
  readFileSync(new URL('../workbench/' + file, import.meta.url), 'utf8'));
const runtime = {};
for (const source of scripts) runInNewContext(source, runtime);
const hands = runtime.ReviewHands;
const movie = cursor => ({ fps: 24, cursor });
const drag = { id: 'card', type: 'drag', start: .3, duration: .8, grip: [.45, .2] };
const manual = ['point', 'open', 'half', 'fist', 'pinch', 'direct', 'pen'];
const pose = { x: 210, y: 140, size: 54, kind: 'grab', scale: .8, tiltDeg: -15 };
const plain = (video, t, input = pose) => ({ ...hands.sample(video, t, input) });

test('A4 原工程与经典模式保持原箭头和抓手，不改项目、热点或缩放', () => {
  const classic = { ...drag };
  delete classic.grip;
  const original = movie({ motions: [classic], clicks: [{ at: .1 }] });
  const copy = structuredClone(original);
  for (const t of [0, .1, .2, .3, .6, 1.1, 1.3]) {
    assert.deepEqual(plain(original, t), {});
    assert.deepEqual(plain(movie({ motions: [drag], gesture: 'classic' }), t), {});
  }
  assert.deepEqual(original, copy);
  assert.deepEqual(plain({ ...original, legacy: { type: 'creator-profile' } }, .5), {});
  const { drawCursor } = runtime;
  const calls = [];
  runtime.drawCursor = (_, options) => calls.push({ ...options });
  try {
    hands.draw(null, pose, 'claude');
    hands.draw(null, { ...pose, gesture: 'arrow' }, 'github');
  } finally { runtime.drawCursor = drawCursor; }
  assert.deepEqual(calls[0], { ...pose, theme: 'claude' });
  assert.deepEqual(calls[1], { ...pose, kind: 'arrow', gesture: 'arrow', theme: 'github' });
});

test('A4 没有点击就不伸食指，点击按反馈首帧表现，运动可单独覆盖全局手势', () => {
  const move = { id: 'visit', start: 0, duration: .9, from: [20, 20], to: 'launch' };
  const video = movie({ motions: [move], gesture: 'auto', clicks: [] });
  assert.deepEqual(plain(video, .9), {});
  assert.deepEqual(plain(video, 1.2), {});
  video.cursor.clicks.push({ id: 'click', target: 'launch', at: 1.2 });
  const frame = 29 / 24;
  assert.deepEqual(plain(video, frame), { gesture: 'point', gestureScale: 1 });
  assert.deepEqual(plain(video, frame + .27), {});
  assert.equal(plain(video, frame - .12).gesture, 'arrow');
  assert.ok(plain(video, frame - .12).gestureScale < 1);
  for (const gesture of [...manual, 'arrow']) {
    move.gesture = gesture;
    assert.deepEqual(plain(video, frame), { gesture });
  }
  move.gesture = 'classic';
  assert.deepEqual(plain(video, frame), {});
  video.cursor.gesture = 'fist';
  move.gesture = 'auto';
  assert.equal(plain(video, frame).gesture, 'point');
});

test('A4 拖拽按真实停留和每程时长收手、握紧、展开，连续拖拽不闪回箭头', () => {
  const m = { ...drag, via: [[120, 181, .18], { x: 192, y: 90, hold: .24 }] };
  const video = movie({ motions: [m] });
  const { start, end } = runtime.ReviewPlayer.motionRange(m);
  const at = t => plain(video, t);
  assert.equal(at(start - .09).gesture, 'open');
  assert.equal(at(start).gesture, 'half');
  assert.ok(at(start).gestureScale < 1);
  assert.ok(at(start + .125).gestureScale > 1);
  for (let t = start + .15; t < end - .105; t += .01) assert.equal(at(t).gripAmount, 1);
  for (let i = 0; i < 100; i++) {
    const t = start - .08 + i * .0015;
    assert.ok(at(t).gripAmount <= at(t + .0015).gripAmount);
    const u = end - .105 + i * .001;
    assert.ok(at(u).gripAmount >= at(u + .001).gripAmount);
  }
  assert.equal(at(end).gesture, 'open');
  assert.deepEqual(at(end + .21), {});
  video.cursor.motions.push({ ...drag, id: 'next', start: end + .15 });
  const times = Array.from({ length: 24 }, (_, i) => end - .08 + i * .014);
  const poses = times.map(at);
  assert.ok(poses.every(p => p.gesture && p.gesture !== 'arrow'));
  assert.deepEqual(times.reverse().map(at).reverse(), poses);
});

test('A4 转场引导复用抓手，强度只影响表现，释放不多占一帧', () => {
  const scene = movie({ motions: [] });
  for (const amount of [0, .25, .5, .75, 1]) {
    const hand = plain(scene, .2, { ...pose, guideGrip: amount });
    assert.equal(hand.gripAmount, amount);
  }
  assert.equal(plain(scene, .2, { guideGrip: 0, guideBlend: 0 }).gesture, 'arrow');
  const powers = ['subtle', 'natural', 'lively'].map(express =>
    plain(movie({ motions: [drag], express }), drag.start));
  assert.ok(powers[0].gestureScale > powers[1].gestureScale && powers[1].gestureScale > powers[2].gestureScale);
  assert.equal(new Set(powers.map(p => p.gripAmount)).size, 1);
  const short = movie({ gesture: 'auto', motions: [{ ...drag, start: .1, duration: .2, gesture: 'fist' }] });
  assert.equal(plain(short, .3).gesture, undefined);
  const previous = movie({ motions: [{ start: 0, duration: 1, gesture: 'pen' }] });
  assert.equal(plain(previous, 1.3, { guideGrip: 1 }).gesture, 'fist');
});

test('A4 事件采样与手势只共享热点，首个反馈帧和名牌坐标保持不变', () => {
  const video = JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url), 'utf8'));
  const classic = runtime.ReviewPlayer.frame(video, 29 / 24);
  video.cursor.gesture = 'auto';
  const touch = runtime.ReviewPlayer.frame(video, 29 / 24);
  assert.equal(touch.pose.gesture, 'point');
  assert.equal(touch.pose.x, classic.pose.x);
  assert.equal(touch.pose.y, classic.pose.y);
  assert.deepEqual(touch.tag, classic.tag);
  assert.equal(touch.press, classic.press);
  assert.ok(touch.ripple);
  assert.equal(runtime.ReviewPlayer.frame(video, 28 / 24).ripple, undefined);
});

test('A4 真实浏览器核对四套主题、七种造型、旋转边界和指尖命中，经典像素保持一致',
  { skip: !findBrowser(), timeout: 60000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-hands-'));
    t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const html = '<canvas width="340" height="340"></canvas>' +
      scripts.map(source => '<script>' + source + '\n</script>').join('') +
      '<script>window.__READY = true</script>';
    function inspect(gestures) {
      const canvas = document.querySelector('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const posed = { x: 170, y: 170, size: 112, shadow: false, tiltDeg: 0 };
      const fail = [];
      for (const gesture of [...gestures, 'classic', 'auto']) {
        const thumb = new OffscreenCanvas(88, 78).getContext('2d');
        thumb.translate(44, 39);
        ReviewHands.preview(thumb, gesture);
        const pix = thumb.getImageData(0, 0, 88, 78).data;
        let left = 88, right = 0, top = 78, bottom = 0;
        for (let i = 0; i < 88 * 78; i++) {
          if (pix[4 * i + 3] < 100) continue;
          const x = i % 88, y = Math.floor(i / 88);
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
        if (left >= right || top >= bottom || Math.abs(left + right - 87) > 10 || Math.abs(top + bottom - 77) > 10 ||
            left < 1 || right > 86 || top < 1 || bottom > 76 || thumb.getTransform().e !== 44) fail.push('preview ' + gesture);
      }
      for (const kind of ['arrow', 'grab']) {
        const raw = { ...posed, kind };
        ctx.clearRect(0, 0, 340, 340);
        drawCursor(ctx, raw);
        const reference = canvas.toDataURL();
        ctx.clearRect(0, 0, 340, 340);
        ReviewHands.draw(ctx, raw);
        if (canvas.toDataURL() !== reference) fail.push('classic ' + kind);
      }
      for (const [theme, colors] of Object.entries(CURSOR_THEMES)) {
        const expected = parseInt(colors.accentColor.slice(1), 16);
        for (const gesture of gestures) {
          for (const tiltDeg of [0, -32, 25]) {
            const input = Object.freeze({ ...posed, gesture, tiltDeg });
            ctx.clearRect(0, 0, 340, 340);
            ReviewHands.draw(ctx, input, theme);
            const { data } = ctx.getImageData(0, 0, 340, 340);
            const box = ReviewHands.bounds(input);
            let fill = 0, outline = 0, outside = 0;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i + 3] < 210) continue;
              const x = (i / 4) % 340, y = Math.floor(i / 4 / 340);
              if (x + 1 < box.x || x > box.x + box.w || y + 1 < box.y || y > box.y + box.h) outside++;
              const rgb = (data[i] << 16) + (data[i + 1] << 8) + data[i + 2];
              if (rgb === expected) fill++;
              if (rgb === 0xffffff) outline++;
            }
            const alpha = data[4 * (170 * 340 + 170) + 3];
            if (fill < 1200 || outline < 500 || outside || alpha < 180)
              fail.push({ theme, gesture, tiltDeg, fill, outline, outside, alpha });
            if (!ctx.getTransform().isIdentity) fail.push('transform ' + gesture);
          }
        }
      }
      return fail;
    }
    await withCanvas(dir, html, async (_, evaluate) => {
      const failures = await evaluate('(' + inspect.toString() + ')(' + JSON.stringify(manual) + ')');
      assert.deepEqual(failures, []);
    });
  });
