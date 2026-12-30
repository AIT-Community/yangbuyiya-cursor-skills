import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = key => readFileSync(new URL('../workbench/' + key, import.meta.url), 'utf8');
function runtime(which = 'player.js') {
  const context = { Path2D: class {} };
  for (const path of ['runtime.bundle.js', ...(which === 'player.js' ? ['review/runtime/hands.js'] : []),
    'review/runtime/' + which]) runInNewContext(read(path), context);
  return context;
}

const app = runtime();
const player = app.ReviewPlayer;
const xy = ([x, y]) => ({ x, y });
const near = (a, b, tolerance = 1e-6) =>
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < tolerance,
    JSON.stringify([a.x, a.y]) + ' != ' + JSON.stringify([b.x, b.y]));
const center = box => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const keyframes = (...pairs) => pairs.map(([time, value]) => ({ time, value }));
const leaf = (v, t, id = 'card') => player.frame(v, t).scene.elements.find(el => el.id === id);
const span = m => player.motionRange(m);

function project() {
  const drag = { id: 'move-group', type: 'drag', target: 'paper', start: .5, duration: 1,
    from: [0, 0], to: [670, 220], grip: [.74, .11], physics: 'swing' };
  const card = { id: 'card', type: 'card', x: 80, y: 144, w: 280, h: 144, fill: '#fffffa' };
  const title = { id: 'headline', type: 'title', text: '旅途', x: 100, y: 164, w: 120, h: 38,
    keyframes: { x: keyframes([0, 100], [2, 240]) } };
  const button = { id: 'action', type: 'button', text: '收藏', x: 100, y: 210, w: 130, h: 40 };
  const slot = { id: 'landing', type: 'card', x: 640, y: 222, w: 280, h: 144 };
  return {
    width: 960, height: 540, duration: 8, fps: 60,
    scenes: [
      { id: 'intro', start: 0, end: 4, background: '#ececef',
        groups: [
          { id: 'inner', name: '操作', members: [title.id, button.id] },
          { id: 'paper', name: '海报', members: ['inner', card.id] },
        ],
        elements: [card, title, button, slot] },
      { id: 'end', start: 4, end: 8, background: '#898aff',
        elements: [{ ...button, id: 'target', x: 620, y: 370, w: 260, h: 80 }] },
    ],
    cursor: { id: 'cursor', size: 64, gesture: 'auto', tag: { id: 'by', text: '演示者' }, motions: [drag] },
    cues: [{ id: 'cue', start: 3, end: 6, text: '过渡字幕' }],
  };
}

function canvas() {
  const log = [];
  const ctx = new Proxy({
    globalAlpha: 1,
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 120 }),
  }, { get: (o, k) => o[k] ?? ((...args) => log.push([k, ...args])) });
  return { ctx, log };
}

test('A4 未指定新手势的原工程与 2.0 旧播放器在全部 360 帧的姿态、名牌与热点一致', () => {
  const old = runtime('player-v2.js').ReviewPlayer;
  const v = JSON.parse(read('review/runtime/demo.json'));
  for (let n = 0; n < 360; n++) {
    const sample = p => {
      const { scene, pose, pointer, press, ripple, tag } = p.frame(v, n / 24);
      return JSON.stringify({ scene, pose, pointer, press, ripple, tag });
    };
    assert.equal(sample(player), sample(old));
  }
});

test('A5 组合抓点叠加镜头、弹性缩放、旋转而不漂移，内部动画继续独立播放', () => {
  const v = project();
  const m = v.cursor.motions[0];
  v.scenes[0].camera = { keyframes: { x: keyframes([0, 25], [2, 72]), zoom: keyframes([0, 1], [2, 1.12]) } };
  const untouched = structuredClone(v);
  const grab = player.gripBox(v, m.target, m.id);
  const contact = player.anchor(grab, m.grip);
  near(contact, player.frame(v, .5).pose);
  assert.ok(leaf(v, .91).angle > .01);
  const snapshots = [];
  for (let i = 30; i <= 90; i++) {
    const t = i / v.fps;
    const { scene, pose } = player.frame(v, t);
    const [, card, title] = scene.elements;
    assert.equal(card.id, 'card');
    near(pose, player.anchor(card, m.grip));
    const offset = (20 + 70 * t + title.w / (card.w / 280) / 2) / 280;
    near(center(title), player.anchor(card, [offset, (20 + 19) / 144]));
    snapshots.push(JSON.stringify([scene, pose]));
  }
  assert.equal(player.frame(v, .9).pose.gesture, 'fist');
  assert.equal(player.frame(v, 1.5).pose.gesture, 'open');
  near(player.frame(v, 1.5).pose, xy(m.to));
  for (let i = 90; i >= 30; i--) {
    const { scene, pose } = player.frame(v, i / v.fps);
    assert.equal(JSON.stringify([scene, pose]), snapshots[i - 30]);
  }
  assert.deepEqual(v, untouched);
});

test('A5 相继拖拽同组以新位置为基线，已绑定的点击和后续轨迹跟随第二次落点', () => {
  const v = project();
  const m = v.cursor.motions[0];
  m.physics = 'rigid';
  const next = { ...m, id: 'return', start: 2, duration: .75, grip: [.2, .8], to: [210, 200] };
  v.cursor.motions.push(next, { id: 'finish', start: 3, duration: .4, from: next.to, to: 'action' });
  v.cursor.clicks = [{ id: 'click', at: 3.42, target: 'action' }];
  const grabbed = player.gripBox(v, 'paper', next.id);
  near(grabbed, player.groupBox(v, 'paper', 1.51));
  near(player.anchor(grabbed, next.grip), player.frame(v, next.start).pose);
  assert.ok(Math.hypot(player.frame(v, 1.99).pose.x - player.frame(v, 2).pose.x,
    player.frame(v, 1.99).pose.y - player.frame(v, 2).pose.y) < 4);
  near(player.anchor(leaf(v, span(next).end), next.grip), xy(next.to));
  assert.equal(leaf(v, 2.35).angle, 0);
  assert.equal(leaf(v, 2.35).w, 280);
  const t = player.eventTime(3.42, v.fps);
  const pressed = player.frame(v, t);
  near(player.anchor(leaf(v, t, 'action')), pressed.pose);
  assert.equal(pressed.pose.gesture, 'point');
  assert.equal(pressed.elapsed, 0);
});

test('A5 精准、弹性、悬挂三种物理表现和离场策略对单元素、组合均有效', () => {
  for (const target of ['paper', 'card']) {
    const v = project(), m = v.cursor.motions[0];
    m.target = target;
    for (const physics of ['rigid', 'elastic', 'swing']) {
      m.physics = physics;
      const card = leaf(v, .85);
      assert.equal(card.w === 280, physics === 'rigid');
      assert.equal(card.angle === 0, physics === 'rigid');
      near(player.anchor(card, m.grip), player.frame(v, .85).pose);
    }
    m.effect = 'enter';
    m.from = [-400, 280];
    assert.equal(leaf(v, .3), undefined);
    near(player.frame(v, .5).pose, xy(m.from));
    near(player.anchor(leaf(v, .5), m.grip), xy(m.from));
    near(player.anchor(leaf(v, 1.9), m.grip), xy(m.to));
    m.effect = 'snap';
    m.landing = 'landing';
    near(center(leaf(v, 2)), center(leaf(v, 2, 'landing')));
    const order = player.objects(v, 2).map(o => o.id);
    assert.ok(order.indexOf('landing') < order.indexOf('card'));
    assert.ok(leaf(v, 1.55, 'landing').dockPulse > 0);
    assert.equal(leaf(v, 2, 'landing').dockPulse, undefined);
    m.effect = 'discard';
    assert.ok(leaf(v, 1.72).w < leaf(v, 1.5).w / 2);
    assert.equal(leaf(v, 1.9), undefined);
    delete m.landing;
    m.effect = 'exit';
    m.to = [1300, 330];
    assert.ok(leaf(v, 1.2));
    assert.equal(leaf(v, 2), undefined);
    assert.equal(v.scenes[0].elements.length, 4);
  }
});

test('A5 拖出后重入仅隐藏中间区间，重入抓点按动作生效前的实际尺寸反算', () => {
  const v = project(), exit = v.cursor.motions[0];
  Object.assign(exit, { effect: 'exit', to: [1320, 36] });
  const enter = { ...exit, effect: 'enter', id: 'in', start: 2.018, from: [-300, 100], to: [680, 100] };
  v.cursor.motions.push(enter);
  assert.ok(leaf(v, .7));
  assert.equal(leaf(v, 1.7), undefined);
  assert.equal(leaf(v, 2), undefined);
  const measured = player.gripBox(v, enter.target, enter.id);
  assert.equal(measured.w, 280);
  assert.equal(measured.h, 144);
  const t = player.eventTime(enter.start, v.fps);
  near(player.anchor(leaf(v, t), enter.grip), player.frame(v, t).pose);
  near(player.anchor(leaf(v, 3.7), enter.grip), xy(enter.to));
});

test('A5 镜头缩放、尺寸变化后按释放时的抓点吸附，自由吸附则轻微过冲并精确靠停', () => {
  for (const target of ['card', 'paper']) {
    const v = project(), m = v.cursor.motions[0];
    Object.assign(m, { effect: 'snap', landing: 'landing', target, physics: 'rigid' });
    const scene = v.scenes[0];
    scene.camera = { keyframes: { x: keyframes([0, 24], [4, -47]), zoom: keyframes([0, 1], [4, 1.26]) } };
    scene.elements[0].keyframes = { w: keyframes([0, 280], [1.5, 340]) };
    const slot = scene.elements.at(-1);
    slot.anchor = [.45, .3];
    slot.x -= 120;
    for (const t of [1.8, 2.1, 3]) near(center(leaf(v, t)), player.anchor(leaf(v, t, 'landing')));
    delete m.landing;
    delete scene.camera;
    assert.ok(leaf(v, 1.55).x > leaf(v, 1.5).x);
    near(leaf(v, 1.8), leaf(v, 1.5));
  }
});

test('A5 甩出先蓄力，释放后延续切向速度，物体独立飞离，手掌回弹', () => {
  const v = project(), m = v.cursor.motions[0];
  m.effect = 'throw';
  m.physics = 'rigid';
  m.arc = 0;
  m.to[1] = player.frame(v, .5).pose.y;
  const release = span(m).end;
  const samples = new Map();
  for (const flight of ['spin', 'straight', 'arc']) {
    m.flight = flight;
    const at = player.motion(v);
    assert.ok(at(.68).x < at(.5).x);
    near(at(release), xy(m.to));
    assert.ok(at(release).vx > 100);
    const body = leaf(v, release + .1);
    assert.ok(center(body).x > center(leaf(v, release)).x + 100);
    assert.ok(at(release + .1).x < center(body).x);
    assert.equal(leaf(v, release + .6), undefined);
    samples.set(flight, body);
  }
  assert.equal(samples.get('straight').angle, 0);
  assert.ok(samples.get('arc').y < samples.get('straight').y);
  assert.ok(samples.get('spin').angle > 0);
});

function withTransition(type, direction = 'left') {
  const v = project();
  const tr = { type, direction, duration: 1, guide: true };
  if (type === 'shared') Object.assign(tr, { source: 'action', target: 'target' });
  v.scenes[0].transition = tr;
  return v;
}

test('A6 各方向六种转场首尾归位，握紧期紧贴画面，名牌、字幕与指针均不重复绘制', () => {
  for (const type of ['slide', 'cover', 'reveal', 'card', 'throw', 'shared']) {
    for (const direction of ['left', 'right', 'up', 'down']) {
      const v = withTransition(type, direction);
      const saved = structuredClone(v);
      const current = player.frame(v, 4);
      near(current.pose, current.transition.contact);
      assert.equal(current.pose.gesture, 'fist');
      const source = player.frame(v, 3.5);
      const finish = player.frame(v, 4.5);
      near(source.pose, finish.pose);
      assert.equal(finish.transition, undefined);
      assert.ok(Math.abs(source.transition.a.angle) < 1e-8);
      assert.equal(source.transition.a.scale, 1);
      const reference = JSON.stringify(current);
      const { ctx, log } = canvas();
      let drawn = 0;
      const draw = app.ReviewHands.draw;
      app.ReviewHands.draw = (...args) => { drawn++; return draw(...args); };
      try { player.draw(ctx, v, 4, {}); } finally { app.ReviewHands.draw = draw; }
      assert.equal(drawn, 1);
      const count = label => log.filter(e => e[0] === 'fillText' && e[1] === label).length;
      assert.equal(count('演示者'), 1);
      assert.equal(count('过渡字幕'), 1);
      if (type === 'shared') assert.equal(count('收藏'), 1);
      assert.equal(JSON.stringify(player.frame(v, 4)), reference);
      assert.deepEqual(v, saved);
    }
  }
});

test('A6 分镜边界不是整帧时只读取左右镜内有效帧，遮挡保持在变换后的媒体局部坐标', () => {
  const v = withTransition('slide');
  v.scenes[0].end = v.scenes[1].start = 4.011;
  v.scenes.forEach((s, i) => s.elements.push({ id: 'clip' + i, type: 'video', asset: 'capture',
    x: 0, y: 0, w: 120, h: 80, inPoint: i ? 9 : 45, mask: { x: 3, y: 10, w: 20, h: 22 } }));
  for (const at of [3.6, 4.1, 4.41]) {
    const samples = [];
    const { ctx, log } = canvas();
    player.draw(ctx, v, at, { capture(el, t, source) { samples.push([t, source]); return { readyState: 2 }; } });
    assert.ok(log.some(([op, x, y, w, h]) => op === 'fillRect' && !x && !y && w === v.width && h === v.height),
      '平移分镜的亚像素拼缝需要不透明底色');
    assert.equal(samples.length, 2);
    for (const [i, [t, source]] of samples.entries()) {
      const s = v.scenes[i];
      assert.ok(t >= s.start && t < s.end);
      assert.equal(source, t - s.start + (i ? 9 : 45));
    }
    assert.equal(log.filter(e => e[0] === 'clip' && e[1] === 'evenodd').length, 2);
  }
});

test('A6 关闭手势引导保留原鼠标运动，无鼠标视频仍能完成场景过渡', () => {
  for (const type of ['slide', 'cover', 'reveal', 'card', 'throw', 'shared']) {
    const v = withTransition(type), tr = v.scenes[0].transition;
    tr.guide = false;
    const state = player.frame(v, 4);
    delete v.scenes[0].transition;
    assert.deepEqual(state.pose, player.frame(v, 4).pose);
    v.scenes[0].transition = tr;
    delete v.cursor;
    const { ctx, log } = canvas();
    player.draw(ctx, v, 4);
    assert.equal(player.frame(v, 4).pose, undefined);
    assert.equal(log.filter(e => e[0] === 'fillText' && e[1] === '过渡字幕').length, 1);
  }
});
