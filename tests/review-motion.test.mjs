import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as api from '../assets/cursor/index.js';
import { check } from '../workbench/review/runtime/check.mjs';

const read = key => readFileSync(new URL('../workbench/' + key, import.meta.url), 'utf8');
const demo = () => JSON.parse(read('review/runtime/demo.json'));
const sandbox = { Path2D: class {} };
for (const file of ['runtime.bundle.js', 'review/runtime/player.js']) runInNewContext(read(file), sandbox);
const player = sandbox.ReviewPlayer;
const keys = (...pairs) => pairs.map(([time, value]) => ({ time, value }));
const near = (a, b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
function invalid(video, re) {
  const report = check(video);
  assert.equal(report.ok, false);
  assert.match(report.errors.join(' '), re);
}

function draw(video, t, images) {
  const events = [];
  const ctx = new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 200 }),
  }, { get: (o, key) => o[key] ?? ((...args) => events.push([key, ...args])) });
  player.draw(ctx, video, t, images);
  return events;
}

test('AC03、AC33 非整帧事件以反馈首帧移动锚点为准，按压不回写布局，波纹不追随后续运动', () => {
  const v = demo();
  const button = v.scenes[0].elements.find(el => el.id === 'launch');
  button.keyframes = { x: keys([0, 0], [2, 480]), w: keys([0, 200], [2, 248]), y: keys([0, 200], [2, 296]) };
  v.assets.push({ id: 'tap', path: 'audio/tap.wav', type: 'audio' });
  const click = Object.assign(v.cursor.clicks[0], { sound: 'tap', soundOffset: -.01 });
  const before = structuredClone(v);
  const t = 29 / 24;
  const previous = player.frame(v, 28 / 24), state = player.frame(v, t);
  assert.equal(check(v).ok, true);
  assert.equal(previous.click, undefined);
  assert.equal(previous.press, 1);
  assert.equal(previous.ripple, undefined);
  assert.equal(state.click.at, 1.2);
  assert.equal(state.elapsed, 0);
  assert.ok(state.press < 1);
  const aim = { x: 290 + 229 * button.anchor[0], y: 258 + button.h * button.anchor[1] };
  near(state.pose, aim);
  near(state.ripple, aim);
  near(globalThis.ReviewPlayer.frame(v, t, api).pose, aim);
  const painted = draw(v, t).find(e => e[0] === 'arc');
  near({ x: painted[1], y: painted[2] }, aim);
  const next = player.frame(v, 30 / 24);
  assert.notEqual(next.pose.x, aim.x);
  near(next.ripple, aim);
  assert.deepEqual(v, before);

  button.keyframes.x[1].value += 96;
  assert.equal(player.frame(v, t).pose.x, aim.x + 58);
  click.at = 1.3;
  assert.equal(player.frame(v, t).click, undefined);
  const moved = player.eventTime(click.at, v.fps);
  near(player.motion(v)(moved), player.anchor(player.sampleElement(button, moved)));
  click.ripple = false;
  assert.equal(draw(v, moved).some(e => e[0] === 'arc'), false);
  click.soundOffset = -2;
  invalid(v, /音效偏移/);
  click.soundOffset = 0;
  button.opacity = 0;
  invalid(v, /完全透明|不可见/);
  delete button.opacity;
  button.end = 1.3;
  for (const frames of Object.values(button.keyframes)) frames[1].time = 1.3;
  invalid(v, /不可见/);
});

test('AC04、AC05 可见区间左闭右开，颜色与数值独立插值，名牌按偏移跟随且可删除', () => {
  const v = demo(), title = v.scenes[0].elements[0];
  Object.assign(title, {
    start: .5, end: 3, locked: true,
    keyframes: { x: keys([.5, -1000], [2, 2000]), size: keys([1, 40], [2, 120]),
      color: keys([1, '#000'], [2, '#fff']), opacity: keys([1, .25], [2, .75]) },
  });
  title.keyframes.size[0].fixed = true;
  const tag = Object.assign(v.cursor.tag, { start: .5, end: 3 });
  const at = t => player.objects(v, t).find(el => el.id === title.id);
  assert.equal(check(v).ok, true);
  assert.equal(at(0), undefined);
  assert.equal(at(1.5).size, 80);
  assert.ok(Math.abs(at(1.5).x - 1000) < 1e-8);
  assert.equal(at(1.5).y, title.y);
  assert.equal(at(1.5).locked, true);
  assert.equal(at(1.5).color, '#808080ff');
  assert.equal(at(1.5).opacity, .5);
  assert.equal(player.frame(v, .5).scene.elements[0].size, 40);
  assert.equal(player.frame(v, 2.75).scene.elements[0].size, 120);
  assert.equal(player.frame(v, 3).scene.elements.some(e => e.id === title.id), false);
  assert.equal(player.frame(v, .49).tag, undefined);
  assert.equal(player.frame(v, 3).tag, undefined);
  const before = player.frame(v, 2);
  tag.dx += 28;
  assert.equal(player.frame(v, 2).tag.x, before.tag.x + 28);
  delete v.cursor.tag;
  assert.deepEqual(player.frame(v, 2).pose, before.pose);
  title.keyframes.size[1].time = 1;
  invalid(v, /关键帧/);
  title.keyframes.size[1].time = 4;
  invalid(v, /关键帧/);
  title.keyframes.size[1].time = 2;
  title.keyframes.x = keys([.5, -2000], [3, -1000]);
  invalid(v, /画面外/);
});

test('AC31 折返拉线仅作用在选定时间范围，保留定时点与邻段，显式解绑后可自由移动', () => {
  const v = demo();
  const m = v.cursor.motions[1];
  m.via = [{ x: 500, y: 240, at: .4, fixed: true }, [860, 460, .8], [500, 240, 1.2]];
  const sample = player.path(v, m);
  const times = [0, .4, .63, .8, 1.01, 1.2, 1.43, m.duration];
  const before = times.map(t => sample(m.start + t));
  m.bends = [{ from: .8, to: 1.2, at: 1.01, dx: -10, dy: 24 }];
  assert.equal(check(v).ok, true);
  const after = player.path(v, m);
  assert.deepEqual([...after.contacts], [.4, .8, 1.2].map(t => m.start + t));
  times.forEach((t, i) => {
    const p = before[i];
    near(after(m.start + t), t === 1.01 ? { x: p.x - 10, y: p.y + 24 } : p);
  });
  m.bends[0].from = .1;
  invalid(v, /跨过定时/);
  delete m.bends;
  v.cursor.motions[0].to = [96, 452]; // A v1 click inside the button but away from the named anchor.
  assert.equal(check(v).ok, true);
  v.cursor.motions[0].to = [84, 452];
  invalid(v, /未命中/);
  v.cursor.clicks[0].target = null;
  assert.equal(check(v).ok, true);
});

test('AC17 惯性拖拽按每程时长与停留采样，27.15 秒松手，八字和 S 形保留原姿态', () => {
  const cfg = JSON.parse(read('project.json'));
  const motions = ['drag', 'm19', 'fig8'].map(id => cfg.motions.find(m => m.id === id));
  const [drag, flight, eight] = motions;
  drag.from = cfg.layout.GRAB;
  flight.from = cfg.layout.FORK2;
  drag.target = 'paper';
  const v = {
    width: 1280, height: 720, fps: 24, duration: 50, required: ['paper'],
    cursor: { id: 'p', motions },
    scenes: [{ id: 's', start: 0, end: 50, elements: [
      { id: 'paper', type: 'card', x: 190, y: 290, w: 300, h: 160 },
    ] }],
  };
  assert.equal(check(v).ok, true);
  assert.equal(player.motionRange(drag).end, 27.15);
  const at = player.motion(v);
  assert.equal(at(23).kind, 'arrow');
  assert.equal(at(23.6).kind, 'grab');
  near(at(25.4), { x: 660, y: 290 });
  for (const t of [24, 25.3, 26.25, 27.15, 28]) {
    const state = player.frame(v, t), el = state.scene.elements[0], angle = el.angle;
    near(state.pose, { x: el.x + 150 + Math.sin(angle) * 80, y: el.y + 80 - Math.cos(angle) * 80 });
  }
  assert.equal(at(27.15).kind, 'arrow');
  for (let i = 651; i < 658; i++) assert.equal(player.frame(v, i / 24).pose.kind, i === 651 ? 'grab' : 'arrow');
  near(at(eight.start + eight.duration), { x: 980, y: 380 });
  const spin = api.cursorFigureEight({ ...eight, origin: { x: 980, y: 380 } });
  near(at(41.2), spin(41.2));
  assert.ok(Math.abs(at(39.5).tiltDeg) > 1);
  flight.start = 27.14;
  invalid(v, /重叠/);
});

test('AC17 缩放和移动镜头使用同一画布坐标命中按钮，定时途经点和字幕保持屏幕位置', () => {
  const v = demo();
  const scene = v.scenes[0], button = scene.elements.find(el => el.id === 'launch');
  const before = player.path(v, v.cursor.motions[1])(2.6);
  scene.camera = { x: 3, y: -80, zoom: 1, keyframes: {
    zoom: keys([0, 1], [2, 1.25]), x: keys([0, 0], [2, 48]),
  } };
  button.keyframes = { x: keys([0, 20], [2, 68]) };
  const t = 29 / 24;
  const view = player.camera(v, t);
  const el = player.objects(v, t).find(el => el.id === button.id);
  assert.equal(view.x, 29);
  assert.equal(el.x, 49 * view.zoom + 29);
  assert.equal(el.w, button.w * view.zoom);
  assert.equal(el.size, button.size * view.zoom);
  near(player.frame(v, t).pose, player.anchor(el));
  near(player.path(v, v.cursor.motions[1])(2.6), before);
  assert.equal(check(v).ok, true);
  delete v.cursor;
  assert.equal(player.objects(v, t).find(el => el.id === button.id).x, el.x);
  scene.camera.keyframes.zoom[0].value = 0;
  invalid(v, /镜头/);
  scene.camera.keyframes.zoom[0].value = 1;
  scene.camera.keyframes.x = keys([0, 3000], [2, 4000]);
  invalid(v, /画面外/);
});

test('AC32 音频与视频按入点和片段原速播放，越界或无法稳定遮挡时拒绝交付', () => {
  const clip = { id: 'clip', type: 'video', asset: 'film', x: 10, y: 20, w: 300, h: 240,
    start: 2, end: 7, inPoint: 55, mask: [{ x: 3, y: 12, w: 50, h: 60 }] };
  const v = { width: 640, height: 360, fps: 24, duration: 10, required: [],
    scenes: [{ id: 's', start: 0, end: 10, elements: [clip] }],
    assets: [{ id: 'film', type: 'video', path: 'assets/screen.mp4', duration: 60 },
      { id: 'narr', type: 'audio', path: 'audio/voice.wav', duration: 8 }],
    audio: 'narr', audioClip: { start: 4, end: 9, inPoint: 3 },
  };
  assert.equal(check(v).ok, true);
  const samples = [];
  const images = { film: (el, t, source) => { samples.push([el.id, t, source]); return 'pixel'; } };
  draw(v, 1, images);
  const events = draw(v, 3.5, images);
  draw(v, 7, images);
  assert.deepEqual(samples, [['clip', 3.5, 56.5]]);
  assert.ok(events.some(e => e.join(',') === 'drawImage,pixel,0,0,300,240'));
  assert.ok(events.some(e => e.join(',') === 'fillRect,3,12,50,60'));
  clip.inPoint += 1;
  invalid(v, /视频入点/);
  clip.inPoint -= 1;
  v.audioClip.inPoint = 4;
  invalid(v, /音频片段/);
  v.audioClip.inPoint = 3;
  clip.mask = { x: 290, y: 0, w: 20, h: 50 };
  invalid(v, /遮挡/);
  clip.mask.x = 0;
  clip.keyframes = { w: keys([2, 100], [6, 200]) };
  invalid(v, /固定宽高/);
});
