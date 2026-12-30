// Studio gestures extend the original 512-unit cursor rig. They never move the
// contact, synthesize a click or mutate a sampled motion. Safe to seek backwards.
(() => {
  'use strict';

  const clamp = x => Math.max(0, Math.min(1, x));
  const ease = x => clamp(x) ** 2 * (3 - 2 * clamp(x));
  const mix = (a, b, t) => a + (b - a) * t;
  const startOf = m => m.at ?? m.start;
  const intent = (cursor, m) => m?.gesture ?? cursor.gesture ?? (m?.grip ? 'auto' : 'classic');
  const force = { subtle: .46, natural: 1, lively: 1.5 };

  // Only one silhouette is visible at any instant. Switch at the small end
  // of the scale pulse, then let the palm overshoot once as it opens.
  function pop(hand, amount, power) {
    const split = .38;
    if (amount < split)
      return { gesture: 'arrow', gestureScale: 1 - .33 * ease(amount / split) };
    const u = (clamp(amount) - split) / (1 - split);
    const rebound = .065 * power * Math.sin(Math.PI * clamp((u - .42) / .58));
    return { ...hand, gestureScale: mix(.64, 1, ease(u / .72)) + rebound };
  }

  function palm(amount) {
    const gripAmount = clamp(amount);
    return { gesture: gripAmount < .02 ? 'open' : gripAmount > .98 ? 'fist' : 'half', gripAmount };
  }

  function sample(video, t, pose = {}) {
    const { cursor, fps } = video;
    if (!cursor || video.legacy) return {};
    const power = force[cursor.express] ?? 1;
    const moves = cursor.motions ?? [];
    const current = moves.findLast(m => startOf(m) <= t + 1e-10);
    const motionRange = globalThis.ReviewPlayer?.motionRange;
    const guided = Number.isFinite(pose.guideGrip);
    // A move owns its dwell (including a subsequent click). A drag releases
    // exactly at its last contact, even if it is the last move in the film.
    const ended = current && (guided || current.type === 'drag') && t + 1e-10 >= motionRange(current).end;
    const active = ended ? undefined : current;
    const mode = intent(cursor, active);
    if (mode !== 'classic' && mode !== 'auto') return { gesture: mode };
    if (active?.gesture === 'classic') return {};
    if (guided && (active?.gesture ?? cursor.gesture) !== 'classic')
      return pop(palm(pose.guideGrip), pose.guideBlend ?? 1, power);

    // Both shoulders are outside the drag. Adjacent grabs share the open hand
    // rather than cutting briefly back to an arrow between two gestures.
    let reach = 0;
    for (const m of moves) {
      if (m.type !== 'drag' || intent(cursor, m) !== 'auto' || startOf(m) - t > .24) continue;
      const { start, end } = motionRange(m);
      if (t > end + .2) continue;
      const close = Math.min(.14, (end - start) * .65);
      const release = Math.min(.105, (end - start) * .44);
      if (start - close * .45 <= t && t + 1e-10 < end) {
        const grip = ease((t - start) / close + .45) * ease((end - t) / release);
        // Contact compression and lift are independent of the click spring.
        const dt = t - start;
        const settle = ease(1 - Math.abs(dt) / .075);
        const lift = ease(1 - Math.abs(dt - .125) / .12);
        return { ...palm(grip), gestureScale: 1 + power * (.045 * lift - .055 * settle) };
      }
      reach = Math.max(reach, Math.min(clamp((t - start + .24) / .15), clamp((end + .2 - t) / .13)));
    }

    // Explicit clicks only. Merely passing over a button cannot trigger a hand.
    let point = 0;
    if (mode === 'auto') {
      for (const click of cursor.clicks ?? []) {
        const dt = t - Math.ceil(click.at * fps - 1e-8) / fps;
        point = Math.max(point, Math.min(clamp((dt + .16) / .14), clamp((.265 - dt) / .115)));
      }
    }
    if (point && point >= reach) return pop({ gesture: 'point' }, point, power * .42);
    if (reach) return pop(palm(0), reach, power);
    return {};
  }

  // Fixed palm contact. Each column is a fingertip in the open and curled
  // silhouettes. The little finger curls first, then ring, middle and index.
  const fingers = [
    [133, 73, 159, 146],
    [247, 34, 252, 119],
    [357, 63, 346, 133],
    [451, 126, 438, 161],
  ];

  const thumbCurl = grip => ease((grip - .32) / .66);

  function gripPath(ctx, grip) {
    const thumb = thumbCurl(grip);
    const left = mix(138, 123, grip);
    const wrist = mix(273, 251, thumb);
    ctx.moveTo(left, wrist);
    fingers.forEach(([x0, y0, x1, y1], i) => {
      const curl = ease((grip - .055 * (3 - i)) / .835);
      const x = mix(x0, x1, curl);
      const y = mix(y0, y1, curl);
      const r = i === 3 ? 29 : 32;
      const vx = 190 + i * 94, vy = mix(211, 199, curl) + (i === 2 ? 18 : 0);
      ctx.lineTo(x - r, y + r);
      ctx.bezierCurveTo(x - r, y - r / 3, x + r, y - r / 3, x + r, y + r);
      if (i < 3) {
        ctx.lineTo(vx, vy);
        ctx.bezierCurveTo(vx, vy + 21, vx + 30, vy + 21, vx + 30, vy);
      }
    });
    ctx.lineTo(465, 278);
    ctx.bezierCurveTo(459, 493 - 16 * grip, 176, 541 - 21 * grip, 82, 370);
    ctx.lineTo(37, mix(279, 320, thumb));
    ctx.bezierCurveTo(10, mix(234, 275, thumb), 66, mix(201, 224, thumb), 94, mix(239, 251, thumb));
    ctx.bezierCurveTo(108, wrist - mix(13, 1, thumb), left - 4, wrist + 23, left, wrist);
    ctx.closePath();
  }

  // A long index and three folded fingers. Rotating this same profile around
  // its fingertip creates the horizontal pointing gesture.
  function pointPath(ctx) {
    ctx.moveTo(124, 257);
    ctx.lineTo(124, 73);
    ctx.bezierCurveTo(124, 25, 196, 25, 196, 73);
    ctx.lineTo(196, 209);
    ctx.bezierCurveTo(196, 226, 220, 226, 220, 209);
    ctx.lineTo(220, 194);
    ctx.bezierCurveTo(220, 150, 286, 150, 286, 194);
    ctx.lineTo(286, 228);
    ctx.bezierCurveTo(286, 246, 312, 246, 312, 228);
    ctx.lineTo(312, 216);
    ctx.bezierCurveTo(312, 174, 375, 174, 375, 216);
    ctx.lineTo(375, 256);
    ctx.bezierCurveTo(375, 273, 400, 273, 400, 256);
    ctx.bezierCurveTo(400, 213, 462, 212, 462, 255);
    ctx.lineTo(462, 307);
    ctx.bezierCurveTo(462, 504, 216, 536, 111, 393);
    ctx.lineTo(41, 298);
    ctx.bezierCurveTo(9, 253, 68, 216, 101, 265);
    ctx.bezierCurveTo(111, 280, 124, 273, 124, 257);
    ctx.closePath();
  }

  function pinchPath(ctx) {
    ctx.moveTo(62, 146);
    ctx.bezierCurveTo(23, 117, 103, 31, 173, 37);
    ctx.bezierCurveTo(244, 40, 261, 105, 297, 164);
    ctx.bezierCurveTo(315, 125, 355, 133, 371, 178);
    ctx.bezierCurveTo(405, 156, 434, 191, 438, 222);
    ctx.bezierCurveTo(510, 245, 475, 438, 337, 462);
    ctx.bezierCurveTo(230, 482, 151, 424, 119, 365);
    ctx.lineTo(52, 254);
    ctx.bezierCurveTo(21, 203, 85, 165, 118, 211);
    ctx.lineTo(153, 259);
    ctx.bezierCurveTo(190, 312, 260, 251, 219, 179);
    ctx.lineTo(190, 126);
    ctx.bezierCurveTo(147, 65, 120, 189, 62, 146);
    ctx.closePath();
  }

  // The pen crosses behind the fingers and exits exactly at the nib.
  function penPath(ctx) {
    ctx.moveTo(48, 458);
    ctx.lineTo(110, 344);
    ctx.lineTo(388, 63);
    ctx.bezierCurveTo(434, 16, 497, 79, 451, 126);
    ctx.lineTo(168, 405);
    ctx.lineTo(55, 469);
    ctx.quadraticCurveTo(38, 480, 48, 458);
    ctx.closePath();
  }

  // All boxes and origins are in the same 512-unit space as cursor-grab.svg.
  // Shadows are excluded from the selectable bounds.
  function shape(pose) {
    const type = pose.gesture;
    const horizontal = type === 'direct';
    const index = type === 'point' || horizontal;
    const pencil = type === 'pen';
    const pinch = type === 'pinch';
    const grip = pose.gripAmount ?? (type === 'open' ? 0 : type === 'half' ? .5 : 1);
    const angle = ((pose.tiltDeg ?? 0) + (horizontal ? 90 : 0)) * Math.PI / 180;
    const scale = pose.size * (pose.scale ?? 1) * (pose.gestureScale ?? 1) / 512;
    const [hx, hy] = index ? [160, 22] : pinch ? [77, 173] : pencil ? [32, 484] : [256, 300];
    const top = index || pinch || pencil ? 0 : mix(0, 82, ease((grip - .11) / .835));
    return { hx, hy, angle, scale, top, grip, index, pencil, pinch };
  }

  function bounds(pose) {
    const { hx, hy, angle, scale, top } = shape(pose);
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    const u = 256 - hx, v = (512 + top) / 2 - hy;
    const w = 512 * Math.abs(c) + (512 - top) * Math.abs(s);
    const h = 512 * Math.abs(s) + (512 - top) * Math.abs(c);
    return { x: pose.x + u * c - v * s - w / 2, y: pose.y + u * s + v * c - h / 2, w, h };
  }

  function paint(ctx, colors, shadow) {
    ctx.strokeStyle = colors.outerColor;
    ctx.fillStyle = colors.accentColor;
    ctx.lineWidth = 60;
    ctx.lineJoin = ctx.lineCap = 'round';
    if (shadow) {
      ctx.shadowColor = 'rgba(0,0,0,.28)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 12;
    } else ctx.shadowColor = 'transparent';
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    ctx.fill();
  }

  function draw(ctx, pose, theme = pose.theme ?? 'yangbuyiya') {
    if (!pose.gesture || pose.gesture === 'classic') return globalThis.drawCursor(ctx, { ...pose, theme });
    if (pose.gesture === 'arrow')
      return globalThis.drawCursor(ctx, { ...pose, theme, kind: 'arrow', scale: (pose.scale ?? 1) * (pose.gestureScale ?? 1) });
    const colors = globalThis.CURSOR_THEMES[theme];
    const { hx, hy, angle, scale, grip, index, pencil, pinch } = shape(pose);
    ctx.save();
    try {
      ctx.globalAlpha = 1;
      ctx.translate(pose.x, pose.y);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      ctx.translate(-hx, -hy);
      if (pencil) {
        ctx.beginPath();
        penPath(ctx);
        paint(ctx, colors, pose.shadow !== false);
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.moveTo(107, 344);
        ctx.lineTo(168, 407);
        ctx.moveTo(370, 77);
        ctx.lineTo(435, 143);
        ctx.stroke();
        ctx.translate(114, 18);
        ctx.scale(.72, .72);
      }
      ctx.beginPath();
      if (index) pointPath(ctx);
      else if (pinch) pinchPath(ctx);
      else gripPath(ctx, grip);
      paint(ctx, colors, !pencil && pose.shadow !== false);

      const thumb = ease((grip - .5) / .5);
      if (!index && !pinch && thumb > 0) {
        // The thumb folds last and opens first. Its seam grows out of the
        // silhouette rather than appearing at a fixed point in the palm.
        const x = 112 + 171 * thumb, y = mix(273, 251, thumbCurl(grip));
        ctx.lineWidth = 25 * ease(thumb / .31);
        ctx.beginPath();
        ctx.moveTo(112, y);
        ctx.bezierCurveTo(x - 120 * thumb, y, x, y - 42 * thumb, x, y + 33 * thumb);
        ctx.bezierCurveTo(x, y + 86 * thumb, x - 55 * thumb, y + 83 * thumb, x - 110 * thumb, y + 85 * thumb);
        ctx.stroke();
      }
    } finally { ctx.restore(); }
  }

  // Render the inspector's actual cursor, not an unrelated icon font.
  function preview(ctx, gesture, theme) {
    const { width, height } = ctx.canvas;
    if (!width || !height) return;
    const size = Math.min(width, height) * .88;
    const pose = { x: 0, y: 0, size, shadow: false };
    if (!gesture || gesture === 'arrow' || gesture === 'auto') {
      pose.kind = 'arrow';
      pose.x = -size * 174 / 512;
      pose.y = -size * 182 / 512;
    } else if (gesture === 'grab' || gesture === 'classic') {
      pose.kind = 'grab';
      pose.y = size * 44 / 512;
    } else {
      pose.gesture = gesture;
      const box = bounds(pose);
      pose.x = -box.x - box.w / 2;
      pose.y = -box.y - box.h / 2;
    }
    ctx.save();
    try {
      ctx.resetTransform();
      ctx.clearRect(0, 0, width, height);
      ctx.translate(width / 2, height / 2);
      draw(ctx, pose, theme);
    } finally { ctx.restore(); }
  }

  globalThis.ReviewHands = { sample, draw, bounds, preview };
})();
