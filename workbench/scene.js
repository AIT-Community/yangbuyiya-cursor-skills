// 画面层：由 CFG 驱动的场景绘制，工作台预览与 MP4 导出共用同一份代码。
function createScene(ctx, CFG) {
  const W = CFG.width, H = CFG.height;
  const ACCENT = CFG.accent || '#2f81f7';
  const L = CFG.layout || {};
  const T = CFG.timing || {};
  const pt = (k) => Array.isArray(L[k]) ? { x: L[k][0], y: L[k][1] } : (L[k] || { x: 0, y: 0 });
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const easeOut = u => 1 - (1 - clamp(u)) ** 3;
  const appear = (t, at, dur = 0.45) => easeOut((t - at) / dur);
  const sceneAlpha = (t, s, e, fade = 0.35) => clamp((t - s) / fade) * clamp((e - t) / fade);
  function pop(t, at, dur = 0.5) {
    const u = clamp((t - at) / dur);
    return 1 + 0.12 * Math.sin(Math.PI * u) * (1 - u);
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function card(x, y, w, h, r = 18, glow = false) {
    ctx.save();
    ctx.shadowColor = glow ? 'rgba(47,129,247,0.45)' : 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = glow ? 34 : 24;
    ctx.shadowOffsetY = glow ? 0 : 12;
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#18253d'); g.addColorStop(1, '#101a2d');
    ctx.fillStyle = g; rr(x, y, w, h, r); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = glow ? 'rgba(143,194,255,0.85)' : 'rgba(148,163,184,0.22)';
    ctx.lineWidth = glow ? 2 : 1.2;
    rr(x, y, w, h, r); ctx.stroke();
    ctx.restore();
  }
  function text(str, x, y, size = 20, color = '#e8eef9', weight = 500, align = 'left') {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(str, x, y);
    ctx.textAlign = 'left';
  }
  function chip(cx, cy, w, label, alpha, glow = false, scale = 1) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(cx, cy); ctx.scale(scale, scale);
    ctx.fillStyle = glow ? 'rgba(47,129,247,0.28)' : 'rgba(22,32,51,0.92)';
    rr(-w / 2, -26, w, 52, 13); ctx.fill();
    ctx.strokeStyle = glow ? ACCENT : 'rgba(148,163,184,0.28)';
    ctx.lineWidth = glow ? 2 : 1;
    rr(-w / 2, -26, w, 52, 13); ctx.stroke();
    text(label, 0, 7, 20, glow ? '#b6d7ff' : '#dce6f6', 600, 'center');
    ctx.restore();
  }
  function background() {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0c1526'); g.addColorStop(0.55, '#0a1220'); g.addColorStop(1, '#070d18');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(148,163,184,0.055)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    const glow = ctx.createRadialGradient(640, 340, 40, 640, 340, 560);
    glow.addColorStop(0, 'rgba(47,129,247,0.14)');
    glow.addColorStop(1, 'rgba(47,129,247,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = ACCENT;
    ctx.beginPath(); ctx.arc(56, 48, 5, 0, Math.PI * 2); ctx.fill();
    text(CFG.tag || 'yangbuyiya', 72, 54, 20, '#e8eef9', 700);
    text('创作者档案', 210, 54, 15, '#93a4bf', 400);
    text('JAVA FULL-STACK  ·  SHANGHAI', W - 56, 54, 13, '#7e93b3', 500, 'right');
  }
  function sceneIntro(t, a, clickScale) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    const s = 0.94 + 0.06 * appear(t, 0, 0.9);
    ctx.translate(640, 260); ctx.scale(s, s); ctx.translate(-640, -260);
    text(CFG.tag || 'yangbuyiya', 640, 270, 76, '#f0f5ff', 700, 'center');
    text('Java 全栈开发者 · 技术创作者', 640, 322, 24, '#9fb6d8', 400, 'center');
    const BTN = pt('BTN');
    const press = clickScale(t - 1.2);
    ctx.save(); ctx.translate(BTN.x, BTN.y); ctx.scale(press, press);
    const g = ctx.createLinearGradient(-110, -28, 110, 28);
    g.addColorStop(0, '#2f81f7'); g.addColorStop(1, '#1d63d2');
    ctx.fillStyle = g; rr(-110, -28, 220, 56, 14); ctx.fill();
    text(t >= 1.2 ? '档案已打开 ✓' : '打开创作者档案', 0, 7, 18, '#fff', 600, 'center');
    ctx.restore();
    if (t >= 1.2 && t < 1.9) {
      const u = (t - 1.2) / 0.7;
      ctx.strokeStyle = `rgba(143,194,255,${(1 - u) * 0.65})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(BTN.x, BTN.y, 28 + u * 80, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }
  function sceneStack(t, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    const p = appear(t, 2.4, 0.6);
    ctx.save(); ctx.translate(0, (1 - p) * 18);
    card(80, 130, 470, 250, 20, t < 3.6);
    text('基本背景', 112, 174, 16, '#8fc2ff', 600);
    text('上海 · 闵行区', 112, 232, 34, '#f0f5ff', 700);
    text('Java 全栈开发', 112, 282, 26, '#dce6f6', 600);
    text('技术栈覆盖后端与前端', 112, 330, 16, '#93a4bf', 400);
    ctx.restore();
    card(580, 130, 620, 250, 20);
    text('常用技术栈', 612, 174, 16, '#8fc2ff', 600);
    text('从服务端到页面，一套打通', 612, 222, 20, '#dce6f6', 500);
    text('Java · Python · JavaScript', 612, 266, 18, '#93a4bf', 400);
    text('CSS · HTML', 612, 300, 18, '#93a4bf', 400);
    text('坐标：上海闵行区', 612, 344, 15, '#7e93b3', 400);
    const chips = [
      ['JAVA', 150, 'Java', 4.10], ['PYTHON', 170, 'Python', 7.30],
      ['JS', 210, 'JavaScript', 8.11], ['CSS', 140, 'CSS', 9.23],
      ['HTML', 150, 'HTML', 10.21],
    ];
    for (const [k, w, label, at] of chips) {
      const c = pt(k);
      chip(c.x, c.y, w, label, appear(t, at - 0.55, 0.4), t >= at && t < at + 0.75, pop(t, at, 0.45));
    }
    ctx.restore();
  }
  function sceneCloud(t, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    card(90, 130, 1100, 350, 22);
    text('主要平台  /  腾讯云开发者社区', 130, 182, 18, '#8fc2ff', 600);
    text('个人专栏 · 持续输出通俗技术教程', 130, 230, 30, '#f0f5ff', 700);
    text('2023 年度社区荣誉', 130, 278, 16, '#93a4bf', 400);
    const awards = [
      [420, 360, 460, '2023 年度', '最受欢迎创作者', 15.26],
      [860, 360, 460, '2023 年度', '优秀创作者', 17.65],
    ];
    for (const [cx, cy, w, kicker, title, at] of awards) {
      const al = appear(t, at - 0.9, 0.5);
      if (al <= 0.01) continue;
      ctx.save(); ctx.globalAlpha *= al;
      ctx.translate(cx, cy); ctx.scale(pop(t, at, 0.5), pop(t, at, 0.5));
      const glow = t >= at && t < at + 1.0;
      card(-w / 2, -62, w, 124, 16, glow);
      text(kicker, -w / 2 + 24, -22, 15, '#8fc2ff', 600);
      text(title, -w / 2 + 24, 24, 28, '#f0f5ff', 700);
      ctx.restore();
    }
    ctx.restore();
  }
  function scenePlatforms(t, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    const items = [
      ['GITEE', 'Gitee', 'yangbuyi', '开源 · Fork 学习', 19.98],
      ['CNBLOGS', '博客园', 'yby6', '从零玩转系列专栏', 21.64],
    ];
    for (const [k, name, id, desc, at] of items) {
      const c = pt(k);
      const al = appear(t, 19.0, 0.45);
      ctx.save(); ctx.globalAlpha *= al;
      const glow = t >= at && t < at + 0.9;
      card(c.x - 210, c.y - 130, 420, 260, 20, glow);
      text(name, c.x - 176, c.y - 74, 18, '#8fc2ff', 600);
      text(id, c.x - 176, c.y - 6, 40, '#f0f5ff', 700);
      text(desc, c.x - 176, c.y + 52, 16, '#93a4bf', 400);
      ctx.restore();
    }
    ctx.restore();
  }
  function sceneSeries(t, a, built) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    text('内容主打', 90, 150, 17, '#8fc2ff', 600);
    text('「从零玩转」系列', 90, 204, 38, '#f0f5ff', 700);
    text('把复杂讲简单，一步一步讲透', 90, 240, 17, '#93a4bf', 400);
    const dragSeg = built?.segments.find(s => s.type === 'drag');
    const GRAB = dragSeg?.fromP ?? pt('GRAB'), PIN = dragSeg?.pinP ?? pt('PIN');
    const body = t < (dragSeg?.startSec ?? 23.6)
      ? { x: GRAB.x - PIN.x, y: GRAB.y - PIN.y, angle: 0 }
      : (dragSeg?.sample(t).body || { x: GRAB.x, y: GRAB.y - PIN.y, angle: 0 });
    ctx.save();
    ctx.translate(body.x, body.y);
    ctx.rotate(body.angle);
    const moving = dragSeg && t >= dragSeg.startSec && t < dragSeg.durationEnd;
    card(-150, -80, 300, 160, 18, moving);
    text('《从零玩转微信支付》', 0, 4, 24, '#f0f5ff', 700, 'center');
    text('从接入到回调 · 全流程实操', 0, 44, 15, '#93a4bf', 400, 'center');
    ctx.fillStyle = ACCENT;
    ctx.beginPath(); ctx.arc(PIN.x, PIN.y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const list = [
      [420, 540, '微信扫码授权', 27.21],
      [860, 540, 'Uni-App 实战', 28.67],
    ];
    for (const [cx, cy, label, at] of list) {
      const al = appear(t, at - 0.35, 0.45);
      if (al <= 0.01) continue;
      ctx.save(); ctx.globalAlpha *= al;
      card(cx - 170, cy - 42, 340, 84, 14, t >= at && t < at + 0.8);
      text(label, cx, cy + 8, 22, '#dce6f6', 600, 'center');
      ctx.restore();
    }
    if (t >= 29.89) {
      const al = appear(t, 29.89, 0.4);
      ctx.save(); ctx.globalAlpha *= al;
      text('一步一步讲透', 640, 330, 26, '#8fc2ff', 700, 'center');
      ctx.restore();
    }
    ctx.restore();
  }
  function sceneMore(t, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    text('更多话题与开源学习', 90, 150, 18, '#8fc2ff', 600);
    const topics = [
      ['TOPIC1', 230, '程序人生', 31.65],
      ['TOPIC2', 230, 'EdgeOne', 32.65],
      ['TOPIC3', 250, 'DDoS 防护', 33.43],
    ];
    for (const [k, w, label, at] of topics) {
      const c = pt(k);
      chip(c.x, c.y, w, label, appear(t, at - 0.5, 0.4), t >= at && t < at + 0.8, pop(t, at, 0.45));
    }
    const forkAl = appear(t, 34.4, 0.4);
    ctx.save(); ctx.globalAlpha *= forkAl;
    text('在 Gitee 上 Fork 学习', 90, 505, 16, '#93a4bf', 500);
    ctx.restore();
    const forks = [
      ['FORK1', 'RuoYi-Cloud-Plus', 36.17],
      ['FORK2', 'AI 代码生成平台', 37.25],
    ];
    for (const [k, label, at] of forks) {
      const c = pt(k);
      const al = appear(t, at - 0.8, 0.45);
      if (al <= 0.01) continue;
      ctx.save(); ctx.globalAlpha *= al;
      const glow = t >= at && t < at + 0.9;
      card(c.x - 215, c.y - 50, 430, 100, 14, glow);
      text('Fork', c.x - 182, c.y - 10, 14, '#8fc2ff', 600);
      text(label, c.x - 182, c.y + 24, 22, '#f0f5ff', 700);
      ctx.restore();
    }
    ctx.restore();
  }
  function sceneTalk(t, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    card(220, 150, 840, 300, 24);
    text('腾讯云创作营 · 经验分享', 640, 210, 18, '#8fc2ff', 600, 'center');
    text('小白如何成为', 640, 285, 42, '#f0f5ff', 700, 'center');
    text('优秀技术创作者', 640, 345, 46, '#8fc2ff', 700, 'center');
    text('从零开始 · 持续输出 · 把复杂讲简单', 640, 405, 18, '#93a4bf', 400, 'center');
    ctx.restore();
  }
  function sceneClosing(t, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = a;
    const glow = t >= 44.9 && t < 45.5;
    card(180, 190, 920, 300, 26, glow);
    text('从零开始，把复杂讲简单', 640, 320, 46, '#f0f5ff', 700, 'center');
    text((CFG.tag || 'yangbuyiya') + ' · 我的创作主线', 640, 386, 24, '#8fc2ff', 600, 'center');
    text('Java 全栈  ·  上海闵行  ·  腾讯云开发者社区 / Gitee / 博客园', 640, 442, 16, '#93a4bf', 400, 'center');
    ctx.restore();
  }
  function drawTag(t, pose, built) {
    const [s, e] = CFG.tagRange || [3, 44];
    if (!CFG.tag || t < s || t > e) return;
    const fade = clamp((t - s) / 0.4) * clamp((e - t) / 0.4);
    const size = pose.size || CFG.size || 66;
    const anchor = evaluateLaggedTagAnchor(built.poseAt, t, { startSec: s });
    const label = CFG.tag;
    ctx.save();
    ctx.globalAlpha *= fade;
    ctx.font = '600 14px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    const tw = ctx.measureText(label).width;
    const x = anchor.x + 0.52 * size;
    const y = anchor.y + 0.54 * size;
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 6;
    ctx.fillStyle = ACCENT;
    rr(x, y, tw + 26, 30, 9); ctx.fill();
    ctx.shadowColor = 'transparent';
    text(label, x + 13, y + 20, 14, '#ffffff', 600);
    ctx.restore();
  }
  function drawSubtitle(t) {
    let cue = null;
    for (const c of CFG.cues || []) if (t >= c.start - 0.05 && t < c.end + 0.15) { cue = c; break; }
    if (!cue) return;
    ctx.save();
    ctx.font = '500 22px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    const tw = ctx.measureText(cue.text).width;
    const bw = Math.min(W - 120, tw + 56);
    const bx = (W - bw) / 2, by = 636;
    ctx.fillStyle = 'rgba(8, 13, 24, 0.82)';
    ctx.strokeStyle = 'rgba(148,163,184,0.2)';
    ctx.lineWidth = 1;
    rr(bx, by, bw, 50, 12); ctx.fill(); ctx.stroke();
    text(cue.text, W / 2, by + 33, 22, '#f0f5ff', 500, 'center');
    ctx.restore();
  }
  function render(t, built, opts = {}, clickScale = evalClickScale) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    background(t);
    sceneIntro(t, sceneAlpha(t, 0, 2.6, 0.4), clickScale);
    sceneStack(t, sceneAlpha(t, 2.3, 11.5, 0.4));
    sceneCloud(t, sceneAlpha(t, 11.3, 19.1, 0.4));
    scenePlatforms(t, sceneAlpha(t, 18.9, 22.9, 0.4));
    sceneSeries(t, sceneAlpha(t, 22.7, 31.3, 0.4), built);
    sceneMore(t, sceneAlpha(t, 31.1, 39.2, 0.4));
    sceneTalk(t, sceneAlpha(t, 39.0, 44.2, 0.4));
    sceneClosing(t, sceneAlpha(t, 44.0, 50.2, 0.4));
    if (opts.subtitle !== false) drawSubtitle(t);
    const pose = built.poseAt(t);
    if (opts.tag !== false) drawTag(t, pose, built);
    drawCursor(ctx, { ...pose, tSec: t, clickSec: built.clickAt(t) });
    return pose;
  }
  return { render, drawSubtitle, drawTag, rr, text, card, chip, appear, pop };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createScene };
