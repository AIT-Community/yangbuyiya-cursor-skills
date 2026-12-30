// Portable Canvas renderer. The cursor bundle is loaded before this script.
// Sampling is absolute; the editor, thumbnails and exported players all use
// the same coordinate system and never mutate the supplied project.
(() => {
  'use strict';
  const fontFamily = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  const motionCache = new WeakMap();
  const eventTime = (seconds, fps) => Math.ceil(seconds * fps - 1e-8) / fps;
  const inside = (item, t) => item.start <= t && t < item.end;

  function point(value, targets) {
    if (typeof value !== 'string') return { x: value[0], y: value[1] };
    const el = targets.get(value);
    if (!el) throw Error('未找到锚点 ' + value);
    const [u, v] = el.anchor ?? [0.5, 0.5];
    return { x: el.x + el.w * u, y: el.y + el.h * v };
  }

  function motion(video, cursorAPI = globalThis) {
    const { width, height, cursor } = video;
    const targets = new Map();
    for (const s of video.scenes) {
      for (const el of s.elements) targets.set(el.id, el);
    }
    const size = cursor.size ?? height * 0.075;
    const options = cursor.motions.map(m => ({
      from: point(m.from, targets), to: point(m.to, targets),
      start: m.start, duration: m.duration, viewport: { width, height }, size,
      via: m.via?.length ? m.via.map(([x, y, at]) => ({ x, y, at })) : undefined,
      arc: m.arc, curve: m.curve,
    }));
    // Include resolved targets so moving a bound element invalidates its
    // motion even when the editor keeps the same object reference.
    const signature = JSON.stringify(options);
    const cached = motionCache.get(cursor);
    if (cached?.signature === signature && cached.api === cursorAPI) return cached.sample;
    const paths = options.map(opt => cursorAPI.cursorMove(opt));
    function sample(t) {
      let i = options.length - 1;
      while (i > 0 && options[i].start > t) i--;
      return paths[i](t);
    }
    motionCache.set(cursor, { signature, api: cursorAPI, sample });
    return sample;
  }

  function frame(video, seconds) {
    const { fps, duration, cursor } = video;
    const index = Math.max(0, Math.min(Math.floor(seconds * fps + 1e-8), Math.ceil(duration * fps) - 1));
    const t = index / fps;
    const scene = video.scenes.findLast(s => inside(s, t));
    const click = cursor?.clicks?.findLast(c => eventTime(c.at, fps) <= t);
    const elapsed = click ? t - eventTime(click.at, fps) : Infinity;
    if (!cursor?.motions?.length) return { t, scene, elapsed };
    const sample = motion(video);
    const pose = sample(t);
    const size = pose.size * (pose.scale ?? 1);
    const pointer = { id: cursor.id, type: 'cursor', name: '鼠标指针',
      x: pose.x - size * .1, y: pose.y - size * .1, w: size, h: size };
    const label = cursor.tag;
    let tag;
    if (label) {
      const base = globalThis.evaluateLaggedTagAnchor(sample, t);
      const scale = (cursor.size ?? video.height * .075) / 54;
      const units = [...label.text].reduce((sum, ch) => sum + (ch.codePointAt(0) < 128 ? .63 : 1), 0);
      tag = { id: label.id, type: 'tag', name: label.text, text: label.text,
        x: base.x + (label.dx ?? 31 * scale), y: base.y + (label.dy ?? 34 * scale),
        w: (units * 20 + 26) * scale, h: 36 * scale };
    }
    return { t, scene, click, elapsed, pose, pointer, tag };
  }

  function objects(video, seconds) {
    const { scene, tag, pointer } = frame(video, seconds);
    const list = (scene?.elements ?? []).map(el => ({
      ...el, name: el.name || el.text || el.id,
    }));
    if (tag) list.push(tag);
    if (pointer) list.push(pointer);
    return list.filter(o => o.x < video.width && o.y < video.height && o.x + o.w > 0 && o.y + o.h > 0);
  }

  function rect(ctx, x, y, w, h, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }

  function text(ctx, value, x, y, w, size, weight, color, align = 'left') {
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.font = weight + ' ' + size + 'px ' + fontFamily;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, w);
  }

  function facet(ctx, points, start, end) {
    let paint = start;
    if (end) {
      paint = ctx.createLinearGradient(...points[0], ...points[1]);
      paint.addColorStop(0, start);
      paint.addColorStop(1, end);
    }
    ctx.beginPath();
    for (const p of points) ctx.lineTo(...p);
    ctx.closePath();
    ctx.fillStyle = paint;
    ctx.fill();
    ctx.strokeStyle = paint;
    ctx.lineWidth = .65;
    ctx.stroke();
  }

  // Folded paper, drawn from shared vertices. Both wings hinge at the
  // shoulder. A narrow return fold along each edge catches the light.
  function crane(ctx, ink, t) {
    const lift = Math.sin(t * 2);
    const sweep = Math.sin(t * 2 + .52);
    ctx.save();
    ctx.translate(315, 534);
    ctx.scale(1, .1);
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 250);
    shade.addColorStop(0, 'rgba(112,55,20,' + (.24 - lift * .04) + ')');
    shade.addColorStop(.5, 'rgba(159,78,34,.11)');
    shade.addColorStop(1, 'rgba(159,78,34,0)');
    rect(ctx, -250, -250, 500, 500, 0, shade);
    ctx.restore();
    ctx.translate(0, 13 - lift * 11);
    const shoulder = [327, 306], chest = [420, 365], breast = [304, 420];
    const far = [536 + 12 * sweep, 56 - 19 * lift], front = [161 - 12 * sweep, 31 - 14 * lift];
    const base = [182, 348], wing = [141, 246 - 6 * sweep];
    const throat = [402, 306], bill = [648, 221], brow = [569, 166], neck = [563, 209];
    facet(ctx, [far, base, chest], '#ffa23e', '#bc2103');
    facet(ctx, [far, chest, shoulder], '#ff8011', '#dd2805');
    facet(ctx, [far, chest, [450, 258]], '#ffd06d', ink);
    facet(ctx, [brow, breast, throat], '#ffb43b', '#cb2903');
    facet(ctx, [neck, chest, breast, brow], ink, '#f64600');
    facet(ctx, [brow, [551, 230], bill], '#bc2400', '#ff6918');
    facet(ctx, [bill, brow, [562, 196]], '#ff9815', '#ff6623');
    facet(ctx, [[10, 469], throat, breast], '#ff8624', '#fc3c03');
    facet(ctx, [[86, 491], breast, base], ink, '#922507');
    facet(ctx, [[10, 469], base, throat], '#ff992b', '#ff5a00');
    facet(ctx, [chest, base, breast], '#ff4a09', '#c44605');
    facet(ctx, [chest, shoulder, base], '#d44808', '#7d1503');
    facet(ctx, [front, chest, wing], '#ffac3b', ink);
    facet(ctx, [front, shoulder, chest], '#ffcc69', '#ff6100');
    facet(ctx, [wing, chest, [229, 345]], ink, '#bf2703');
    facet(ctx, [wing, chest, [251, 320]], '#ffab3e', '#ef5103');
    facet(ctx, [front, [278, 325], wing], '#ffbb4f', '#ff5510');
    facet(ctx, [front, [278, 325], [270, 301]], '#ffed82', '#ffb639');
  }

  function rosette(ctx, ink, t) {
    ctx.translate(332, 304);
    ctx.rotate(.24 * t);
    const n = 32;
    const ray = (i, r) => {
      const a = i * Math.PI * 2 / n;
      return [r * Math.cos(a), r * Math.sin(a)];
    };
    const inner = 70 + 20 * Math.cos(2 * t);
    const k = 3 + Math.sin(1.5 * t);
    for (let i = 0; i < n; i++) {
      const shine = .5 + .5 * Math.cos(i * Math.PI * 2 / n + t);
      const a = ray(i, inner), b = ray(i + k, 279);
      const c = ray(i + 1, inner), d = ray(i + k + 1, 279);
      const tip = ray(i + k + .58, 299);
      facet(ctx, [a, d, c], '#5e1c0d', ink);
      facet(ctx, [a, b, d], '#a02b09', '#ff9940');
      facet(ctx, [tip, a, b], 'rgb(255,' + Math.round(130 + shine * 75) + ',76)', '#ea4413');
    }
  }

  function mark(ctx, ink) {
    facet(ctx, [[43, 560], [173, 68], [595, 68]], ink);
    facet(ctx, [[262, 556], [610, 240], [510, 556]], ink);
  }

  const components = { mark, crane, rosette };

  function drawElement(ctx, el, state, images) {
    const { x, y, w, h, type, text: value } = el;
    ctx.save();
    ctx.translate(x, y);
    if (state.click?.target === el.id) {
      const [u, v] = el.anchor ?? [.5, .5];
      const k = 1 - (1 - globalThis.evalClickScale(state.elapsed)) * .35;
      ctx.translate(w * u, h * v);
      ctx.scale(k, k);
      ctx.translate(-w * u, -h * v);
    }
    const button = type === 'button';
    const card = type === 'card';
    if (type === 'custom') {
      ctx.scale(w / 665, h / 607);
      components[el.component](ctx, el.fill ?? '#ff6617', state.t - state.scene.start);
    } else if (type === 'image') {
      const image = images[el.asset];
      if (image) ctx.drawImage(image, 0, 0, w, h);
      else rect(ctx, 0, 0, w, h, 0, '#d5d3d0');
    } else {
      if (button || card || el.fill) rect(ctx, 0, 0, w, h, el.radius ?? 12, el.fill ?? (button ? '#171719' : '#fff'));
      const align = el.align ?? (button ? 'center' : 'left');
      const arrow = button && el.arrow;
      const size = el.size ?? h * (button ? .34 : .75);
      const color = el.color ?? (button ? '#fff' : '#171719');
      const weight = el.weight ?? (type === 'title' || button ? 700 : 400);
      const pad = button || card ? Math.min(w * .14, h / 3) : 0;
      const area = w - 2 * pad - (arrow ? h * .56 : 0);
      const start = align === 'center' ? area / 2 : align === 'right' ? area : 0;
      if (value) text(ctx, value, pad + start, h / 2, area, size, weight, color, align);
      if (arrow) {
        ctx.translate(w - pad - h * .14, h * .5);
        ctx.strokeStyle = color;
        ctx.lineWidth = h * .031;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-h * .15, 0);
        ctx.lineTo(h * .15, 0);
        ctx.moveTo(h * .03, -h * .12);
        ctx.lineTo(h * .15, 0);
        ctx.lineTo(h * .03, h * .12);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function draw(ctx, video, seconds, images = {}, showCaptions = true) {
    const { width, height, cursor } = video;
    const state = frame(video, seconds);
    const { scene, t, tag, pose, elapsed } = state;
    ctx.save();
    ctx.fillStyle = scene?.background ?? '#fff';
    ctx.fillRect(0, 0, width, height);
    for (const el of scene?.elements ?? []) drawElement(ctx, el, state, images);
    const cue = showCaptions && video.cues?.find(c => inside(c, t));
    if (cue) {
      const size = height / 28;
      ctx.font = '500 ' + size + 'px ' + fontFamily;
      const w = Math.min(width * .9, ctx.measureText(cue.text).width + 2 * size);
      rect(ctx, (width - w) / 2, height - size * 3.5, w, size * 1.95, size * .45, '#141210d4');
      text(ctx, cue.text, width / 2, height - size * 2.52, w - size, size, 500, '#fff', 'center');
    }
    if (pose) {
      if (elapsed < .42) {
        ctx.strokeStyle = 'rgba(58,141,255,' + (1 - elapsed / .42) + ')';
        ctx.lineWidth = pose.size * .055;
        ctx.beginPath();
        ctx.arc(pose.x, pose.y, pose.size * (.2 + elapsed * 2), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (tag) {
        rect(ctx, tag.x, tag.y, tag.w, tag.h, tag.h * .28, cursor.tag.color ?? '#2f81f7');
        text(ctx, tag.text, tag.x + tag.w / 2, tag.y + tag.h * .49, tag.w - tag.h * .5, tag.h * .55, 600, '#fff', 'center');
      }
      globalThis.drawCursor(ctx, { ...pose, theme: cursor.theme, tSec: t,
        clickSec: state.click && eventTime(state.click.at, video.fps) });
    }
    ctx.restore();
  }

  globalThis.ReviewPlayer = { draw, objects, motion, eventTime, components: Object.keys(components) };
})();
