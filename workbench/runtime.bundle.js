const __mods = {};
const __cache = {};
function __req(id) {
  if (__cache[id]) return __cache[id].exports;
  const m = { exports: {} };
  __cache[id] = m;
  __mods[id](__req, m.exports);
  return m.exports;
}
__mods['bezier.js'] = function (__req, __exports) {
// 由归一化时间求三次贝塞尔曲线的进度和斜率。
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

function createCubicBezier(x1, y1, x2, y2) {
  const ax = 1 - 3 * x2 + 3 * x1;
  const bx = 3 * x2 - 6 * x1;
  const cx = 3 * x1;
  const ay = 1 - 3 * y2 + 3 * y1;
  const by = 3 * y2 - 6 * y1;
  const cy = 3 * y1;

  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  const sampleDY = (t) => (3 * ay * t + 2 * by) * t + cy;

  function solveT(u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let t = u;
    for (let i = 0; i < 8; i += 1) {
      const err = sampleX(t) - u;
      if (Math.abs(err) < 1e-7) return t;
      const dx = sampleDX(t);
      if (Math.abs(dx) < 1e-6) break;
      t = Math.min(1, Math.max(0, t - err / dx));
    }
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 32; i += 1) {
      const m = (lo + hi) * 0.5;
      if (sampleX(m) < u) lo = m;
      else hi = m;
    }
    return (lo + hi) * 0.5;
  }

  return {
    progress(u) {
      if (u <= 0) return 0;
      if (u >= 1) return 1;
      return sampleY(solveT(u));
    },
    speed(u) {
      const t = solveT(clamp(u, 0, 1));
      const dx = sampleDX(t);
      const dy = sampleDY(t);
      if (dx < 1e-5) return dy > 0 ? 30 : 0;
      return Math.max(0, dy / dx);
    },
  };
}

__exports.createCubicBezier = createCubicBezier;
};
__mods['cursor-rig.js'] = function (__req, __exports) {
// yangbuyiya 鼠标动效 · 轨迹、倾角、点击和跟随名牌
const {createCubicBezier} = __req('bezier.js');

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

const CURSOR_THEMES = {
  yangbuyiya: { label: 'Cursor', accentColor: '#2f81f7', outerColor: '#ffffff', tagTextColor: '#ffffff' },
  claude: { label: 'Claude', accentColor: '#d97757', outerColor: '#ffffff', tagTextColor: '#ffffff' },
  github: { label: 'GitHub', accentColor: '#2f81f7', outerColor: '#ffffff', tagTextColor: '#ffffff' },
  deepseek: { label: 'DeepSeek', accentColor: '#4d6bfe', outerColor: '#ffffff', tagTextColor: '#ffffff' },
};

const CURSOR_TILT_TIERS = {
  subtle: 22,    // 日常短距轻移 / 微调 / Hover（18°~25°）
  approach: 28,  // 画外切入定位（22°~30°）
  strike: 48,    // 移向目标（40°~52°）
  exit: 52,      // 点击后利落甩出画外（45°~58°）
};

const TAG_SPRING_DEFAULTS = {
  stiffness: 280,
  damping: 26,
  lookbackSec: 0.6,
  subHz: 120,
};

const CURSOR_CURVES = {
  approach: createCubicBezier(0.18, 0.88, 0.28, 1.0),
  strike: createCubicBezier(0.45, 0.0, 0.22, 1.0),
  exit: createCubicBezier(0.42, 0.0, 1.0, 0.6),
};

/**
 * 计算任意标准曲线的峰值速度归一化时刻 peakU 与最大导数 maxDeriv
 */
function analyzeCurvePeak(curve, samples = 240) {
  let maxDeriv = 0;
  let peakU = 0.34;
  for (let i = 1; i < samples; i += 1) {
    const u0 = (i - 1) / samples;
    const u1 = (i + 1) / samples;
    const d = (curve.progress(u1) - curve.progress(u0)) / (u1 - u0);
    if (d > maxDeriv) {
      maxDeriv = d;
      peakU = i / samples;
    }
  }
  return { peakU, maxDeriv: Math.max(1e-4, maxDeriv) };
}

/**
 * 采样归一化速度曲线（默认 25 点），供音效或剪辑对齐使用。
 */
function sampleCurveVelocity(curve, count = 25) {
  const vals = [];
  let maxV = 0;
  const eps = 0.004;
  for (let i = 0; i < count; i += 1) {
    const u = i / Math.max(1, count - 1);
    const u0 = clamp(u - eps, 0, 1);
    const u1 = clamp(u + eps, 0, 1);
    const v = u1 > u0 ? (curve.progress(u1) - curve.progress(u0)) / (u1 - u0) : 0;
    vals.push(v);
    if (v > maxV) maxV = v;
  }
  return vals.map((v) => Number((maxV > 1e-6 ? v / maxV : 0).toFixed(4)));
}

/**
 * 自动生成两点间的二次贝塞尔微弧控制点
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} arcBias 法线方向拱高系数（默认 0.16，正负决定偏向哪一侧）
 */
function makeArcControlPoint(from, to, arcBias = 0.16) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return { x: from.x, y: from.y };
  const nx = -dy / dist;
  const ny = dx / dist;
  return {
    x: (from.x + to.x) * 0.5 + nx * dist * arcBias,
    y: (from.y + to.y) * 0.5 + ny * dist * arcBias,
  };
}

/**
 * 求值二次贝塞尔弧线上的位置与切线导数
 */
function evalQuadBezier(p0, ctrl, p1, u) {
  const inv = 1 - u;
  const x = inv * inv * p0.x + 2 * inv * u * ctrl.x + u * u * p1.x;
  const y = inv * inv * p0.y + 2 * inv * u * ctrl.y + u * u * p1.y;
  const dxdu = 2 * inv * (ctrl.x - p0.x) + 2 * u * (p1.x - ctrl.x);
  const dydu = 2 * inv * (ctrl.y - p0.y) + 2 * u * (p1.y - ctrl.y);
  return { x, y, dxdu, dydu };
}

/**
 * 方向自适应 + 动作分级上限的动态倾角计算
 *
 * @param {{
 *   vx: number,
 *   vy: number,
 *   refSpeed: number,
 *   tier?: 'subtle' | 'approach' | 'strike' | 'exit',
 *   maxTiltDeg?: number,
 *   coordSystem?: 'threejs' | 'canvas2d',
 *   speedExponent?: number,
 * }} opts
 * @returns {number} 对应坐标系下的旋转角度（度）
 *   - coordSystem = 'threejs'（Y 向上，逆时针为正）：向左飞为 +deg，向右飞为 -deg
 *   - coordSystem = 'canvas2d'（Y 向下，顺时针为正）：向右飞为 +deg，向左飞为 -deg
 */
function computeAdaptiveTiltDeg({
  vx,
  vy,
  refSpeed,
  tier = 'strike',
  maxTiltDeg = null,
  coordSystem = 'threejs',
  speedExponent = 0.85,
}) {
  const speed = Math.hypot(vx, vy);
  if (speed < 1e-5 || refSpeed <= 1e-5) return 0;

  const cap = maxTiltDeg != null ? maxTiltDeg : (CURSOR_TILT_TIERS[tier] ?? CURSOR_TILT_TIERS.strike);
  const speedNorm = clamp(speed / refSpeed, 0, 1);

  const dirX = Math.tanh(vx / (0.35 * refSpeed));
  const vyDown = coordSystem === 'threejs' ? -vy : vy;
  const dirFallback = (1 - Math.abs(dirX)) * Math.tanh(vyDown / (1.2 * refSpeed)) * 0.25;
  const dirFactor = clamp(dirX + dirFallback, -1, 1);

  const cwDeg = cap * Math.pow(speedNorm, speedExponent) * dirFactor;
  return coordSystem === 'threejs' ? -cwDeg : cwDeg;
}

/**
 * 点击按压回弹缩放（4 帧 @ 30fps = 0.1333s，最低压到 0.82，零过冲）
 */
function evalClickScale(elapsedSec, clickDurSec = 4 / 30) {
  if (elapsedSec <= 0 || elapsedSec >= clickDurSec) return 1;
  const u = clamp(elapsedSec / clickDurSec, 0, 1);
  return 1 - 0.18 * Math.sin(Math.PI * Math.pow(u, 0.75));
}

/**
 * 跟随矩形轻微二阶弹簧惯性滞后求解器（按绝对时间回溯积分，支持反向采样）
 *
 * @param {(tSec: number) => { x: number, y: number }} targetAnchorAt 给定时刻 t 的无滞后目标锚点（光标热点 + 固定偏移）
 * @param {number} tSec 当前采样时间（秒）
 * @param {{
 *   startSec?: number,
 *   stiffness?: number,
 *   damping?: number,
 *   lookbackSec?: number,
 *   subHz?: number,
 * }} opts
 * @returns {{ x: number, y: number, rotationDeg: 0 }}
 */
function evaluateLaggedTagAnchor(targetAnchorAt, tSec, {
  startSec = 0,
  stiffness = TAG_SPRING_DEFAULTS.stiffness,
  damping = TAG_SPRING_DEFAULTS.damping,
  lookbackSec = TAG_SPRING_DEFAULTS.lookbackSec,
  subHz = TAG_SPRING_DEFAULTS.subHz,
} = {}) {
  const tStart = Math.max(startSec, tSec - lookbackSec);
  const span = Math.max(0, tSec - tStart);
  const initPos = targetAnchorAt(tStart);
  if (span < 1e-5) {
    return { x: initPos.x, y: initPos.y, rotationDeg: 0 };
  }

  const eps = 1 / subHz;
  const pNext = targetAnchorAt(tStart + eps);
  let x = initPos.x;
  let y = initPos.y;
  let vx = (pNext.x - initPos.x) / eps;
  let vy = (pNext.y - initPos.y) / eps;

  const steps = Math.max(1, Math.round(span * subHz));
  const dt = span / steps;

  for (let i = 1; i <= steps; i += 1) {
    const t = tStart + i * dt;
    const target = targetAnchorAt(t);
    const ax = stiffness * (target.x - x) - damping * vx;
    const ay = stiffness * (target.y - y) - damping * vy;
    vx += ax * dt;
    vy += ay * dt;
    x += vx * dt;
    y += vy * dt;
  }

  return { x, y, rotationDeg: 0 };
}

/**
 * 按 30fps 帧栅格对齐时间点
 */
function snapToFps(tSec, fps = 30) {
  return Math.round(tSec * fps) / fps;
}

__exports.CURSOR_THEMES = CURSOR_THEMES;
__exports.CURSOR_TILT_TIERS = CURSOR_TILT_TIERS;
__exports.TAG_SPRING_DEFAULTS = TAG_SPRING_DEFAULTS;
__exports.CURSOR_CURVES = CURSOR_CURVES;
__exports.analyzeCurvePeak = analyzeCurvePeak;
__exports.sampleCurveVelocity = sampleCurveVelocity;
__exports.makeArcControlPoint = makeArcControlPoint;
__exports.evalQuadBezier = evalQuadBezier;
__exports.computeAdaptiveTiltDeg = computeAdaptiveTiltDeg;
__exports.evalClickScale = evalClickScale;
__exports.evaluateLaggedTagAnchor = evaluateLaggedTagAnchor;
__exports.snapToFps = snapToFps;
};
__mods['cursors.js'] = function (__req, __exports) {
// 512 × 512 坐标系。热点与SVG 在旋转和缩放时保持对齐。
const CURSOR_VIEWBOX = 512;

const CURSOR_HOTSPOTS = {
  arrow: [122, 70],
  grab: [256, 300],
};

const ARROW_OUTER_D = 'M130.22 65.50C133.25 62.43 136.12 60.27 139.50 58.07C142.88 55.87 146.83 53.79 150.50 52.29C154.17 50.80 157.33 49.81 161.50 49.11C165.67 48.41 171.67 48.08 175.50 48.08C179.33 48.08 180.83 48.28 184.50 49.13C188.17 49.97 193.83 51.65 197.50 53.15C201.17 54.65 202.67 55.46 206.50 58.14C210.33 60.81 180.83 36.52 220.50 69.20C260.17 101.88 406.12 222.35 444.50 254.23C482.88 286.11 448.91 258.29 450.81 260.50C452.70 262.71 454.21 264.67 455.86 267.50C457.50 270.33 459.50 274.50 460.68 277.50C461.85 280.50 462.36 282.67 462.90 285.50C463.44 288.33 463.90 291.00 463.90 294.50C463.91 298.00 463.45 303.17 462.93 306.50C462.41 309.83 461.66 312.00 460.79 314.50C459.92 317.00 459.19 318.83 457.70 321.50C456.20 324.17 453.75 328.00 451.81 330.50C449.88 333.00 448.13 334.62 446.07 336.50C444.02 338.38 442.10 340.08 439.50 341.77C436.90 343.45 433.67 345.28 430.50 346.62C427.33 347.96 424.00 349.07 420.50 349.80C417.00 350.52 426.00 350.75 409.50 350.96C393.00 351.17 337.67 350.83 321.50 351.05C305.33 351.27 315.67 351.57 312.50 352.28C309.33 353.00 305.50 354.19 302.50 355.33C299.50 356.48 296.83 357.86 294.50 359.15C292.17 360.45 291.20 360.87 288.50 363.10C285.80 365.32 289.09 358.93 278.30 372.50C267.51 386.07 233.87 431.45 223.74 444.50C213.60 457.55 219.71 448.92 217.50 450.83C215.29 452.73 213.33 454.25 210.50 455.92C207.67 457.58 203.33 459.65 200.50 460.80C197.67 461.95 195.83 462.31 193.50 462.81C191.17 463.32 189.17 463.68 186.50 463.86C183.83 464.04 180.33 464.09 177.50 463.89C174.67 463.69 172.33 463.33 169.50 462.65C166.67 461.97 163.33 460.98 160.50 459.84C157.67 458.69 155.00 457.32 152.50 455.79C150.00 454.26 147.55 452.35 145.50 450.64C143.45 448.92 142.28 448.02 140.22 445.50C138.17 442.98 135.00 438.67 133.19 435.50C131.37 432.33 130.34 429.67 129.31 426.50C128.29 423.33 129.90 468.33 127.04 416.50C124.18 364.67 114.62 167.83 112.16 115.50C109.70 63.17 111.77 106.83 112.27 102.50C112.76 98.17 113.61 93.83 115.13 89.50C116.65 85.17 118.86 80.50 121.37 76.50C123.89 72.50 127.20 68.57 130.22 65.50Z';
const ARROW_INNER_D = 'M152.28 88.50C153.65 87.09 154.46 86.29 156.50 85.07C158.54 83.85 162.33 82.03 164.50 81.20C166.67 80.38 167.83 80.31 169.50 80.12C171.17 79.92 172.00 79.63 174.50 80.01C177.00 80.38 182.00 81.49 184.50 82.36C187.00 83.22 187.83 84.05 189.50 85.19C191.17 86.34 155.17 56.74 194.50 89.23C233.83 121.72 386.26 247.29 425.50 280.16C464.74 313.04 428.88 284.28 429.96 286.50C431.03 288.72 431.63 291.33 431.93 293.50C432.23 295.67 431.96 297.83 431.76 299.50C431.56 301.17 431.55 301.67 430.73 303.50C429.91 305.33 428.55 308.44 426.84 310.50C425.14 312.56 422.89 314.52 420.50 315.89C418.11 317.26 429.50 318.18 412.50 318.71C395.50 319.25 336.50 318.70 318.50 319.11C300.50 319.53 309.50 319.99 304.50 321.22C299.50 322.44 292.83 324.78 288.50 326.48C284.17 328.19 281.67 329.65 278.50 331.45C275.33 333.25 272.33 335.18 269.50 337.26C266.67 339.35 264.06 341.59 261.50 343.96C258.94 346.33 264.06 338.74 254.11 351.50C244.17 364.26 211.42 408.00 201.82 420.50C192.22 433.00 198.55 424.80 196.50 426.50C194.44 428.20 192.00 429.76 189.50 430.68C187.00 431.59 183.33 431.80 181.50 432.00C179.67 432.19 180.17 432.22 178.50 431.84C176.83 431.47 173.67 430.79 171.50 429.75C169.33 428.71 167.06 426.98 165.50 425.61C163.94 424.23 163.03 422.85 162.12 421.50C161.22 420.15 160.57 418.67 160.07 417.50C159.57 416.33 159.42 416.33 159.14 414.50C158.86 412.67 160.88 456.50 158.38 406.50C155.88 356.50 146.53 164.67 144.15 114.50C141.76 64.33 143.92 107.83 144.07 105.50C144.23 103.17 144.38 102.50 145.08 100.50C145.78 98.50 147.07 95.50 148.27 93.50C149.47 91.50 150.91 89.91 152.28 88.50Z';

const GRAB_OUTER_D = 'M114.05 51.50C116.44 49.11 119.09 46.51 122.50 44.15C125.91 41.78 130.33 39.14 134.50 37.31C138.67 35.49 143.00 34.08 147.50 33.20C152.00 32.32 157.33 32.03 161.50 32.04C165.67 32.04 168.50 32.35 172.50 33.22C176.50 34.10 181.33 35.48 185.50 37.30C189.67 39.11 193.83 41.49 197.50 44.13C201.17 46.77 205.67 51.63 207.50 53.13C209.33 54.63 206.67 54.62 208.50 53.12C210.33 51.61 214.83 46.75 218.50 44.10C222.17 41.45 226.33 39.06 230.50 37.23C234.67 35.41 239.17 34.04 243.50 33.16C247.83 32.29 252.33 32.00 256.50 32.00C260.67 32.00 264.33 32.30 268.50 33.17C272.67 34.04 277.33 35.41 281.50 37.24C285.67 39.06 289.83 41.46 293.50 44.11C297.17 46.76 301.67 51.62 303.50 53.12C305.33 54.63 302.67 54.63 304.50 53.13C306.33 51.63 310.83 46.77 314.50 44.13C318.17 41.49 322.33 39.09 326.50 37.27C330.67 35.44 336.00 34.03 339.50 33.17C343.00 32.32 344.50 32.27 347.50 32.11C350.50 31.95 354.67 32.03 357.50 32.20C360.33 32.38 362.00 32.66 364.50 33.18C367.00 33.70 369.67 34.34 372.50 35.33C375.33 36.33 378.67 37.70 381.50 39.17C384.33 40.63 386.92 42.23 389.50 44.12C392.08 46.01 394.59 48.10 396.99 50.50C399.38 52.90 401.91 55.83 403.89 58.50C405.86 61.17 407.42 63.83 408.86 66.50C410.29 69.17 410.56 73.94 412.50 74.55C414.44 75.16 417.33 71.54 420.50 70.14C423.67 68.73 427.83 67.12 431.50 66.12C435.17 65.12 438.67 64.47 442.50 64.16C446.33 63.85 450.83 63.93 454.50 64.25C458.17 64.58 460.67 64.95 464.50 66.10C468.33 67.25 473.33 68.96 477.50 71.15C481.67 73.35 486.30 76.73 489.50 79.29C492.70 81.84 494.62 84.13 496.69 86.50C498.76 88.87 500.24 90.83 501.92 93.50C503.60 96.17 505.28 98.83 506.76 102.50C508.25 106.17 509.97 111.83 510.84 115.50C511.70 119.17 511.78 104.50 511.94 124.50C512.10 144.50 512.17 213.17 511.81 235.50C511.45 257.83 510.76 251.00 509.75 258.50C508.75 266.00 507.30 273.67 505.80 280.50C504.30 287.33 502.91 292.67 500.75 299.50C498.58 306.33 495.79 314.33 492.83 321.50C489.87 328.67 486.14 336.33 482.98 342.50C479.82 348.67 477.43 352.83 473.87 358.50C470.32 364.17 465.86 370.83 461.67 376.50C457.48 382.17 452.93 387.66 448.73 392.50C444.54 397.34 441.54 400.67 436.50 405.56C431.46 410.46 424.83 416.66 418.50 421.86C412.17 427.06 406.00 431.81 398.50 436.76C391.00 441.71 381.00 447.54 373.50 451.56C366.00 455.58 361.00 457.86 353.50 460.88C346.00 463.89 336.83 467.19 328.50 469.67C320.17 472.14 311.33 474.19 303.50 475.71C295.67 477.24 289.17 478.11 281.50 478.82C273.83 479.54 266.00 480.00 257.50 480.00C249.00 480.00 239.33 479.67 230.50 478.82C221.67 477.97 212.83 476.56 204.50 474.89C196.17 473.21 188.17 471.10 180.50 468.76C172.83 466.41 166.33 464.13 158.50 460.82C150.67 457.51 141.00 452.90 133.50 448.89C126.00 444.89 120.17 441.28 113.50 436.78C106.83 432.28 100.00 427.24 93.50 421.87C87.00 416.49 80.40 410.42 74.50 404.53C68.60 398.63 63.34 392.84 58.12 386.50C52.91 380.16 47.73 373.17 43.22 366.50C38.72 359.83 34.62 352.83 31.10 346.50C27.59 340.17 25.14 335.33 22.15 328.50C19.16 321.67 15.82 313.50 13.16 305.50C10.50 297.50 8.00 288.33 6.18 280.50C4.36 272.67 3.25 266.67 2.23 258.50C1.21 250.33 0.42 238.00 0.06 231.50C-0.29 225.00 -0.09 222.83 0.10 219.50C0.28 216.17 0.30 215.00 1.15 211.50C2.01 208.00 3.41 202.67 5.24 198.50C7.07 194.33 10.31 189.33 12.12 186.50C13.94 183.67 14.38 183.38 16.11 181.50C17.84 179.62 20.27 177.14 22.50 175.24C24.73 173.33 27.17 171.60 29.50 170.09C31.83 168.57 34.17 167.29 36.50 166.16C38.83 165.03 41.00 164.14 43.50 163.31C46.00 162.48 48.83 161.70 51.50 161.16C54.17 160.63 56.67 160.28 59.50 160.11C62.33 159.93 65.00 159.77 68.50 160.11C72.00 160.44 77.00 161.27 80.50 162.12C84.00 162.97 87.00 164.19 89.50 165.21C92.00 166.23 94.42 167.86 95.50 168.24C96.58 168.62 95.92 179.62 96.00 167.50C96.08 155.38 95.81 109.50 96.01 95.50C96.21 81.50 96.63 86.83 97.19 83.50C97.75 80.17 98.36 78.33 99.36 75.50C100.35 72.67 101.71 69.33 103.17 66.50C104.64 63.67 106.33 61.00 108.14 58.50C109.96 56.00 111.66 53.89 114.05 51.50Z';
const GRAB_INNER_D = 'M137.19 73.50C139.03 71.44 140.62 70.38 142.50 69.14C144.38 67.91 146.33 66.91 148.50 66.10C150.67 65.28 153.67 64.61 155.50 64.26C157.33 63.92 158.00 64.01 159.50 64.01C161.00 64.01 162.50 63.92 164.50 64.27C166.50 64.62 169.33 65.29 171.50 66.10C173.67 66.91 175.62 67.92 177.50 69.15C179.38 70.38 181.24 71.94 182.80 73.50C184.36 75.06 185.81 77.00 186.84 78.50C187.88 80.00 188.18 80.33 188.99 82.50C189.80 84.67 191.17 83.33 191.72 91.50C192.28 99.67 191.88 124.00 192.33 131.50C192.78 139.00 193.65 135.17 194.42 136.50C195.19 137.83 195.77 138.47 196.95 139.50C198.13 140.53 200.07 141.92 201.50 142.65C202.93 143.38 204.00 143.66 205.50 143.86C207.00 144.07 209.00 144.06 210.50 143.86C212.00 143.66 213.00 143.47 214.50 142.67C216.00 141.87 218.14 140.41 219.50 139.05C220.86 137.69 221.93 136.09 222.67 134.50C223.41 132.91 223.71 136.50 223.95 129.50C224.20 122.50 223.77 100.00 224.12 92.50C224.48 85.00 225.27 86.83 226.10 84.50C226.94 82.17 227.96 80.33 229.15 78.50C230.33 76.67 231.63 75.06 233.19 73.50C234.75 71.94 236.62 70.38 238.50 69.14C240.38 67.91 242.17 66.93 244.50 66.10C246.83 65.26 249.83 64.43 252.50 64.12C255.17 63.82 257.67 63.79 260.50 64.27C263.33 64.75 266.83 65.82 269.50 67.01C272.17 68.20 274.28 69.49 276.50 71.40C278.72 73.32 281.28 76.32 282.85 78.50C284.41 80.68 285.06 82.17 285.90 84.50C286.74 86.83 287.46 84.67 287.87 92.50C288.27 100.33 287.90 124.17 288.33 131.50C288.75 138.83 289.65 135.17 290.42 136.50C291.19 137.83 291.77 138.47 292.95 139.50C294.13 140.53 296.07 141.92 297.50 142.65C298.93 143.38 300.00 143.66 301.50 143.86C303.00 144.07 305.00 144.06 306.50 143.86C308.00 143.66 309.00 143.47 310.50 142.67C312.00 141.87 314.14 140.41 315.50 139.05C316.86 137.69 317.93 136.09 318.67 134.50C319.41 132.91 319.71 136.50 319.95 129.50C320.20 122.50 319.77 100.00 320.12 92.50C320.48 85.00 321.27 86.83 322.10 84.50C322.94 82.17 323.75 80.54 325.14 78.50C326.54 76.46 328.61 74.01 330.50 72.27C332.39 70.52 334.33 69.20 336.50 68.00C338.67 66.81 341.50 65.75 343.50 65.10C345.50 64.46 346.50 64.29 348.50 64.12C350.50 63.96 353.00 63.79 355.50 64.12C358.00 64.45 360.67 64.89 363.50 66.10C366.33 67.31 369.94 69.34 372.50 71.40C375.06 73.47 377.28 76.32 378.85 78.50C380.41 80.68 381.06 82.17 381.90 84.50C382.74 86.83 383.46 84.67 383.87 92.50C384.27 100.33 383.90 124.17 384.33 131.50C384.75 138.83 385.65 135.17 386.42 136.50C387.19 137.83 387.77 138.47 388.95 139.50C390.13 140.53 392.24 141.96 393.50 142.65C394.76 143.34 395.00 143.46 396.50 143.66C398.00 143.86 400.83 144.03 402.50 143.86C404.17 143.70 405.33 143.17 406.50 142.67C407.67 142.17 408.44 141.73 409.50 140.87C410.56 140.01 411.84 139.06 412.87 137.50C413.90 135.94 414.96 134.50 415.66 131.50C416.37 128.50 416.38 122.67 417.10 119.50C417.82 116.33 418.61 114.88 420.00 112.50C421.40 110.12 423.75 107.09 425.50 105.19C427.25 103.30 429.00 102.18 430.50 101.14C432.00 100.11 432.17 99.84 434.50 99.01C436.83 98.17 441.67 96.60 444.50 96.12C447.33 95.64 449.50 95.96 451.50 96.12C453.50 96.29 454.17 96.27 456.50 97.10C458.83 97.94 462.82 99.42 465.50 101.15C468.18 102.88 470.52 104.94 472.58 107.50C474.65 110.06 476.71 113.83 477.90 116.50C479.09 119.17 479.37 121.50 479.72 123.50C480.07 125.50 479.99 109.83 480.00 128.50C480.01 147.17 480.17 214.17 479.78 235.50C479.40 256.83 478.85 249.00 477.69 256.50C476.54 264.00 474.71 273.17 472.87 280.50C471.02 287.83 468.46 295.17 466.63 300.50C464.79 305.83 464.03 307.67 461.88 312.50C459.72 317.33 456.51 324.17 453.67 329.50C450.84 334.83 447.82 339.83 444.86 344.50C441.90 349.17 439.58 352.67 435.92 357.50C432.25 362.33 427.50 368.33 422.85 373.50C418.20 378.67 412.23 384.47 408.00 388.50C403.78 392.53 402.25 393.97 397.50 397.71C392.75 401.44 385.83 406.74 379.50 410.91C373.17 415.08 365.67 419.44 359.50 422.75C353.33 426.06 349.17 428.06 342.50 430.75C335.83 433.44 326.67 436.72 319.50 438.90C312.33 441.08 306.17 442.50 299.50 443.82C292.83 445.15 286.67 446.15 279.50 446.85C272.33 447.54 264.33 448.00 256.50 448.00C248.67 448.00 239.83 447.54 232.50 446.85C225.17 446.15 219.83 445.35 212.50 443.82C205.17 442.30 195.67 439.88 188.50 437.70C181.33 435.52 175.83 433.42 169.50 430.75C163.17 428.08 157.00 425.21 150.50 421.68C144.00 418.16 136.67 413.74 130.50 409.60C124.33 405.47 118.95 401.40 113.50 396.88C108.05 392.37 102.86 387.56 97.80 382.50C92.73 377.44 87.68 372.00 83.11 366.50C78.54 361.00 73.87 354.50 70.39 349.50C66.91 344.50 64.94 341.17 62.24 336.50C59.54 331.83 57.01 327.50 54.20 321.50C51.38 315.50 47.86 307.33 45.34 300.50C42.83 293.67 40.96 287.83 39.12 280.50C37.27 273.17 35.45 264.00 34.30 256.50C33.15 249.00 32.55 241.67 32.21 235.50C31.87 229.33 32.07 223.00 32.27 219.50C32.47 216.00 32.78 216.33 33.40 214.50C34.02 212.67 35.01 210.33 36.01 208.50C37.00 206.67 38.14 205.02 39.39 203.50C40.64 201.98 41.98 200.64 43.50 199.39C45.02 198.14 46.50 197.06 48.50 196.01C50.50 194.96 53.50 193.75 55.50 193.10C57.50 192.46 58.33 192.26 60.50 192.12C62.67 191.98 66.33 192.05 68.50 192.27C70.67 192.48 71.67 192.78 73.50 193.40C75.33 194.03 77.67 195.00 79.50 196.00C81.33 197.00 82.99 198.15 84.50 199.40C86.01 200.65 87.34 201.98 88.58 203.50C89.83 205.02 90.99 206.67 91.99 208.50C92.99 210.33 93.94 212.50 94.58 214.50C95.23 216.50 95.61 218.50 95.87 220.50C96.13 222.50 95.89 224.83 96.13 226.50C96.37 228.17 96.82 229.33 97.32 230.50C97.82 231.67 98.26 232.44 99.13 233.50C99.99 234.56 100.94 235.83 102.50 236.85C104.06 237.88 106.50 239.16 108.50 239.66C110.50 240.16 112.50 240.22 114.50 239.86C116.50 239.51 118.77 238.61 120.50 237.55C122.23 236.49 123.84 234.67 124.87 233.50C125.90 232.33 126.15 232.00 126.67 230.50C127.19 229.00 127.74 247.50 127.99 224.50C128.23 201.50 127.89 115.50 128.12 92.50C128.36 69.50 128.84 88.33 129.40 86.50C129.96 84.67 130.18 83.67 131.48 81.50C132.78 79.33 135.36 75.56 137.19 73.50Z';

const CURSOR_PATHS = {
  arrow: { outer: ARROW_OUTER_D, inner: ARROW_INNER_D },
  grab: { outer: GRAB_OUTER_D, inner: GRAB_INNER_D },
};

let cachedPaths = null;
function getPaths() {
  if (!cachedPaths) {
    cachedPaths = {
      arrow: { outer: new Path2D(ARROW_OUTER_D), inner: new Path2D(ARROW_INNER_D) },
      grab: { outer: new Path2D(GRAB_OUTER_D), inner: new Path2D(GRAB_INNER_D) },
    };
  }
  return cachedPaths;
}

/**
 * 在 2D Canvas 上绘制yangbuyiya 光标（箭头或抓手），自动以热点对齐 (x, y)。
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ kind?: 'arrow'|'grab', x: number, y: number, size?: number, tiltDeg?: number, scale?: number, shadow?: boolean }} opts
 */
function drawPoolCursor(ctx, {
  kind = 'arrow',
  x = 0,
  y = 0,
  size = 15,
  tiltDeg = 0,
  scale = 1,
  shadow = true,
  outerColor = '#000000',
  innerColor = '#ffffff',
} = {}) {
  const mode = kind === 'grab' || kind === 'hand' ? 'grab' : 'arrow';
  const paths = getPaths()[mode];
  const [hx, hy] = CURSOR_HOTSPOTS[mode];
  const k = (size * scale) / CURSOR_VIEWBOX;

  ctx.save();
  try {
    ctx.translate(x, y);
    if (tiltDeg) ctx.rotate((tiltDeg * Math.PI) / 180);
    ctx.scale(k, k);
    ctx.translate(-hx, -hy);

    if (shadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 12;
    } else {
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = outerColor;
    ctx.fill(paths.outer);

    ctx.shadowColor = 'transparent';
    ctx.fillStyle = innerColor;
    ctx.fill(paths.inner);
  } finally {
    ctx.restore();
  }
}

__exports.CURSOR_VIEWBOX = CURSOR_VIEWBOX;
__exports.CURSOR_HOTSPOTS = CURSOR_HOTSPOTS;
__exports.CURSOR_PATHS = CURSOR_PATHS;
__exports.drawPoolCursor = drawPoolCursor;
};
__mods['drag-swing.mjs'] = function (__req, __exports) {
// 抓手倾角用度，物体旋转用弧度。
const clamp=u=>Math.max(0,Math.min(1,u));
const bx=t=>3*(1-t)*t*(.58*(1-t)+.22*t)+t*t*t;
function curve(u) {
  if(u<=0||u>=1) return [clamp(u),0];
  let low=0,high=1;
  for(let i=0;i<32;i++){
    const t=(low+high)*.5;
    if(bx(t)<u) low=t; else high=t;
  }
  const t=(low+high)*.5, q=1-t;
  return [t*t*(3-2*t),2*q*t/(.58*q*q-.72*q*t+.78*t*t)];
}
// 拖拽曲线的进度峰速时刻。
const peakU=bx(Math.sqrt(.58)/(Math.sqrt(.58)+Math.sqrt(.78)));

const smooth=x=>clamp(x)**2*(3-2*clamp(x));
function position(leg,t) {
  const {from,to,start,end}=leg;
  const dx=to.x-from.x, dy=to.y-from.y, duration=end-start;
  const [v,d]=curve((t-start)/duration);
  const bow=2*leg.arc*v*(1-v), bend=2*leg.arc*(1-2*v);
  return {
    x:from.x+dx*v-dy*bow, y:from.y+dy*v+dx*bow,
    vx:(dx-dy*bend)*d/duration, vy:(dy+dx*bend)*d/duration, progress:v,
  };
}

// 抓手跟随接触点，物体的阻尼摆动由水平速度变化驱动。
function bake(legs,arm,tilt,swing,settle) {
  let wrist=0,angle=0,rate=0,body=0,prevV=0;
  const tracks=[];
  for(const [index,leg] of legs.entries()){
    const {start,end}=leg, finish=legs[index+1]?.start??end;
    const dir=Math.sign(leg.to.x-leg.from.x);
    // 停顿较长时，让物体逐渐摆正。
    const rest=finish-end>=0.5-1e-9, place=index===legs.length-1;
    function integrate(a,b,moving){
      const n=Math.min(16384,Math.max(4,Math.ceil((b-a)*240-1e-8)));
      const dt=(b-a)/n, hand=new Float64Array(n+1), angles=new Float64Array(n+1);
      // 分别积分移动和停顿，短停时保留惯性。
      const decay=6.35, freq=6.8, fall=Math.exp(-decay*dt);
      const c=fall*Math.cos(freq*dt), s=fall*Math.sin(freq*dt)/freq;
      const wristFollow=1-Math.exp(-dt/0.032), follow=1-Math.exp(-dt/0.084);
      angles[0]=body;
      for(let j=1;j<=n;j++){
        const t=j===n?b:a+j*dt;
        // 竖直拖动时不引入侧摆。
        const v=moving&&dir?position(leg,t).vx:0;
        wrist+=(v-wrist)*wristFollow;
        const closing=smooth((end-t)/Math.min(0.26,(end-start)*0.24));
        hand[j]=tilt*Math.tanh(wrist*0.042/arm)*closing;
        rate+=(v-prevV)/(0.55*arm);
        prevV=v;
        const next=(c+decay*s)*angle+s*rate;
        rate=(c-decay*s)*rate-(freq*freq+decay*decay)*s*angle;
        angle=next;
        const limit=dir*angle>=0?swing:Math.min(swing,settle);
        const target=limit?limit*Math.tanh(swing*angle/limit):0;
        body+=(target-body)*follow;
        const levelAt=dir?finish:Math.min(start+.55,end);
        const level=!dir||place||rest?smooth((levelAt-t)/Math.min(.16,(end-start)*.2)):1;
        angles[j]=body*level;
      }
      return t=>{
        const f=clamp((t-a)/(b-a))*n, i=Math.min(n-1,Math.floor(f));
        const read=values=>values[i]+(values[i+1]-values[i])*(f-i);
        return [read(hand),read(angles)];
      };
    }
    const move=integrate(start,end,true);
    wrist=0;
    if(!dir)angle=rate=body=0;
    const hold=finish>end?integrate(end,finish,false):null;
    if(rest)angle=rate=body=0;
    tracks.push(t=>hold&&t>=end?hold(t):move(t));
  }
  return tracks;
}

// 一次抓取可以经过多个位置，hold 表示到达下一段之前的停留时间。
function dragSwing({from,to,via=[],at=0,duration=1.52,arc=-.09,pin={x:0,y:-82},tilt=30,swing=.33,settle=.075}){
  const point=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
  if(!point(from)||!point(to)||!point(pin)||!Array.isArray(via)||
     ![at,duration,arc,tilt,swing,settle].every(Number.isFinite)||
     duration<=0||tilt<0||swing<0||settle<0)throw RangeError('检查坐标、时长和幅度');
  const {x:px,y:py}=pin;
  let start=at, origin={x:from.x,y:from.y};
  const legs=[...via,to].map((p,i)=>{
    const hold=i<via.length?p?.hold??0:0;
    const end=start+duration;
    if(!point(p)||!Number.isFinite(hold)||hold<0||!Number.isFinite(end)||end<=start)
      throw RangeError('请检查拖拽途经点和停留时长');
    const target={x:p.x,y:p.y};
    const leg={from:origin,to:target,start,end,peak:start+peakU*duration,arc};
    origin=target;
    start=end+hold;
    return leg;
  });
  const end=legs.at(-1).end;
  const tracks=bake(legs,Math.max(48,Math.hypot(px,py)),tilt,swing,settle);
  function sample(t){
    if(!Number.isFinite(t))throw RangeError('采样时间须为有限数');
    // frame / fps 与分段秒数累加可能差几个浮点尾数。让松手和落点共用同一时刻。
    if(Math.abs(t-end)<Math.min(1e-10,duration/2))t=end;
    const i=Math.max(0,legs.findLastIndex(leg=>leg.start<=t));
    const {x,y,vx,vy,progress}=position(legs[i],t);
    const [tiltDeg,angle]=t<=at||t>=end?[0,0]:tracks[i](t);
    const co=Math.cos(angle),si=Math.sin(angle);
    return {x,y,vx,vy,progress:(i+progress)/legs.length,tiltDeg,
      body:{x:x-px*co+py*si,y:y-px*si-py*co,angle},released:t>=end};
  }
  return {sample,peak:legs[0].peak,end,legs};
}

__exports.dragSwing = dragSwing;
};
__mods['figure-eight.js'] = function (__req, __exports) {
const {byDistance, cruise, makeFlight, restAngle} = __req('flight.js');

// 两个轴的频率比为 1:2，形成宽度为 span 的闭合双环。
function cursorFigureEight({ origin, span, size = span * .11, start = 0, duration = 2.5 }) {
  if (![origin?.x, origin?.y, span, size, start, duration].every(Number.isFinite)
      || span <= 0 || size <= 0 || duration <= 0)
    throw RangeError('请检查双环回位的起点、跨度、尺寸和时间');
  const position = byDistance(u => {
    const a = 2 * Math.PI * u;
    const x = -.5 * span * Math.sin(a), y = -.2 * span * Math.sin(2 * a);
    const vx = -.5 * Math.cos(a), vy = -.4 * Math.cos(2 * a);
    // 在两环的交叉点保持角度连续。
    const turn = Math.atan2(-vx, vy) - 1.5 * Math.PI - restAngle;
    return { x, y, turn };
  });
  return makeFlight({ from:origin, to:origin, size, start, duration,
    samplePose(u) {
      const { x:dx, y:dy, turn } = position(cruise(u));
      return { dx, dy, turn };
    },
  });
}

__exports.cursorFigureEight = cursorFigureEight;
};
__mods['flight.js'] = function (__req, __exports) {
const {CURSOR_HOTSPOTS, CURSOR_VIEWBOX} = __req('cursors.js');
const {makeArcControlPoint, evalQuadBezier, sampleCurveVelocity} = __req('cursor-rig.js');

// 从箭尖到 SVG 图形重心的偏移量。
const [hx, hy] = CURSOR_HOTSPOTS.arrow;
const offsetX = 246.75 - hx, offsetY = 255.97 - hy;
const restAngle = Math.atan2(-offsetY, -offsetX);
const tipRadius = Math.hypot(offsetX, offsetY) / CURSOR_VIEWBOX;
const clamp = u => Math.max(0, Math.min(1, u));
const smooth = u => clamp(u) ** 2 * (3 - 2 * clamp(u));

// 绕重心转动。绘制前反算箭尖坐标，停稳时精确回到目标。
function makeFlight({ from, to, size, start, duration, samplePose }) {
  const { x, y } = from, end = { x:to.x, y:to.y };
  const cx = offsetX * size / CURSOR_VIEWBOX, cy = offsetY * size / CURSOR_VIEWBOX;
  function at(tSec) {
    if (!Number.isFinite(tSec)) throw RangeError('采样时间须为秒数');
    if (tSec <= start) return { x, y, size, tiltDeg:0, scale:1 };
    if (tSec >= start + duration) return { ...end, size, tiltDeg:0, scale:1 };
    const u = (tSec - start) / duration;
    const { dx, dy, turn, landing = 1 } = samplePose(u);
    const weight = smooth(u / .22) * smooth((landing - u) / .15);
    const angle = turn * weight, scale = 1 - .2 * weight;
    const c = scale * Math.cos(angle), s = scale * Math.sin(angle);
    return {
      x: x + dx + (1 - c) * cx + s * cy,
      y: y + dy + (1 - c) * cy - s * cx,
      size, tiltDeg:angle * 180 / Math.PI, scale,
    };
  }
  at.motion = 'flight';
  at.centerAt = tSec => {
    if (!Number.isFinite(tSec)) throw RangeError('采样时间须为秒数');
    if (tSec <= start) return { x:x + cx, y:y + cy };
    if (tSec >= start + duration) return { x:end.x + cx, y:end.y + cy };
    const { dx, dy } = samplePose((tSec - start) / duration);
    return { x:x + dx + cx, y:y + dy + cy };
  };
  return at;
}

// 按弧长查找参数，避免在弯道处因参数密度变化而突然加速。
function byDistance(point) {
  const n = 512, lengths = [0];
  let prev = point(0);
  for (let i = 1; i <= n; i++) {
    const p = point(i / n);
    lengths.push(lengths[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
    prev = p;
  }
  const total = lengths[n];
  const end = point(1), tail = point(1 - 1 / n);
  const k = total / (total - lengths[n - 1]);
  return progress => {
    if (progress > 1) return {
      x:end.x + (progress - 1) * k * (end.x - tail.x),
      y:end.y + (progress - 1) * k * (end.y - tail.y),
    };
    let lo = 0, hi = n;
    const distance = clamp(progress) * total;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (lengths[mid] < distance) lo = mid;
      else hi = mid;
    }
    return point((lo + (distance - lengths[lo]) / (lengths[hi] - lengths[lo])) / n);
  };
}

// 积分平滑加速、匀速、平滑减速三段速度，再归一化为路程比例。
function cruise(u, rise = .2, fall = .2) {
  const integral = t => t ** 3 * (1 - t / 2);
  const total = 1 - (rise + fall) / 2;
  if (u < rise) return rise * integral(u / rise) / total;
  if (u > 1 - fall) return 1 - fall * integral((1 - u) / fall) / total;
  return (u - rise / 2) / total;
}

function makePath(from, to, path, arc) {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (path === 's') return u => {
    const wave = Math.sin(2 * Math.PI * u);
    const along = u - 0.024 * wave;
    const normal = -arc * wave * (1 + 0.075 * wave);
    return { x:dx * along - dy * normal, y:dy * along + dx * normal };
  };
  const origin = { x:0, y:0 }, end = { x:dx, y:dy };
  const ctrl = makeArcControlPoint(origin, end, arc);
  return u => evalQuadBezier(origin, ctrl, end, u);
}

function pathFlight({ from, to, path, arc, size, start, duration, entering, exiting, ease }) {
  const position = byDistance(makePath(from, to, path, arc));
  const dx = to.x - from.x, dy = to.y - from.y;
  const heading = Math.atan2(dy, dx);
  const turn = Math.atan2(Math.sin(heading - restAngle), Math.cos(heading - restAngle));
  const c = Math.cos(heading), s = Math.sin(heading);
  const landing = ease || exiting ? 1 : .85;
  const overshoot = landing === 1 ? 0 : Math.min(.02, .18 * size / Math.hypot(dx, dy));
  function distanceAt(u) {
    if (ease) return ease.progress(u);
    if (u <= landing) return (1 + overshoot) * cruise(u / landing, entering ? .06 : .24, exiting ? .06 : .2);
    const t = (u - landing) / (1 - landing);
    return 1 + overshoot * (1 - smooth(t)) * Math.cos(2 * Math.PI * t);
  }
  const at = makeFlight({ from, to, size, start, duration,
    samplePose(u) {
      const p = distanceAt(u), { x:dx, y:dy } = position(p);
      const a = position(p - .002), b = position(p + .002);
      const vx = b.x - a.x, vy = b.y - a.y;
      const tangent = Math.atan2(vy * c - vx * s, vx * c + vy * s);
      return { dx, dy, turn:turn + tangent, landing };
    },
  });
  at.sfx = { action:'whoosh', at_sec:start, duration_sec:duration,
    direction:dx >= 0 ? 'ltr' : 'rtl',
    velocity_curve:sampleCurveVelocity({progress:distanceAt}) };
  return at;
}

__exports.restAngle = restAngle;
__exports.tipRadius = tipRadius;
__exports.makeFlight = makeFlight;
__exports.byDistance = byDistance;
__exports.cruise = cruise;
__exports.pathFlight = pathFlight;
};
__mods['index.js'] = function (__req, __exports) {
{
const __re = __req('pointer.js');
__exports.cursorMove = __re.cursorMove;
__exports.drawCursor = __re.drawCursor;
__exports.cursorSvg = __re.cursorSvg;
}
{
const __re = __req('cursors.js');
__exports.CURSOR_VIEWBOX = __re.CURSOR_VIEWBOX;
__exports.CURSOR_HOTSPOTS = __re.CURSOR_HOTSPOTS;
__exports.CURSOR_PATHS = __re.CURSOR_PATHS;
}
{
const __re = __req('cursor-rig.js');
__exports.CURSOR_THEMES = __re.CURSOR_THEMES;
__exports.CURSOR_CURVES = __re.CURSOR_CURVES;
__exports.CURSOR_TILT_TIERS = __re.CURSOR_TILT_TIERS;
__exports.TAG_SPRING_DEFAULTS = __re.TAG_SPRING_DEFAULTS;
__exports.evalClickScale = __re.evalClickScale;
__exports.evaluateLaggedTagAnchor = __re.evaluateLaggedTagAnchor;
__exports.snapToFps = __re.snapToFps;
__exports.computeAdaptiveTiltDeg = __re.computeAdaptiveTiltDeg;
__exports.makeArcControlPoint = __re.makeArcControlPoint;
__exports.evalQuadBezier = __re.evalQuadBezier;
__exports.analyzeCurvePeak = __re.analyzeCurvePeak;
__exports.sampleCurveVelocity = __re.sampleCurveVelocity;
}
{
const __re = __req('drag-swing.mjs');
__exports.dragSwing = __re.dragSwing;
}
{
const __re = __req('figure-eight.js');
__exports.cursorFigureEight = __re.cursorFigureEight;
}
{
const __re = __req('sequence.js');
__exports.linkCursorMoves = __re.linkCursorMoves;
}


};
__mods['interpolate.js'] = function (__req, __exports) {
// 三次 Hermite 插值。每行依次为时间、各通道的值和对应的一阶导数。
function sample(keys, time) {
  const n = (keys[0].length - 1) / 2;
  if (time <= keys[0][0]) return keys[0].slice(1, n + 1);
  if (time >= keys.at(-1)[0]) return keys.at(-1).slice(1, n + 1);
  const i = keys.findIndex(key => key[0] >= time);
  const a = keys[i - 1], b = keys[i];
  const span = b[0] - a[0], u = (time - a[0]) / span, v = 1 - u;
  const result = [];
  for (let j = 1; j <= n; j++) {
    result.push(a[j] + (b[j] - a[j]) * u * u * (1 + 2 * v)
      + span * u * v * (v * a[j + n] - u * b[j + n]));
  }
  return result;
}

__exports.sample = sample;
};
__mods['pointer.js'] = function (__req, __exports) {
const {CURSOR_PATHS, CURSOR_HOTSPOTS, CURSOR_VIEWBOX, drawPoolCursor} = __req('cursors.js');
const {pathFlight} = __req('flight.js');
const {cursorRoute} = __req('route.js');
const {CURSOR_THEMES, CURSOR_CURVES, makeArcControlPoint, evalQuadBezier, computeAdaptiveTiltDeg,
  evalClickScale, analyzeCurvePeak, sampleCurveVelocity,} = __req('cursor-rig.js');

// 时长以秒为单位。
const durationSec = { approach: 0.48, strike: 0.56, exit: 0.36 };
const routeDuration = { approach: 19 / 30, strike: 22 / 30, exit: 14 / 30 };

function cursorStyle({
  x, y, height, macro = false, size, kind = 'arrow', theme = 'yangbuyiya',
  tiltDeg = 0, scale = 1, shadow = true, clickSec, tSec,
}) {
  if (!Object.hasOwn(CURSOR_THEMES, theme)) throw Error('未知光标主题 ' + theme);
  if (!['arrow','grab','hand'].includes(kind)) throw Error('未知光标形态 ' + kind);
  const px = size ?? height * (macro ? 0.1495 : 0.0921);
  if (![x, y, px, tiltDeg, scale].every(Number.isFinite) || px <= 0 || scale <= 0)
    throw Error('请检查热点坐标、尺寸与缩放');
  if (clickSec != null && ![clickSec,tSec].every(Number.isFinite))
    throw Error('点击需要 clickSec 与 tSec（秒）');
  const press = clickSec == null ? 1 : evalClickScale(tSec - clickSec);
  const { outerColor, accentColor: innerColor } = CURSOR_THEMES[theme];
  return { kind:kind === 'hand' ? 'grab' : kind, x, y, size:px, scale:scale * press,
    tiltDeg, shadow, outerColor, innerColor };
}

function drawCursor(ctx, options) {
  const style = cursorStyle({ ...options, height:options.height ?? ctx.canvas?.height });
  ctx.save();
  try {
    ctx.globalAlpha = 1;
    drawPoolCursor(ctx, style);
  } finally { ctx.restore(); }
}

// 将变换应用于包含外层和内层路径的同一个 <g>。
function cursorSvg(options) {
  const { kind, x, y, size, scale, tiltDeg, outerColor, innerColor } = cursorStyle(options);
  const [hx, hy] = CURSOR_HOTSPOTS[kind];
  const k = size * scale / CURSOR_VIEWBOX;
  return {
    transform: `translate(${x} ${y}) rotate(${tiltDeg}) scale(${k}) translate(${-hx} ${-hy})`,
    outer: { d: CURSOR_PATHS[kind].outer, fill: outerColor },
    inner: { d: CURSOR_PATHS[kind].inner, fill: innerColor },
  };
}

// 两点指向沿用经典动作。画幅用于判断入场和尺寸，距离不改变动作。
// 只有主动请求途经点、路线姿态或特殊编排时才切换到扩展工具。
function cursorMove({
  from, to, start = 0, duration, curve, arc,
  viewport, motion, path = 'arc', size,
  via, fromTiltDeg, toTiltDeg, minScale, timing, carry, maxTiltDeg, heading, turnSec,
}) {
  const explicitCurve = curve !== undefined;
  const routeOptions = [via,fromTiltDeg,toTiltDeg,minScale,timing,carry,heading,turnSec]
    .some(value => value !== undefined);
  if (motion === undefined) {
    motion = path === 's' ? 'flight' : routeOptions ? 'route' : 'classic';
  }
  if (explicitCurve && !Object.hasOwn(CURSOR_CURVES, curve)) throw Error('光标曲线可用 approach、strike、exit');
  if (!['auto','classic','flight','route'].includes(motion) || !['arc','s'].includes(path)
      || (['classic','route'].includes(motion) && path === 's')) throw RangeError('请检查光标动作和路径组合');
  if (viewport !== undefined && (![viewport?.width,viewport?.height].every(Number.isFinite)
      || viewport.width <= 0 || viewport.height <= 0)) throw RangeError('需要正数画幅宽高');
  if (maxTiltDeg !== undefined && (!Number.isFinite(maxTiltDeg) || maxTiltDeg < 0))
    throw RangeError('倾角上限须为非负数');
  if (arc === undefined) arc = motion === 'route' && fromTiltDeg === null && toTiltDeg === null ? 0 : 0.16;
  if (![from?.x,from?.y,to?.x,to?.y,start,arc].every(Number.isFinite)
      || (duration != null && (!Number.isFinite(duration) || duration <= 0))
      || (size !== undefined && (!Number.isFinite(size) || size <= 0)))
    throw Error('请检查光标起止坐标、时间与弧度');
  const a = {x:from.x,y:from.y}, b = {x:to.x,y:to.y};
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const outside = p => !!viewport && (p.x < 0 || p.x >= viewport.width || p.y < 0 || p.y >= viewport.height);
  const entering = outside(a), exiting = outside(b);
  if (viewport) size ??= viewport.height * 0.0921;
  if (motion === 'route') {
    if (!size) throw RangeError('连续路径需要 viewport 或 size');
    const gesture = curve ?? (entering && !exiting ? 'approach' : 'strike');
    duration ??= via?.length ? 1.2 : routeDuration[gesture];
    if (heading === 'travel' && maxTiltDeg !== undefined)
      throw RangeError('跟随路径时由切线控制方向，不能再指定 maxTiltDeg');
    if (turnSec !== undefined && heading !== 'travel')
      throw RangeError("turnSec 仅适用于 heading: 'travel'");
    if (timing === 'keyframes' && (explicitCurve || carry !== undefined))
      throw RangeError('逐点编排不能同时指定缓动曲线或衔接速度');
    return cursorRoute({from:a,to:b,via,fromTiltDeg,toTiltDeg,minScale,
      curve:gesture,arc,timing,carry,maxTiltDeg,heading,turnSec,
      entering,exiting,size,start,duration});
  }
  if (routeOptions)
    throw RangeError("途经点、端点朝向和最小缩放需要 motion: 'route'");
  // 只有显式传入 auto 时才按距离选择动作。
  const flight = motion === 'flight' || (motion === 'auto' && (path === 's' ||
    (!explicitCurve && viewport && (entering || exiting ||
      distance >= 0.4 * Math.hypot(viewport.width, viewport.height)))));
  if (flight && maxTiltDeg !== undefined) throw RangeError('飞行沿切线转向，限制倾角请使用 route 或 classic');
  if (flight && distance > 1e-6) {
    if (!size) throw RangeError('飞行动作需要 viewport 或 size');
    duration ??= path === 's' ? 1.85 : exiting ? 0.65 : entering ? 0.85 : 1.2;
    return pathFlight({from:a,to:b,path,arc,size,start,duration,entering,exiting,ease:CURSOR_CURVES[curve]});
  }
  curve ??= motion === 'classic' && viewport && !entering ? 'strike' : 'approach';
  duration ??= durationSec[curve];
  const ctrl = makeArcControlPoint(a,b,arc);
  const ease = CURSOR_CURVES[curve];
  const refSpeed = distance * analyzeCurvePeak(ease).maxDeriv / duration;
  const style = size === undefined ? {} : {size};
  function at(tSec) {
    if (!Number.isFinite(tSec)) throw Error('采样时间须为秒数');
    if (tSec < start) return {...a,...style,tiltDeg:0};
    if (tSec >= start + duration) return {...b,...style,tiltDeg:0};
    const u = (tSec-start) / duration;
    const { x, y, dxdu, dydu } = evalQuadBezier(a,ctrl,b,ease.progress(u));
    const speed = ease.speed(u) / duration;
    return { x, y, ...style, tiltDeg:computeAdaptiveTiltDeg({
      vx:dxdu*speed, vy:dydu*speed, refSpeed, maxTiltDeg, tier:curve, coordSystem:'canvas2d',
    }) };
  }
  at.motion = 'classic';
  at.sfx = { action:'whoosh', at_sec:start, duration_sec:duration,
    direction:b.x>=a.x?'ltr':'rtl', velocity_curve:sampleCurveVelocity(ease) };
  return at;
}

__exports.drawCursor = drawCursor;
__exports.cursorSvg = cursorSvg;
__exports.cursorMove = cursorMove;
};
__mods['route.js'] = function (__req, __exports) {
// 用箭尖的接触点定义连续路径。
const {restAngle, tipRadius} = __req('flight.js');
const {sample} = __req('interpolate.js');
const {CURSOR_CURVES, makeArcControlPoint, evalQuadBezier, computeAdaptiveTiltDeg, sampleCurveVelocity,} = __req('cursor-rig.js');

const rad = Math.PI / 180;
const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
const unwrap = (a,ref) => a + 360 * Math.round((ref-a)/360);

// 按弦长参数化的自然三次样条，端点的二阶导数为零。姿态不改变路径。
function spline(points) {
  const n = points.length-1;
  const h = points.slice(1).map((p,i) => distance(p,points[i]));
  if (h.some(d => d < 1e-6)) throw RangeError('连续路径的相邻坐标不能重合');
  function axis(key) {
    const values = points.map(p => p[key]);
    const slope = h.map((d,i) => (values[i+1]-values[i])/d);
    const upper = [], second = [];
    for (let i=0; i<=n; i++) {
      const left = h[i-1] ?? 0, right = h[i] ?? 0;
      if (!i || i===n) {
        upper[i] = second[i] = 0;
        continue;
      }
      const delta = slope[i] - slope[i-1];
      const pivot = 2*(left+right) - left*(upper[i-1] ?? 0);
      upper[i] = right/pivot;
      second[i] = (6*delta - left*(second[i-1] ?? 0))/pivot;
    }
    for (let i=n-1; i>=0; i--) second[i] -= upper[i]*second[i+1];
    return (i,u) => {
      const v = 1-u, d = h[i], a = second[i], b = second[i+1];
      return [
        v*values[i]+u*values[i+1] + d*d/6*((v*v*v-v)*a+(u*u*u-u)*b),
        slope[i] + d/6*((1-3*v*v)*a+(3*u*u-1)*b),
      ];
    };
  }
  const X = axis('x'), Y = axis('y');
  return (i,u) => {
    const [x,dx] = X(i,u), [y,dy] = Y(i,u);
    return {x,y,tiltDeg:(Math.atan2(dy,dx)-restAngle)/rad};
  };
}

// 按弧长建立查找表，同时展开角度，使正向和反向采样一致。
function measure(points, evaluate) {
  const steps = 192;
  const lengths = [0], turns = [], knots = [0];
  let p = evaluate(0,0), total = 0;
  turns.push(unwrap(p.tiltDeg,0));
  for (let i=0; i<points.length-1; i++) {
    for (let j=1; j<=steps; j++) {
      const q = evaluate(i,j/steps);
      total += distance(p,q);
      lengths.push(total);
      turns.push(unwrap(q.tiltDeg,turns.at(-1)));
      p = q;
    }
    knots.push(total);
  }
  function pose(s) {
    if (s <= 0) return {x:points[0].x,y:points[0].y,tiltDeg:turns[0]};
    if (s >= total) return {x:p.x,y:p.y,tiltDeg:turns.at(-1)};
    let lo=0, hi=lengths.length-1;
    while (hi-lo>1) {
      const mid = (lo+hi)>>1;
      if (lengths[mid]<s) lo=mid;
      else hi=mid;
    }
    const fraction = (s-lengths[lo])/(lengths[hi]-lengths[lo]);
    const q = evaluate(Math.floor(lo/steps),((lo%steps)+fraction)/steps);
    q.tiltDeg = unwrap(q.tiltDeg,turns[lo]);
    return q;
  }
  return {pose,total,knots};
}

// 两点间使用与普通移动相同的二次贝塞尔弧线。
function arcPath(from,to,arc) {
  const total = distance(from,to);
  if (total < 1e-6) throw RangeError('连续路径的相邻坐标不能重合');
  const ctrl = makeArcControlPoint(from,to,arc);
  const chord = unwrap((Math.atan2(to.y-from.y,to.x-from.x)-restAngle)/rad,0);
  function pose(s) {
    const {x,y,dxdu,dydu} = evalQuadBezier(from,ctrl,to,s/total);
    return {x,y,tiltDeg:unwrap((Math.atan2(dydu,dxdu)-restAngle)/rad,chord)};
  }
  return {pose,total,knots:[0,total]};
}

// 在缓动进度上匹配指定的到达时刻，用调和平均保持途经点两侧的速度连续。
function clock(points,knots,duration,progress,entering,exiting,keyframes) {
  const total = knots.at(-1), keys = [[0,0]];
  const phase = keyframes ? t => t : t => progress(t/duration);
  let last = 0;
  points.forEach(({at},i) => {
    if (at === undefined) return;
    const u = Number.isFinite(at) ? phase(at) : NaN;
    if (!Number.isFinite(u) || at <= last || at >= duration || u <= keys.at(-1)[0] || u >= phase(duration))
      throw RangeError('途经时刻须在动作内逐个递增，单位为相对起点的秒数');
    keys.push([u,knots[i]]);
    last = at;
  });
  if (!keyframes && keys.length===1) return t => phase(t)*total;
  keys.push([phase(duration),total]);
  const slopes = keys.slice(1).map(([t,s],i) => (s-keys[i][1])/(t-keys[i][0]));
  for (let i=0; i<keys.length; i++) {
    const a=slopes[i-1], b=slopes[i];
    const v = !i ? (!keyframes || entering ? b : 0)
      : i===slopes.length ? (!keyframes || exiting ? a : 0) : 2*a*b/(a+b);
    keys[i].push(v);
  }
  return time => sample(keys,phase(time))[0];
}

const smooth = u => {
  const t = Math.min(1,Math.max(0,u));
  return t*t*(3-2*t);
};

// 对称采样速度，只平滑倾角，保持箭尖的位置和时序。
function adaptivePose(position,duration,fromTiltDeg,toTiltDeg,maxTiltDeg) {
  const taps = [[-2,.14],[-1,.23],[0,.26],[1,.23],[2,.14]];
  const step = Math.min(.012,duration/32);
  const derivative = t => {
    const a=position(t-step/2), b=position(t+step/2);
    return {x:b.x-a.x,y:b.y-a.y};
  };
  let refSpeed=0;
  for(let j=0;j<=96;j++){
    const {x,y}=derivative(duration*j/96);
    refSpeed=Math.max(refSpeed,Math.hypot(x,y));
  }
  const first=fromTiltDeg ?? position(0).tiltDeg;
  const last=unwrap(toTiltDeg ?? position(duration).tiltDeg,first);
  return t => {
    const u=t/duration;
    if(u<=0)return first;
    if(u>=1)return last;
    let vx=0,vy=0;
    for(const [i,w] of taps){
      const v=derivative(t+i*step);
      vx+=v.x*w; vy+=v.y*w;
    }
    const bank=computeAdaptiveTiltDeg({vx,vy,refSpeed,maxTiltDeg,coordSystem:'canvas2d'});
    return first+(last-first)*smooth(u/.85)+bank*smooth(u/.14)*smooth((1-u)/.18);
  };
}

// 沿路径方向转动，仅在起止区间混合指定姿态。
function travelPose(position,duration,fromTiltDeg,toTiltDeg,turnSec) {
  const span=Math.min(duration*.45,turnSec);
  const step=Math.min(.047,duration/36);
  // 对局部切线方向加权，减弱急弯处的抖动。
  const weights=[1,16,120,560,1820,4368,8008,11440,12870,11440,8008,4368,1820,560,120,16,1];
  const first=position(0).tiltDeg;
  const shift=fromTiltDeg==null ? 0 : unwrap(first,fromTiltDeg)-first;
  const last=position(duration).tiltDeg+shift;
  const landing=toTiltDeg==null ? null : unwrap(toTiltDeg,last);
  return t=>{
    let bearing=shift;
    for(let j=-8;j<=8;j++)bearing+=weights[j+8]*position(t+j*step).tiltDeg/65536;
    if(fromTiltDeg!=null && t<span)return fromTiltDeg+(bearing-fromTiltDeg)*smooth(t/span);
    if(landing!=null && t>duration-span)return landing+(bearing-landing)*smooth((duration-t)/span);
    return bearing;
  };
}

function cursorRoute({from,to,via=[],entering,exiting,start,duration,size,curve,arc,
  timing='curve',carry=[0,0],heading='pointer',turnSec=.30,
  fromTiltDeg=heading==='travel'?null:0,toTiltDeg=heading==='travel'?null:0,minScale=1,maxTiltDeg=18}) {
  if (!Array.isArray(via) || via.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))
      || [fromTiltDeg,toTiltDeg].some(v => v !== null && !Number.isFinite(v))
      || !Number.isFinite(minScale) || minScale<=0 || minScale>1
      || !['pointer','travel'].includes(heading) || !Number.isFinite(turnSec) || turnSec<=0
      || !['curve','keyframes'].includes(timing) || !Array.isArray(carry) || carry.length!==2
      || !carry.every(v=>Number.isFinite(v)&&v>=0&&v<=1) || carry[0]+carry[1]>=2)
    throw RangeError('请检查连续路径的途经点、朝向、时序与缩放');
  const points = [from,...via.map(({x,y,at}) => ({x,y,at})),to];
  const {pose,total,knots} = via.length ? measure(points,spline(points)) : arcPath(from,to,arc);
  const [a,b]=carry, ease=CURSOR_CURVES[curve];
  // 起止速度的积分与剩余位移的缓动相加，保持途经点数量不影响节奏。
  const progress = u => u<=0 ? 0 : u>=1 ? 1
    : a*u*(1-u/2)+b*u*u/2+(1-(a+b)/2)*ease.progress(u);
  const travel = clock(points,knots,duration,progress,entering,exiting,timing==='keyframes');
  const position = t => pose(t<=0 ? 0 : t>=duration ? total : travel(t));
  const tilt = heading==='travel' ? travelPose(position,duration,fromTiltDeg,toTiltDeg,turnSec)
    : fromTiltDeg===null && toTiltDeg===null ? null
    : adaptivePose(position,duration,fromTiltDeg,toTiltDeg,maxTiltDeg);
  function at(t) {
    if (!Number.isFinite(t)) throw RangeError('采样时间须为秒数');
    const age = t<=start ? 0 : t>=start+duration ? duration : t-start;
    const s = age<=0 ? 0 : age>=duration ? total : travel(age);
    const scale = 1-(1-minScale)*Math.sin(Math.PI*s/total)**2;
    const q=pose(s);
    if (tilt) q.tiltDeg=tilt(age);
    return {...q,size,scale};
  }
  at.motion = 'route';
  at.contacts = Object.freeze(points.filter(p=>p.at!==undefined).map(p=>start+p.at));
  at.centerAt = t => {
    const {x,y,tiltDeg,scale}=at(t), a=restAngle+tiltDeg*rad, r=size*scale*tipRadius;
    return {x:x-r*Math.cos(a),y:y-r*Math.sin(a)};
  };
  at.sfx = {action:'whoosh',at_sec:start,duration_sec:duration,direction:to.x>=from.x?'ltr':'rtl',
    velocity_curve:sampleCurveVelocity({progress:u=>travel(u*duration)/total})};
  return at;
}

__exports.cursorRoute = cursorRoute;
};
__mods['sequence.js'] = function (__req, __exports) {
// 在相邻动作的衔接区匹配两端的姿态和速度，避开需要准时命中的点。
const {restAngle, tipRadius} = __req('flight.js');
const {sample} = __req('interpolate.js');

const gap=(p,q)=>Math.hypot(q.x-p.x,q.y-p.y);
const align=(pose,angle)=>pose.tiltDeg+360*Math.round((angle-pose.tiltDeg)/360);
const start=path=>path.sfx.at_sec;
const end=path=>start(path)+path.sfx.duration_sec;

function corner(a,b,radius){
  const time=start(b), left=time-radius, right=time+radius;
  const eps=Math.min(.0001,radius*.01);
  function key(path,t,angle){
    const p=path(t),before=path(t-eps),after=path(t+eps);
    const tilt=align(p,angle);
    return [t,p.x,p.y,tilt,p.scale,(after.x-before.x)/(2*eps),(after.y-before.y)/(2*eps),
      (align(after,tilt)-align(before,tilt))/(2*eps),(after.scale-before.scale)/(2*eps)];
  }
  const entry=key(a,left,a(left).tiltDeg);
  const keys=[entry,key(b,right,entry[3])];
  const size=a(left).size;
  return {left,right,pose(t){
    const [x,y,tiltDeg,scale]=sample(keys,t);
    return {x,y,tiltDeg,scale:Math.max(.001,Math.min(1,scale)),size};
  }};
}

function linkCursorMoves(moves,{blendSec=.12}={}){
  if(!Array.isArray(moves)||moves.length<2||moves.some(m=>typeof m!=='function'||m.motion!=='route'))
    throw RangeError('连续穿行需要至少两段 route');
  // 跨越 ±180° 时展开角度，避免插值多转一圈。
  const paths=[];
  for(const move of moves){
    const prev=paths.at(-1);
    const p=move(start(move));
    const shift=prev ? 360*Math.round((prev(end(prev)).tiltDeg-p.tiltDeg)/360) : 0;
    paths.push(shift ? Object.assign(t=>{
      const q=move(t);
      return {...q,tiltDeg:q.tiltDeg+shift};
    },{sfx:move.sfx,contacts:move.contacts}) : move);
  }
  const radii=Array.isArray(blendSec)?blendSec.slice():Array(paths.length-1).fill(blendSec);
  if(radii.length!==paths.length-1 || radii.some(v=>!Number.isFinite(v)||v<=0))
    throw RangeError('每个交接点需要正数过渡半径（秒）');
  const joins=radii.map((r,i)=>{
    const a=paths[i],b=paths[i+1],p=a(end(a)),q=b(start(b));
    if(Math.abs(end(a)-start(b))>1e-7 || gap(p,q)>1e-5 || p.size!==q.size)
      throw RangeError('请对齐两段的时刻、热点与尺寸');
    if((radii[i-1]??0)+r>=a.sfx.duration_sec || r>=b.sfx.duration_sec)
      throw RangeError('过渡区间不能重叠或越过起止点');
    if(a.contacts.some(t=>t>end(a)-r) || b.contacts.some(t=>t<start(b)+r))
      throw RangeError('过渡区间内有定时途经点，请缩小 blendSec 或分开动作');
    return corner(a,b,r);
  });
  const first=start(paths[0]), last=end(paths.at(-1)),duration=last-first;
  function at(t){
    if(!Number.isFinite(t))throw RangeError('采样时间须为秒数');
    for(let i=0;i<joins.length;i++){
      const join=joins[i];
      if(t<join.left)return paths[i](t);
      if(t<=join.right)return join.pose(t);
    }
    return paths.at(-1)(t);
  }
  at.motion='sequence';
  at.centerAt=t=>{
    const p=at(t),a=restAngle+p.tiltDeg*Math.PI/180,r=p.size*p.scale*tipRadius;
    return {x:p.x-r*Math.cos(a),y:p.y-r*Math.sin(a)};
  };
  const step=Math.min(.004*duration,.005);
  const speeds=Array.from({length:25},(_,i)=>{
    const t=first+i*duration/24,lo=Math.max(first,t-step),hi=Math.min(last,t+step);
    return gap(at(lo),at(hi))/(hi-lo);
  });
  const peak=Math.max(...speeds,1e-7);
  at.sfx={action:'whoosh',at_sec:first,duration_sec:duration,
    direction:at(last).x>=at(first).x?'ltr':'rtl',velocity_curve:speeds.map(s=>+(s/peak).toFixed(4))};
  return at;
}

__exports.linkCursorMoves = linkCursorMoves;
};
const { cursorMove, cursorFigureEight, dragSwing, drawCursor, evalClickScale,
  evaluateLaggedTagAnchor, CURSOR_THEMES } = __req('index.js');
Object.assign(globalThis, { cursorMove, cursorFigureEight, dragSwing, drawCursor,
  evalClickScale, evaluateLaggedTagAnchor, CURSOR_THEMES });