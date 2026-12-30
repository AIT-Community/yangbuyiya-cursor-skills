// 通用鼠标轨迹构建器：由 project.json 驱动，浏览器内联与 Node 渲染共用。
// 依赖运行库全局函数：cursorMove / cursorFigureEight / dragSwing。
function resolvePoint(v, layout) {
  if (!v) return { x: 0, y: 0 };
  if (typeof v === 'string') {
    const p = layout[v];
    if (!p) throw Error('未定义的布局锚点: ' + v);
    return Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y };
  }
  return Array.isArray(v) ? { x: v[0], y: v[1] } : { x: v.x, y: v.y };
}

// 普通移动的第三项是相对起点的到达时间。拖拽仍按每一段的停留时间解析。
function resolveMoveVia(via = [], layout) {
  if (!Array.isArray(via)) throw RangeError('移动途经点需要使用数组');
  return via.map((v, i) => {
    if (!v) throw RangeError('移动途经点 ' + (i + 1) + ' 不能为空');
    const point = resolvePoint(v, layout);
    const at = Array.isArray(v) ? v[2] : typeof v === 'string' ? undefined : v.at;
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
      throw RangeError('请检查移动途经点 ' + (i + 1) + ' 的坐标');
    return at === undefined ? point : { ...point, at };
  });
}

function buildMotion(cfg, rt) {
  const R = rt || globalThis;
  const viewport = { width: cfg.width, height: cfg.height };
  const size = cfg.size || 66;
  const layout = cfg.layout || {};
  const starts = (m) => (m.type === 'drag' ? m.at : m.start) || 0;
  const sorted = [...cfg.motions].sort((a, b) => starts(a) - starts(b));
  const segments = sorted.map((m, i) => {
    const next = sorted[i + 1];
    const endAt = next ? starts(next) : cfg.duration;
    const base = {
      ...m,
      startSec: starts(m),
      endSec: endAt,
      fromP: m.from ? resolvePoint(m.from, layout) : null,
      toP: m.to ? resolvePoint(m.to, layout) : null,
      originP: m.origin ? resolvePoint(m.origin, layout) : null,
      pinP: m.pin ? resolvePoint(m.pin, layout) : { x: 0, y: -80 },
    };
    if (m.type === 'drag') {
      const via = (m.via || []).map(v => {
        const p = resolvePoint(v, layout);
        return { x: p.x, y: p.y, hold: Array.isArray(v) ? (v[2] || 0) : (v.hold || 0) };
      });
      const sampler = R.dragSwing({
        from: base.fromP, via, to: base.toP, pin: base.pinP,
        at: m.at, duration: m.duration, arc: m.arc ?? -0.09,
        tilt: m.tilt ?? 30, swing: m.swing ?? 0.33, settle: m.settle ?? 0.075,
      });
      base.sample = (t) => ({ size: m.size || size, ...sampler.sample(t), kind: 'grab' });
      base.durationEnd = sampler.end;
      base.viaP = via;
      base.rig = sampler;
    } else if (m.type === 'figureEight') {
      base.duration = m.duration ?? 2.5;
      base.durationEnd = base.startSec + base.duration;
      const sampler = R.cursorFigureEight({
        origin: base.originP, span: m.span, size: m.size || size,
        start: m.start, duration: base.duration,
      });
      base.sample = sampler;
    } else {
      const via = resolveMoveVia(m.via, layout);
      // 删除最后一个点后，空数组不应把普通移动隐式切成路线。
      const route = via.length && [undefined, 'auto', 'classic'].includes(m.motion);
      const sampler = R.cursorMove({
        viewport, from: base.fromP, to: base.toP,
        curve: m.curve, motion: route ? 'route' : m.motion, path: m.path,
        start: m.start, duration: m.duration, arc: m.arc,
        size: m.size || size, maxTiltDeg: m.maxTiltDeg,
        via: via.length ? via : undefined, timing: m.timing, carry: m.carry,
        heading: m.heading, turnSec: m.turnSec, minScale: m.minScale,
        fromTiltDeg: m.fromTiltDeg, toTiltDeg: m.toTiltDeg,
      });
      base.viaP = via;
      base.duration = sampler.sfx.duration_sec;
      base.durationEnd = base.startSec + base.duration;
      base.sample = sampler;
    }
    return base;
  });

  function poseAt(t) {
    let seg = segments[0];
    for (const s of segments) if (s.startSec <= t) seg = s; else break;
    return seg ? seg.sample(t) : { x: 0, y: 0, size };
  }
  const CLICK_DUR = 4 / 30;
  function clickAt(t) {
    for (const c of cfg.clicks || []) if (t >= c && t < c + CLICK_DUR) return c;
    return undefined;
  }
  function segmentAt(t) {
    let seg = segments[0];
    for (const s of segments) if (s.startSec <= t) seg = s; else break;
    return seg;
  }
  function samplePath(seg, count = 48) {
    const a = seg.startSec;
    const b = Math.min(seg.endSec, seg.durationEnd);
    if (b <= a) return [seg.sample(a)];
    if (!Number.isInteger(count) || count < 1) throw RangeError('轨迹采样数需要正整数');
    // 在定时点分段，避免很快经过的换向点被预览折线直接跨过。
    const contacts = (seg.sample.contacts || []).filter(t => t > a && t < b);
    const steps = seg.sample.motion === 'route' ? Math.max(count, 12 * (seg.viaP.length + 1)) : count;
    const pts = [seg.sample(a)];
    let left = a;
    for (const right of [...contacts, b]) {
      const n = contacts.length ? Math.max(4, Math.ceil(steps * (right - left) / (b - a))) : steps;
      for (let i = 1; i < n; i++) pts.push(seg.sample(left + (right - left) * i / n));
      pts.push(seg.sample(right));
      left = right;
    }
    return pts;
  }
  return { segments, poseAt, clickAt, segmentAt, samplePath };
}

// 质检：跳位、越界、点击与段落对齐
function validateMotion(cfg, built) {
  const issues = [];
  const fps = cfg.fps || 24;
  const W = cfg.width, H = cfg.height;
  let prev = null, prevT = 0;
  for (let f = 0; f <= Math.ceil(cfg.duration * fps); f++) {
    const t = f / fps;
    const p = built.poseAt(t);
    if (prev) {
      const d = Math.hypot(p.x - prev.x, p.y - prev.y);
      const segNow = built.segmentAt(t);
      const fastExit = segNow && (segNow.curve === 'approach' || segNow.curve === 'exit');
      if (d > 140 && !fastExit) issues.push({
        level: 'warn', type: 'jump', t, frame: f,
        text: `第 ${f} 帧位移 ${d.toFixed(1)}px，可能出现跳位`,
      });
    }
    const outside = p.x < -90 || p.x > W + 90 || p.y < -90 || p.y > H + 90;
    const seg = built.segmentAt(t);
    const intentional = seg && (seg.curve === 'approach' || seg.curve === 'exit'
      || (seg.fromP && (seg.fromP.x < -40 || seg.fromP.x > W + 40))
      || (seg.toP && (seg.toP.x < -40 || seg.toP.x > W + 40)));
    if (outside && !intentional) issues.push({
      level: 'warn', type: 'bounds', t, frame: f,
      text: `第 ${f} 帧光标在画外 (${Math.round(p.x)}, ${Math.round(p.y)})`,
    });
    prev = p; prevT = t;
  }
  for (let i = 1; i < built.segments.length; i++) {
    const s0 = built.segments[i - 1], s1 = built.segments[i];
    const p0 = s0.sample(s1.startSec - 1 / fps), p1 = s1.sample(s1.startSec);
    const d = Math.hypot(p0.x - p1.x, p0.y - p1.y);
    if (d > 60) issues.push({
      level: 'error', type: 'seam', t: s1.startSec, frame: Math.round(s1.startSec * fps),
      text: `「${s0.label || s0.id}」→「${s1.label || s1.id}」交接跳位 ${d.toFixed(1)}px`,
    });
  }
  for (const c of cfg.clicks || []) {
    const seg = built.segmentAt(c);
    if (!seg) continue;
    const p = built.poseAt(c);
    let nearest = null, best = 1e9;
    for (const [k, v] of Object.entries(cfg.layout || {})) {
      const q = resolvePoint(v, cfg.layout);
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < best) { best = d; nearest = k; }
    }
    if (best > 90) issues.push({
      level: 'info', type: 'click', t: c, frame: Math.round(c * fps),
      text: `点击 ${c.toFixed(2)}s 距最近锚点 ${nearest} 有 ${best.toFixed(0)}px`,
    });
  }
  return issues;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { resolvePoint, buildMotion, validateMotion };
}
