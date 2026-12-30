// Portable Canvas renderer. The cursor bundle is loaded before this script.
// Sampling is absolute; the editor, thumbnails and exported players all use
// the same coordinate system and never mutate the supplied project.
(() => {
  'use strict';
  const fontFamily = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  const motionCache = new WeakMap();
  const legacyCache = new WeakMap();
  const eventTime = (seconds, fps) => Math.ceil(seconds * fps - 1e-8) / fps;
  const inside = (item, t) => (item.start ?? 0) <= t && t < (item.end ?? Infinity);
  const properties = ['x', 'y', 'w', 'h', 'size', 'radius', 'weight', 'opacity', 'fill', 'color'];
  const cameraProperties = ['x', 'y', 'zoom'];

  function rgba(value) {
    const hex = value.length <= 5 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
    return hex.padEnd(8, 'f').match(/../g).map(s => parseInt(s, 16));
  }

  // Properties have independent clocks. Hold the first and last values outside
  // their keys. Absolute times avoid resampling a previous preview or edit.
  function sampleElement(el, t, fields = properties) {
    if (!el.keyframes) return el;
    const copy = { ...el };
    for (const key of fields) {
      const frames = el.keyframes[key];
      if (!frames?.length) continue;
      const i = frames.findIndex(f => f.time >= t);
      if (i <= 0 || t === frames[i].time) {
        copy[key] = frames.at(i).value;
        continue;
      }
      const a = frames[i - 1], b = frames[i];
      const u = (t - a.time) / (b.time - a.time);
      const mix = (x, y) => x * (1 - u) + y * u;
      if (key === 'fill' || key === 'color') {
        const end = rgba(b.value);
        copy[key] = '#' + rgba(a.value).map((n, j) =>
          Math.round(mix(n, end[j])).toString(16).padStart(2, '0')).join('');
      } else copy[key] = mix(a.value, b.value);
    }
    return copy;
  }

  function cameraAt(scene, t) {
    const { x = 0, y = 0, zoom = 1 } = sampleElement(scene?.camera ?? {}, t, cameraProperties);
    return { x, y, zoom };
  }

  function camera(video, seconds) {
    const t = frameTime(video, seconds);
    return cameraAt(video.scenes.findLast(s => inside(s, t)), t);
  }

  // Camera translation is in canvas pixels, after zoom. Project only scene
  // content. The cursor, free path points, tags and captions use screen space.
  function projectElement(el, scene, t) {
    const base = sampleElement(el, t);
    if (!scene?.camera) return base;
    const { x, y, zoom } = cameraAt(scene, t);
    const projected = { ...base, x: x + base.x * zoom, y: y + base.y * zoom,
      w: base.w * zoom, h: base.h * zoom };
    if (base.size !== undefined) projected.size = base.size * zoom;
    if (base.radius !== undefined) projected.radius = base.radius * zoom;
    return projected;
  }

  function anchor(el) {
    const [u, v] = el.anchor ?? [0.5, 0.5];
    if (!el.angle) return { x: el.x + el.w * u, y: el.y + el.h * v };
    const dx = el.w * (u - .5), dy = el.h * (v - .5);
    const c = Math.cos(el.angle), s = Math.sin(el.angle);
    return { x: el.x + el.w / 2 + dx * c - dy * s, y: el.y + el.h / 2 + dx * s + dy * c };
  }

  function motionRange(m) {
    if (m.type === 'drag') {
      const start = m.at ?? m.start;
      let end = start;
      for (const p of m.via ?? []) end = end + m.duration + ((Array.isArray(p) ? p[2] : p.hold) ?? 0);
      return { start, end: end + m.duration };
    }
    return { start: m.start, end: m.start + m.duration };
  }

  function buildPath(video, m, point, api) {
    const { width, height, cursor } = video;
    const { start, end } = motionRange(m);
    const size = m.size ?? cursor.size ?? height * .075;
    const eight = m.type === 'figureEight', drag = m.type === 'drag';
    const first = eight ? m.origin : m.from, last = eight ? m.origin : m.to;
    const from = point(first, start), to = point(last, end);
    // Rebuild the expensive spline or drag rig only if its inputs changed.
    // A live editor may mutate an element or action in place.
    const signature = JSON.stringify([m, from, to, width, height, size]);
    const cached = motionCache.get(m);
    let path = cached?.api === api && cached.signature === signature ? cached.path : null;
    if (!path) {
      const via = m.via?.length ? m.via.map(p => Array.isArray(p) ?
        { x: p[0], y: p[1], [drag ? 'hold' : 'at']: p[2] } : p) : undefined;
      if (drag) {
        const pin = point(m.pin ?? [0, -80], start);
        const rig = api.dragSwing({ ...m, from, to, via, pin, at: start });
        path = t => {
          const pose = rig.sample(t);
          return { ...pose, size, kind: t >= start && !pose.released ? 'grab' : 'arrow' };
        };
        path.contacts = rig.legs.slice(0, -1).map(leg => leg.end);
      } else if (eight) {
        path = api.cursorFigureEight({ ...m, origin: from, size });
      } else {
        const motion = via && ['auto', 'classic'].includes(m.motion) ? 'route' : m.motion;
        path = api.cursorMove({ ...m, from, to, via, motion, size, viewport: { width, height } });
      }
      motionCache.set(m, { api, signature, path });
    }
    const departure = typeof first === 'string' && cursor.clicks?.find(c =>
      c.target === first && c.at <= start && eventTime(c.at, video.fps) > start);
    function sample(t) {
      if (departure && t > start && t <= eventTime(departure.at, video.fps) && !drag)
        return { ...path(start), ...point(first, t) };
      const pose = path(t);
      // While hovering, follow the actual target at this sample, including the
      // first visible click frame. Button press is a later paint-only effect.
      if (t < start && typeof first === 'string') return { ...pose, ...point(first, t) };
      if (t >= end && typeof last === 'string') return { ...pose, ...point(last, t) };
      const age = t - start;
      for (const bend of m.bends ?? []) {
        if (age <= bend.from || age >= bend.to) continue;
        const u = age <= bend.at ? (age - bend.from) / (bend.at - bend.from)
          : (bend.to - age) / (bend.to - bend.at);
        const weight = u * u * (3 - 2 * u);
        pose.x += bend.dx * weight;
        pose.y += bend.dy * weight;
      }
      return pose;
    }
    sample.contacts = path.contacts ?? [];
    return { start, end, sample, body: drag ? t => path(t).body : undefined };
  }

  function timeline(video, api, only) {
    const targets = new Map(), drags = new Map();
    for (const scene of video.scenes) {
      for (const el of scene.elements) targets.set(el.id, { scene, el });
    }
    function elementAt(el, scene, t) {
      const base = projectElement(el, scene, t);
      const drag = drags.get(el.id)?.findLast(d => d.start <= t);
      if (!drag) return base;
      const body = drag.body(t);
      return { ...base, x: body.x - base.w / 2, y: body.y - base.h / 2, angle: body.angle };
    }
    function point(ref, t) {
      if (typeof ref !== 'string') return { x: ref[0], y: ref[1] };
      const item = targets.get(ref);
      if (!item) throw Error('未找到锚点 ' + ref);
      return anchor(elementAt(item.el, item.scene, t));
    }
    const paths = [];
    for (const m of video.cursor.motions) {
      const segment = buildPath(video, only?.id === m.id ? only : m, point, api);
      if (only?.id === m.id) return segment;
      paths.push(segment);
      if (m.type === 'drag' && m.target) {
        if (!drags.has(m.target)) drags.set(m.target, []);
        drags.get(m.target).push(segment);
      }
    }
    if (only) return buildPath(video, only, point, api);
    function sample(t) {
      const i = Math.max(0, paths.findLastIndex(p => p.start <= t));
      return paths[i].sample(t);
    }
    return { sample, elementAt };
  }

  function motion(video, api = globalThis) {
    if (video.legacy) return legacyTrack(video, api).poseAt;
    return timeline(video, api).sample;
  }

  // Keep the built-in creator profile's original scene, easing, subtitle
  // padding and tag spring. The hand correction is explicit per snapshot.
  function legacyTrack(video, api) {
    if (video.legacy.type !== 'creator-profile' || typeof api.buildMotion !== 'function')
      throw Error('旧场景缺少匹配的动作运行库');
    const { width, height, fps, duration, legacy } = video;
    const cfg = { ...legacy, width, height, fps, duration };
    const signature = JSON.stringify(cfg);
    const old = legacyCache.get(video);
    if (old?.api === api && old.signature === signature) return old.track;
    const track = api.buildMotion(cfg, api);
    if (legacy.fixRelease) {
      const original = track.poseAt;
      track.poseAt = t => {
        const pose = original(t);
        return pose.kind === 'grab' && pose.released ? { ...pose, kind: 'arrow' } : pose;
      };
    }
    legacyCache.set(video, { api, signature, track });
    return track;
  }

  function path(video, m, api = globalThis) {
    return timeline(video, api, m).sample;
  }

  function frameTime({ fps, duration }, seconds) {
    const index = Math.max(0, Math.min(Math.floor(seconds * fps + 1e-8), Math.ceil(duration * fps) - 1));
    return index / fps;
  }

  function frame(video, seconds, api = globalThis) {
    const { fps, cursor } = video;
    const t = frameTime(video, seconds);
    const source = video.scenes.findLast(s => inside(s, t));
    if (video.legacy) {
      const built = legacyTrack(video, api);
      const at = built.clickAt(t);
      return { t, scene: source, pose: built.poseAt(t), elapsed: at === undefined ? Infinity : t - at };
    }
    const track = cursor?.motions?.length ? timeline(video, api) : undefined;
    const elementAt = track?.elementAt ?? projectElement;
    const scene = source && { ...source, elements: source.elements
      .filter(el => inside(el, t)).map(el => elementAt(el, source, t)).filter(el => el.opacity !== 0) };
    if (source?.camera) scene.camera = cameraAt(source, t);
    const click = cursor?.clicks?.findLast(c => eventTime(c.at, fps) <= t);
    const elapsed = click ? t - eventTime(click.at, fps) : Infinity;
    if (!track) return { t, scene, elapsed };
    const { sample } = track;
    const pose = sample(t);
    const ripple = elapsed < .42 && (click.ripple ?? cursor.ripple ?? true)
      ? sample(eventTime(click.at, fps)) : undefined;
    const press = api.evalClickScale(elapsed + Math.min(.5 / fps, 1 / 15));
    const size = pose.size * (pose.scale ?? 1) * press;
    const pointer = { id: cursor.id, type: 'cursor', name: '鼠标指针',
      x: pose.x - size * .1, y: pose.y - size * .1, w: size, h: size, locked: cursor.locked };
    const label = cursor.tag;
    let tag;
    if (label && inside(label, t)) {
      const base = api.evaluateLaggedTagAnchor(sample, t);
      const scale = (cursor.size ?? video.height * .075) / 54;
      const units = [...label.text].reduce((sum, ch) => sum + (ch.codePointAt(0) < 128 ? .63 : 1), 0);
      tag = { id: label.id, type: 'tag', name: label.text, text: label.text, locked: label.locked,
        x: base.x + (label.dx ?? 31 * scale), y: base.y + (label.dy ?? 34 * scale),
        w: (units * 20 + 26) * scale, h: 36 * scale };
    }
    return { t, scene, click, elapsed, pose, pointer, tag, ripple, press };
  }

  function objects(video, seconds, api) {
    const { scene, tag, pointer } = frame(video, seconds, api);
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
    const zoom = state.scene.camera?.zoom ?? 1;
    ctx.save();
    ctx.translate(x, y);
    if (el.opacity !== undefined) ctx.globalAlpha = el.opacity;
    if (el.angle) {
      ctx.translate(w / 2, h / 2);
      ctx.rotate(el.angle);
      ctx.translate(-w / 2, -h / 2);
    }
    if (state.click?.target === el.id) {
      const [u, v] = el.anchor ?? [.5, .5];
      const k = 1 - (1 - state.press) * .35;
      ctx.translate(w * u, h * v);
      ctx.scale(k, k);
      ctx.translate(-w * u, -h * v);
    }
    const button = type === 'button';
    const card = type === 'card';
    if (type === 'custom') {
      ctx.scale(w / 665, h / 607);
      components[el.component](ctx, el.fill ?? '#ff6617', state.t - state.scene.start);
    } else if (type === 'image' || type === 'video') {
      const source = images[el.asset];
      const mediaTime = state.t - (el.start ?? state.scene.start) + (el.inPoint ?? 0);
      const image = typeof source === 'function' ? source(el, state.t, mediaTime) : source;
      if (type === 'video' && image?.paused && Math.abs(image.currentTime - mediaTime) > .001)
        image.currentTime = mediaTime;
      if (image && (image.readyState === undefined || image.readyState >= 2)) ctx.drawImage(image, 0, 0, w, h);
      else rect(ctx, 0, 0, w, h, 0, '#d5d3d0');
      if (el.mask) {
        ctx.fillStyle = '#000000';
        for (const mask of Array.isArray(el.mask) ? el.mask : [el.mask])
          ctx.fillRect(mask.x * zoom, mask.y * zoom, mask.w * zoom, mask.h * zoom);
      }
    } else {
      if (button || card || el.fill) rect(ctx, 0, 0, w, h, el.radius ?? 12 * zoom, el.fill ?? (button ? '#171719' : '#fff'));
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
    const { scene, t, tag, pose, elapsed, ripple } = state;
    if (video.legacy) {
      if (typeof globalThis.createScene !== 'function') throw Error('旧场景缺少匹配的绘制运行库');
      const cfg = { ...video.legacy, width, height, cues: video.cues };
      const renderer = globalThis.createScene(ctx, cfg);
      ctx.save();
      try { renderer.render(t, legacyTrack(video, globalThis), { subtitle: showCaptions }); }
      finally { ctx.restore(); }
      return;
    }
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
      if (ripple) {
        ctx.strokeStyle = 'rgba(58,141,255,' + (1 - elapsed / .42) + ')';
        ctx.lineWidth = pose.size * .055;
        ctx.beginPath();
        ctx.arc(ripple.x, ripple.y, ripple.size * (.2 + elapsed * 2), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (tag) {
        rect(ctx, tag.x, tag.y, tag.w, tag.h, tag.h * .28, cursor.tag.color ?? '#2f81f7');
        text(ctx, tag.text, tag.x + tag.w / 2, tag.y + tag.h * .49, tag.w - tag.h * .5, tag.h * .55, 600, '#fff', 'center');
      }
      globalThis.drawCursor(ctx, { ...pose, theme: cursor.theme, tSec: t, scale: (pose.scale ?? 1) * state.press });
    }
    ctx.restore();
  }

  globalThis.ReviewPlayer = { draw, objects, frame, motion, path, motionRange, eventTime,
    sampleElement, projectElement, camera, cameraProperties, anchor, properties, components: Object.keys(components) };
})();
