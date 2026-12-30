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
  const unit = v => Math.max(0, Math.min(1, v));
  const mix = (a, b, u) => a + (b - a) * u;
  function smooth(u) {
    const a = unit(u);
    return a * a * (3 - 2 * a);
  }
  const ease = (t, a, b) => smooth((t - a) / (b - a));
  const center = el => ({ x: el.x + el.w / 2, y: el.y + el.h / 2 });
  const interpolatePoint = (a, b, u) => ({ x: mix(a.x, b.x, u), y: mix(a.y, b.y, u) });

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

  function anchor(el, grip) {
    const [u, v] = grip ?? el.anchor ?? [0.5, 0.5];
    if (!el.angle) return { x: el.x + el.w * u, y: el.y + el.h * v };
    const dx = el.w * (u - .5), dy = el.h * (v - .5);
    const c = Math.cos(el.angle), s = Math.sin(el.angle);
    return { x: el.x + el.w / 2 + dx * c - dy * s, y: el.y + el.h / 2 + dx * s + dy * c };
  }

  // Groups retain the scene's original paint order. Resolve membership once
  // per action, not once per generated frame or per spring integration step.
  function members(scene, id, active = new Set()) {
    const group = scene.groups?.find(g => g.id === id);
    if (!group) return [id];
    if (active.has(id)) throw Error('元素组合出现循环引用 ' + id);
    active.add(id);
    const children = group.members.flatMap(key => members(scene, key, active));
    active.delete(id);
    return children;
  }

  function bounds(items) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const item of items) {
      if (item.opacity === 0) continue;
      const c = Math.abs(Math.cos(item.angle ?? 0)), s = Math.abs(Math.sin(item.angle ?? 0));
      const { x, y } = center(item);
      const rx = (item.w * c + item.h * s) / 2;
      const ry = (item.h * c + item.w * s) / 2;
      left = Math.min(left, x - rx);
      top = Math.min(top, y - ry);
      right = Math.max(right, x + rx);
      bottom = Math.max(bottom, y + ry);
    }
    if (left !== Infinity) return { x: left, y: top, w: right - left, h: bottom - top };
  }

  function groupBox(video, id, seconds, api) {
    const { scene, transition } = frame(video, seconds, api);
    if (!scene) return;
    const ids = new Set(members(scene, id));
    const elements = transition ? projectedSubjects(video, transition, scene) : scene.elements;
    return bounds(elements.filter(el => ids.has(el.id)));
  }

  // The editor needs the rect just before grabbing, including a previous
  // drop but excluding this entry's off-stage offset and fractional-frame snap.
  function gripBox(video, id, motionId, api = globalThis) {
    const list = video.cursor?.motions ?? [];
    const index = list.findIndex(item => item.id === motionId);
    if (index < 0) return;
    const t = motionRange(list[index]).start;
    const scene = video.scenes.findLast(s => inside(s, t));
    if (!scene) return;
    const ids = new Set(members(scene, id));
    const previous = { ...video, cursor: { ...video.cursor, motions: list.slice(0, index) } };
    const elementAt = index && list[index].effect !== 'enter' ? timeline(previous, api).elementAt : projectElement;
    return bounds(scene.elements.filter(el => ids.has(el.id) && inside(el, t)).map(el => elementAt(el, scene, t)));
  }

  // Transform an already projected element around a screen-space pin. All
  // leaves in a group share this transform; their own animation keeps playing.
  function transform(el, source, contact, angle, scale) {
    const { x, y } = center(el);
    const dx = (x - source.x) * scale, dy = (y - source.y) * scale;
    const co = Math.cos(angle), si = Math.sin(angle);
    const w = el.w * scale, h = el.h * scale;
    const result = { ...el, w, h, angle: (el.angle ?? 0) + angle,
      x: contact.x + dx * co - dy * si - w / 2, y: contact.y + dx * si + dy * co - h / 2 };
    if (scale !== 1) {
      result.bodyScale = (el.bodyScale ?? 1) * scale;
      if (el.size !== undefined) result.size = el.size * scale;
      if (el.radius !== undefined) result.radius = el.radius * scale;
    }
    return result;
  }

  function cameraPoint(point, origin, current) {
    const z = current.zoom / origin.zoom;
    return { x: (point.x - origin.x) * z + current.x, y: (point.y - origin.y) * z + current.y };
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

  // dragSwing eases to rest on a normal release. A toss has to leave the
  // hand at speed: pull back on the last leg, then coast along its tangent.
  function throwLeg(leg, t) {
    const { start, end, from, to, arc } = leg;
    const dx = to.x - from.x, dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    const windup = Math.min(.14, 38 / Math.max(1, length));
    const u = unit((t - start) / (end - start));
    const r = unit((u - .23) / .77);
    const v = -windup * smooth(u / .23) + (1 + windup) * r * r * (.5 * r + .5);
    const speed = (1 + windup) * r * (1.5 * r + 1) / ((end - start) * .77);
    const bow = 2 * arc * v * (1 - v), bend = 2 * arc * (1 - 2 * v);
    return { x: from.x + dx * v - dy * bow, y: from.y + dy * v + dx * bow,
      vx: (dx - dy * bend) * speed, vy: (dy + dx * bend) * speed };
  }

  function buildPath(video, m, point, api, grip) {
    const { width, height, cursor } = video;
    const { start, end } = motionRange(m);
    const size = m.size ?? cursor.size ?? height * .075;
    const eight = m.type === 'figureEight', drag = m.type === 'drag';
    const first = eight ? m.origin : grip && m.effect !== 'enter' ? [grip.x, grip.y] : m.from;
    const last = eight ? m.origin : m.to;
    const from = point(first, start), to = point(last, end);
    const pin = drag && (grip?.pin ?? point(m.pin ?? [0, -80], start));
    // Rebuild the expensive spline or drag rig only if its inputs changed.
    // A live editor may mutate an element or action in place.
    const signature = JSON.stringify([m, from, to, pin, width, height, size]);
    const cached = motionCache.get(m);
    let path = cached?.api === api && cached.signature === signature ? cached.path : null;
    if (!path) {
      const via = m.via?.length ? m.via.map(p => Array.isArray(p) ?
        { x: p[0], y: p[1], [drag ? 'hold' : 'at']: p[2] } : p) : undefined;
      if (drag) {
        const arc = m.arc ?? (m.physics === 'rigid' ? 0 : -.09);
        const rig = api.dragSwing({ ...m, from, to, via, pin, at: start, arc });
        const final = rig.legs.at(-1);
        path = t => {
          const pose = rig.sample(t);
          if (m.effect === 'throw' && t >= final.start) {
            const launch = throwLeg(final, t);
            if (t <= end) {
              Object.assign(pose, launch);
            } else {
              const u = unit((t - end) / .21);
              const speed = Math.hypot(launch.vx, launch.vy);
              const travel = Math.sin(Math.PI * u) * (1 - u) * Math.min(size * .36, speed * .015);
              pose.x += travel * launch.vx / Math.max(1, speed);
              pose.y += travel * launch.vy / Math.max(1, speed);
            }
          }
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
    return { start, end, sample, grip, body: drag ? t => path(t).body : undefined };
  }

  function captureGrip(video, m, targets, elementAt) {
    const item = targets.get(m.target);
    if (!item || (!m.grip && !item.group)) return;
    const { scene } = item;
    const { start, end } = motionRange(m);
    const ids = new Set(members(scene, m.target));
    const leaves = scene.elements.filter(el => ids.has(el.id));
    // Include earlier manipulations, but never ask the current drag for its
    // own origin. This keeps re-grabbing the same item deterministic.
    const before = m.effect === 'enter' ? projectElement : elementAt;
    const pose = t => leaves.filter(el => inside(el, t)).map(el => before(el, scene, t));
    const box = bounds(pose(start));
    if (!box) throw Error('抓取时目标不可见 ' + m.target);
    const uv = m.grip ?? [.5, .5];
    const point = anchor(item.el ? before(item.el, scene, start) : box, uv);
    const origin = cameraAt(scene, start), finish = cameraAt(scene, end);
    const release = item.el ? anchor(before(item.el, scene, end), uv) : cameraPoint(point, origin, finish);
    const c = center(box);
    // A zoom or a size keyframe can change the distance from the grip to
    // the centre before release. Dock and spin around the new centre.
    const releaseBox = ['discard', 'snap', 'throw'].includes(m.effect) && bounds(pose(end));
    const landingCenter = releaseBox ? center(releaseBox) : cameraPoint(c, origin, finish);
    return { ...point, uv, ids, box, origin, finish, release, scene, group: !!item.group,
      releasePin: { x: release.x - landingCenter.x, y: release.y - landingCenter.y },
      pin: { x: point.x - c.x, y: point.y - c.y } };
  }

  function throwTransform(video, m, head, box, age) {
    const u = unit(age / .55);
    if (u >= 1) return { hidden: true };
    const speed = Math.hypot(head.vx, head.vy);
    const ux = speed ? head.vx / speed : 1, uy = speed ? head.vy / speed : 0;
    const reach = Math.hypot(video.width, video.height) + Math.hypot(box.w, box.h);
    // Preserve the release velocity even on a short pull. Very slow throws
    // acquire enough additional travel to clear the screen before removal.
    const drift = speed * age + Math.max(0, reach - speed * .55) * u * u;
    const arc = m.flight === 'arc' ? video.height * 1.3 * u ** 2 * (1 - u) : 0;
    const angle = ['straight', 'arc'].includes(m.flight) ? 0 : Math.sign(ux || -uy) * 4.1 * u;
    return { dx: ux * drift, dy: uy * drift - arc, angle };
  }

  function dragBinding(video, m, segment, point) {
    const { start, end, grip } = segment;
    const mode = m.physics ?? 'swing';
    const effect = m.effect ?? 'move';
    const strength = video.cursor.express === 'subtle' ? .6 : video.cursor.express === 'lively' ? 1.3 : 1;
    const lift = mode === 'rigid' ? 0 : strength * (mode === 'elastic' ? .05 : .027);
    const head = segment.sample(end);
    const settle = effect === 'discard' ? .36 : .28;
    const dock = m.landing ? point(m.landing, end + settle) : null;
    const approach = effect === 'snap' && !dock ? segment.sample(end - m.duration * .3) : null;
    const { scene, box } = grip;
    const throwAt = age => throwTransform(video, m, head, box, age);
    return function apply(el, t, base) {
      if (t < start) return effect === 'enter' && el.raisedAt === undefined ? { ...el, opacity: 0 } : el;
      // Re-entry starts a fresh spatial placement. An earlier exit must hide
      // that interval, not the rest of the scene or the earlier grab.
      if (effect === 'enter') el = base;
      el = { ...el, raisedAt: start };
      const view = cameraAt(scene, t);
      if (t < end - 1e-10) {
        const position = segment.sample(t);
        const age = t - start, rise = unit(age / Math.min(.2, m.duration * .45));
        const z = 1 + lift * (smooth(rise) - .6 * Math.sin(Math.PI * 2 * rise) * (1 - rise));
        const pivot = grip.group ? cameraPoint(grip, grip.origin, view) : anchor(el, grip.uv);
        // The pin is stationary in object space, even for elastic or swinging
        // motion. A small wrist-driven rotation never pulls it off the hand.
        const angle = mode === 'rigid' ? 0 : position.body.angle * strength * (mode === 'elastic' ? .26 : 1);
        const moved = transform(el, pivot, position, angle, z);
        if (lift && rise > 0) moved.lift = smooth(rise) * strength;
        return moved;
      }
      const age = Math.max(0, t - end);
      const z = view.zoom / grip.finish.zoom;
      const pivot = cameraPoint(grip.release, grip.finish, view);
      const target = cameraPoint(head, grip.finish, view);
      const q = unit(age / .25);
      const height = lift * Math.cos(2.7 * Math.PI * q) * (1 - q) ** 2;
      const placed = transform(el, pivot, target, 0, 1 + height);
      if (lift && q < 1) placed.lift = strength * (1 - q) ** 2;
      if (effect === 'exit') return { ...placed, opacity: 0 };
      if (effect === 'move' || effect === 'enter') return placed;

      const c = { x: target.x - grip.releasePin.x * z * (1 + height),
        y: target.y - grip.releasePin.y * z * (1 + height) };
      if (effect === 'throw') {
        const { dx, dy, angle, hidden } = throwAt(age);
        if (hidden) return { ...el, opacity: 0 };
        return transform(placed, c, { x: c.x + dx, y: c.y + dy }, angle, 1);
      }
      const u = unit(age / settle);
      if (effect === 'discard' && u >= 1) return { ...el, opacity: 0 };
      if (approach) {
        // A free drop can snap to a point even when there is no slot element.
        const dx = head.x - approach.x, dy = head.y - approach.y;
        const kick = Math.min(.35, .07 * video.height / Math.max(1, Math.hypot(dx, dy)));
        const offset = kick * z * Math.sin(2 * Math.PI * u) * (1 - u) ** 2;
        return { ...placed, x: placed.x + dx * offset, y: placed.y + dy * offset };
      }
      const landing = dock ? cameraPoint(dock, cameraAt(scene, end + settle), view)
        : { x: c.x, y: c.y + video.height * .12 };
      if (effect === 'discard') {
        const shrink = transform(placed, c,
          { x: mix(c.x, landing.x, smooth(u)), y: mix(c.y, landing.y, u * u) },
          .35 * u * u, 1 - .98 * smooth(u));
        return { ...shrink, opacity: (el.opacity ?? 1) * (1 - ease(u, .62, 1)) };
      }
      // Magnetic snap. Let the group overshoot once, then land exactly on
      // the destination without detaching from later camera movement.
      const out = 1 - (1 - u) ** 2 * Math.cos(u * Math.PI);
      return transform(placed, c, interpolatePoint(c, landing, out), 0, 1);
    };
  }

  function timeline(video, api, only) {
    const targets = new Map(), drags = new Map();
    for (const scene of video.scenes) {
      for (const el of scene.elements) targets.set(el.id, { scene, el });
      for (const group of scene.groups ?? []) targets.set(group.id, { scene, group });
    }
    function elementAt(el, scene, t) {
      const base = projectElement(el, scene, t);
      let current = base;
      for (const drag of drags.get(el.id) ?? []) current = drag(current, t, base);
      return current;
    }
    function point(ref, t) {
      if (typeof ref !== 'string') return { x: ref[0], y: ref[1] };
      const item = targets.get(ref);
      if (!item) throw Error('未找到锚点 ' + ref);
      if (item.group) {
        const ids = new Set(members(item.scene, ref));
        const box = bounds(item.scene.elements.filter(el => ids.has(el.id) && inside(el, t))
          .map(el => elementAt(el, item.scene, t)));
        if (!box) throw Error('组合无可见锚点 ' + ref);
        return center(box);
      }
      return anchor(elementAt(item.el, item.scene, t));
    }
    const paths = [];
    function compile(m) {
      const grip = m.type === 'drag' && m.target ? captureGrip(video, m, targets, elementAt) : undefined;
      return buildPath(video, m, point, api, grip);
    }
    for (const m of video.cursor.motions) {
      if (only?.id === m.id) return compile(only);
      const segment = compile(m);
      paths.push(segment);
      if (m.type === 'drag' && m.target) {
        const binding = segment.grip ? dragBinding(video, m, segment, point) : (base, t) => {
          if (t < segment.start) return base;
          const body = segment.body(t);
          return { ...base, x: body.x - base.w / 2, y: body.y - base.h / 2, angle: body.angle };
        };
        for (const key of segment.grip?.ids ?? [m.target]) {
          if (!drags.has(key)) drags.set(key, []);
          drags.get(key).push(binding);
        }
        if (m.landing) {
          if (!drags.has(m.landing)) drags.set(m.landing, []);
          drags.get(m.landing).push((base, t) => {
            const age = t - segment.end;
            const pulse = ease(age, -Math.min(m.duration, .23), 0) * (1 - ease(age, .19, .47));
            return pulse === 0 ? base : { ...base, dockPulse: pulse };
          });
        }
      }
    }
    if (only) return compile(only);
    function position(t) {
      const i = Math.max(0, paths.findLastIndex(p => p.start <= t));
      const current = paths[i], next = paths[i + 1];
      let pose = current.sample(t);
      if (next && (current.grip || next.grip) && t > current.end) {
        const from = Math.max(current.end, next.start - .28);
        const last = video.cursor.clicks?.findLast(c => c.at < next.start && c.at >= from - .14);
        const lead = Math.max(from, last ? eventTime(last.at, video.fps) + 4 / 30 : 0);
        if (t > lead) {
          const u = ease(t, lead, next.start);
          pose = { ...pose, ...interpolatePoint(pose, next.sample(next.start), u) };
        }
      }
      const transition = transitionAt(video, t);
      if (transition?.guide) return guided(video, transition, pose, elementAt);
      return pose;
    }
    function sample(t) {
      const pose = position(t);
      const hands = globalThis.ReviewHands;
      return hands ? { ...pose, ...hands.sample(video, t, pose) } : pose;
    }
    return { sample, position, elementAt };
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

  // A transition straddles the original edit. Hold only legal source frames
  // across that edit, including clips with a fractional cut or a trim point.
  function sceneTime(video, scene, t) {
    const first = eventTime(scene.start, video.fps);
    const last = (Math.ceil(scene.end * video.fps - 1e-8) - 1) / video.fps;
    return Math.max(first, Math.min(last, t));
  }

  function transitionAt(video, t) {
    for (let i = 0; i + 1 < video.scenes.length; i++) {
      const from = video.scenes[i], tr = from.transition;
      if (!tr) continue;
      const start = from.end - tr.duration / 2, end = from.end + tr.duration / 2;
      if (t >= start && t < end) {
        return { ...tr, from, to: video.scenes[i + 1], start, end, progress: unit((t - start) / tr.duration) };
      }
    }
  }

  function layerAt(video, source, t, elementAt) {
    const time = sceneTime(video, source, t);
    const scene = { ...source, elements: source.elements
      .filter(el => inside(el, time)).map(el => elementAt(el, source, time)).filter(el => el.opacity !== 0) };
    // Lift all members as a single stack. Preserve the order between siblings
    // and keep a newly dropped object above the slot it snapped onto.
    if (scene.elements.some(el => el.raisedAt !== undefined))
      scene.elements.sort((a, b) => (a.raisedAt ?? -1) - (b.raisedAt ?? -1));
    if (source.camera) scene.camera = cameraAt(source, time);
    return { scene, t: time };
  }

  function layerPoint(video, layer, x, y) {
    const cx = video.width / 2, cy = video.height / 2;
    const dx = (x - cx) * layer.scale, dy = (y - cy) * layer.scale;
    const c = Math.cos(layer.angle), s = Math.sin(layer.angle);
    return { x: cx + layer.x + dx * c - dy * s, y: cy + layer.y + dx * s + dy * c };
  }

  // One set of transforms drives both the scenery and the hand. The hand
  // follows an actual local contact until the release, even on a tilted card.
  function transitionGeometry(video, tr, elementAt) {
    const { width: w, height: h } = video;
    const { type, direction, progress: u } = tr;
    const x = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;
    const y = x ? 0 : direction === 'up' ? -1 : 1;
    // The leading edge must arrive on screen while the hand is approaching.
    // Outgoing scenes can wait for the grasp before they start moving.
    const v = !tr.guide ? u : type === 'cover' ? unit(u / .84) : unit((u - .16) / .68);
    const p = smooth(v);
    const a = { x: 0, y: 0, angle: 0, scale: 1 };
    const b = { ...a };
    const t = tr.start + tr.duration * u;
    let contact, shared;
    if (type === 'shared') {
      const find = (s, id) => {
        const el = s.elements.find(item => item.id === id);
        const time = sceneTime(video, s, t);
        return el && inside(el, time) ? elementAt(el, s, time) : undefined;
      };
      const src = find(tr.from, tr.source), dest = find(tr.to, tr.target);
      if (src && dest) {
        const bow = Math.sin(Math.PI * p);
        const middle = interpolatePoint(center(src), center(dest), p);
        const width = mix(src.w, dest.w, p), height = mix(src.h, dest.h, p);
        const box = { x: middle.x - width / 2 + x * w * .045 * bow,
          y: middle.y - height / 2 + (y || -1) * h * .055 * bow,
          w: width, h: height, angle: mix(src.angle ?? 0, dest.angle ?? 0, p) };
        shared = { src, dest, box, mix: ease(p, .32, .68) };
        contact = anchor(box, [.84, .16]);
      }
    } else if (type === 'card' || type === 'throw') {
      const toss = type === 'throw';
      const shrink = ease(v, 0, .29);
      const travel = toss ? -.085 * shrink + 1.58 * unit((v - .29) / .71) ** 2
        : 1.18 * ease(v, .18, 1);
      a.x = x * w * travel;
      a.y = y * h * travel;
      a.angle = (x || -y) * (toss ? travel * .69 : .087 * Math.sin(v * Math.PI));
      a.scale = 1 - shrink * (toss ? .21 : .16);
      a.radius = Math.min(w, h) * shrink * .042;
      a.shadow = shrink;
      contact = layerPoint(video, a, (.5 - x * .28) * w, (.5 - y * .28 - Math.abs(x) * .19) * h);
    } else {
      if (type !== 'cover') {
        a.x = x * w * p;
        a.y = y * h * p;
      }
      if (type !== 'reveal') {
        b.x = x * w * (p - 1);
        b.y = y * h * (p - 1);
      }
      if (type === 'reveal') a.shadow = Math.sin(Math.PI * p);
      if (type === 'cover') b.shadow = Math.sin(Math.PI * p);
      const side = type === 'cover' ? .46 : -.38;
      contact = layerPoint(video, type === 'cover' ? b : a, (.5 + side * x) * w, (.5 + side * y) * h);
    }
    return { a, b, p, contact, shared };
  }

  function guided(video, tr, pose, elementAt) {
    const u = tr.progress;
    const release = tr.type === 'throw' ? .60 : tr.type === 'card' ? .59 :
      tr.type === 'shared' ? .85 : tr.type === 'cover' ? .71 : .64;
    const blend = ease(u, 0, .16) * (1 - ease(u, release, 1));
    if (blend === 0) return pose;
    const atRelease = u > release ? { ...tr, progress: release } : tr;
    const { contact } = transitionGeometry(video, atRelease, elementAt);
    if (!contact) return pose;
    const guideGrip = ease(u, .09, .18) * (1 - ease(u, release - .02, release + .08));
    const dir = tr.direction === 'left' ? -1 : tr.direction === 'right' ? 1 : 0;
    const wrist = dir * Math.sin(Math.PI * ease(u, .13, release)) * 17;
    return { ...pose, ...interpolatePoint(pose, contact, blend),
      tiltDeg: mix(pose.tiltDeg ?? 0, wrist, blend), guideGrip, guideBlend: blend };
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
    const scene = source && layerAt(video, source, t, elementAt).scene;
    const tr = transitionAt(video, t);
    const transition = tr && { ...tr, ...transitionGeometry(video, tr, elementAt),
      left: source === tr.from ? { scene, t } : layerAt(video, tr.from, t, elementAt),
      right: source === tr.to ? { scene, t } : layerAt(video, tr.to, t, elementAt) };
    const click = cursor?.clicks?.findLast(c => eventTime(c.at, fps) <= t);
    const elapsed = click ? t - eventTime(click.at, fps) : Infinity;
    if (!track) return { t, scene, elapsed, transition };
    const { sample } = track;
    const pose = sample(t);
    const ripple = elapsed < .42 && (click.ripple ?? cursor.ripple ?? true)
      ? sample(eventTime(click.at, fps)) : undefined;
    const press = api.evalClickScale(elapsed + Math.min(.5 / fps, 1 / 15));
    const size = pose.size * (pose.scale ?? 1) * press;
    const pointer = { id: cursor.id, type: 'cursor', name: '鼠标指针',
      x: pose.x - size * .1, y: pose.y - size * .1, w: size, h: size, locked: cursor.locked };
    if (pose.gesture && pose.gesture !== 'arrow' && globalThis.ReviewHands?.bounds) {
      Object.assign(pointer, globalThis.ReviewHands.bounds({ ...pose, scale: (pose.scale ?? 1) * press }));
    }
    const label = cursor.tag;
    let tag;
    if (label && inside(label, t)) {
      let base = api.evaluateLaggedTagAnchor(track.position, t);
      // Keep a little spring, but never leave a modern nameplate behind
      // when the wrist crosses most of the screen in a few frames.
      if (cursor.gesture || transition?.guide || cursor.motions.some(m => m.grip || m.gesture)) {
        const distance = Math.hypot(base.x - pose.x, base.y - pose.y);
        const cap = pose.size * .32;
        if (distance > cap) base = interpolatePoint(pose, base, cap / distance);
      }
      const scale = (cursor.size ?? video.height * .075) / 54;
      const units = [...label.text].reduce((sum, ch) => sum + (ch.codePointAt(0) < 128 ? .63 : 1), 0);
      tag = { id: label.id, type: 'tag', name: label.text, text: label.text, locked: label.locked,
        x: base.x + (label.dx ?? 31 * scale), y: base.y + (label.dy ?? 34 * scale),
        w: (units * 20 + 26) * scale, h: 36 * scale };
    }
    return { t, scene, click, elapsed, pose, pointer, tag, ripple, press, transition };
  }

  function projectedSubjects(video, tr, scene) {
    const before = scene.id === tr.from.id;
    const layer = before ? tr.a : tr.b;
    const origin = { x: video.width / 2, y: video.height / 2 };
    const dest = { x: origin.x + layer.x, y: origin.y + layer.y };
    const hero = tr.shared && (before ? tr.shared.src.id : tr.shared.dest.id);
    return scene.elements.map(el => el.id === hero ? { ...el, ...tr.shared.box } :
      transform(el, origin, dest, layer.angle, layer.scale));
  }

  function objects(video, seconds, api) {
    const { scene, tag, pointer, transition } = frame(video, seconds, api);
    const subjects = transition ? projectedSubjects(video, transition, scene) : scene?.elements ?? [];
    const list = subjects.map(el => ({
      ...el, name: el.name || el.text || el.id,
    }));
    if (tag) list.push(tag);
    if (pointer) list.push(pointer);
    return list.filter(el => {
      const o = el.angle ? bounds([el]) : el;
      return o && o.x < video.width && o.y < video.height && o.x + o.w > 0 && o.y + o.h > 0;
    });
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

  // A resolution-independent postcard. Every moving part is sampled at scene
  // time, including when two scenes are drawn together for a transition.
  function coast(ctx, ink, t) {
    ctx.scale(665 / 800, 607 / 500);
    ctx.beginPath(); ctx.roundRect(0, 0, 800, 500, 10); ctx.clip();
    const shape = (color, path) => {
      ctx.fillStyle = color;
      ctx.fill(new Path2D(path));
    };
    const grad = (a,b,from,to) => {
      const g=ctx.createLinearGradient(0,from,0,to);g.addColorStop(0,a);g.addColorStop(1,b);return g;
    };
    const line = (x,y,w,h,color) => {
      ctx.fillStyle=color;
      ctx.fillRect(x,y,w,h);
    };
    const disc = (x,y,r,color) => {
      ctx.fillStyle=color;
      ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    };
    const cream='#fff6cf', deep='#07374b', near='#092737';
    line(0,0,800,283,grad('#ef6c52','#ffd693',0,283));
    disc(534,211 + 4*Math.sin(.46*t),92,cream);
    shape('#f5ac79','M0 118L110 164L155 182L180 174L262 217L293 207L400 263L410 290H0Z');
    shape('#de8066','M800 130L785 124L712 174L675 183L646 220L632 215L514 282H800Z');
    shape('#b15e5b','M800 160L713 192L698 214L628 236L607 257L574 282H800Z');
    shape('#87646a','M0 117L62 141L97 200L181 195L323 249L351 283H0Z');
    line(0,280,800,220,grad('#52b9b0',ink,280,495));
    line(0,280,800,3,'#ffe6ad');
    // A changing band of reflected light is kept within the waterline.
    for(let i=0;i<43;i++){
      const y=284+(i*13)%202;
      const w=(28 + 46*(.5+.5*Math.cos(i*4+2.5*t))) * (1.22 - (y-284)/300);
      const dx=Math.sin(i*23.7+t*1.7)*(13+(y-284)*.14);
      line(534+dx-w*.5,y,w,2+i%3,i%4?'#ffde90':'#fff6cd');
    }
    for(let i=0;i<42;i++)line((i*197)%810+10*Math.sin(t+i),286+(i*37)%210,12+(i*17)%70,2,'#d9f2de78');
    // Near and far rocky shores.
    shape('#1c6671','M800 219L719 239L688 267L648 271L617 290L569 293L588 304H800Z');
    shape(deep,'M0 189L57 224L110 232L143 272L182 277L201 303L270 310L291 329L352 337L373 353L273 370L0 358Z');
    shape('#15515b','M0 274L97 286L161 343L243 344L327 369L186 389L0 376Z');
    // Lighthouse on the headland.
    shape(cream,'M145 286L157 140H186L199 295Z');
    shape('#ddc5ad','M167 143H186L199 294L173 291Z');
    shape('#ef533a','M151 213L154 179H190L193 213Z');
    shape('#b23a3e','M169 179H190L193 213H171Z');
    line(149,142,46,10,near);line(155,117,33,25,near);line(159,120,24,18,cream);
    line(170,120,3,18,deep);line(171,89,2,23,near);
    shape('#dd432a','M149 117L172 100L195 117Z');
    line(161,232,7,15,deep);line(159,264,13,23,deep);
    shape('#ffebbe','M189 258H253V298H189Z');
    shape('#e04730','M183 263L203 243H243L263 263Z');
    line(203,272,11,20,deep);line(231,272,10,10,deep);
    shape(near,'M0 232L113 278L161 287L247 290L275 322L232 326L172 307L40 312L0 327Z');
    // Sail and birds follow independent, continuous paths.
    ctx.save();
    ctx.translate(401+15*Math.sin(t*.38),348+2*Math.sin(2.8*t));
    shape(cream,'M-5 -71V-9H-39Z M-1 -53L20 -10H-1Z');
    shape(near,'M-42 -5H30L19 5H-29Z');
    ctx.restore();
    ctx.lineWidth=3.5;ctx.lineCap='round';ctx.strokeStyle=deep;
    for(let i=0;i<3;i++){
      const flap=5+3*Math.sin(3*t+i);
      ctx.save();ctx.translate(294+48*i+23*Math.sin(.48*t),89-i*20+i*i*4);
      ctx.beginPath();ctx.moveTo(-13,-flap);ctx.quadraticCurveTo(-5,-flap,0,0);
      ctx.quadraticCurveTo(5,-flap,13,-flap);ctx.stroke();ctx.restore();
    }
    shape(deep,'M800 303L757 327L693 327L669 367L621 382L596 421L499 454L426 500H800Z');
    shape(near,'M800 344L754 352L670 444L579 455L525 500H800Z M0 340L128 381L221 393L267 421L329 442L392 500H0Z');
    for(let i=0;i<23;i++){
      const x=12+(i*33)%186,y=391+x*.36+31*Math.sin(i);
      disc(x,y,5+(i%3)*2,i%3?'#ff8152':'#ffdf82');
    }
  }
  const components = { mark, crane, rosette, coast };

  function drawElement(ctx, el, state, images) {
    const { x, y, w, h, type, text: value } = el;
    const zoom = (state.scene.camera?.zoom ?? 1) * (el.bodyScale ?? 1);
    ctx.save();
    ctx.translate(x, y);
    if (el.opacity !== undefined) ctx.globalAlpha *= el.opacity;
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
    if (el.dockPulse) {
      const d = Math.max(2, Math.min(7, h / 14));
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(47,129,247,' + .78 * el.dockPulse + ')';
      ctx.lineWidth = d * .55;
      ctx.roundRect(-d, -d, w + d * 2, h + d * 2, (el.radius ?? 12 * zoom) + d);
      ctx.stroke();
    }
    if (el.lift && (button || card || el.fill || type === 'image' || type === 'video')) {
      ctx.shadowColor = 'rgba(10, 15, 26, .22)';
      ctx.shadowBlur = Math.min(w, h) * .12 * el.lift;
      ctx.shadowOffsetY = Math.min(w, h) * .085 * el.lift;
    }
    if (type === 'custom') {
      ctx.scale(w / 665, h / 607);
      components[el.component](ctx, el.fill ?? '#ff6617', state.t - state.scene.start);
    } else if (type === 'image' || type === 'video') {
      const source = images[el.asset];
      const mediaTime = state.t - (el.start ?? state.scene.start) + (el.inPoint ?? 0);
      const image = typeof source === 'function' ? source(el, state.t, mediaTime) : source;
      if (type === 'video' && image?.paused && Math.abs(image.currentTime - mediaTime) > .001)
        image.currentTime = mediaTime;
      const masks = el.mask ? Array.isArray(el.mask) ? el.mask : [el.mask] : [];
      if (masks.length) {
        // An opacity fade must never reveal pixels underneath the black mask.
        // Intersect each exclusion separately so overlapping masks stay black.
        ctx.save();
        for (const mask of masks) {
          ctx.beginPath();
          ctx.rect(0, 0, w, h);
          ctx.rect(mask.x * zoom, mask.y * zoom, mask.w * zoom, mask.h * zoom);
          ctx.clip('evenodd');
        }
      }
      if (image && (image.readyState === undefined || image.readyState >= 2)) ctx.drawImage(image, 0, 0, w, h);
      else rect(ctx, 0, 0, w, h, 0, '#d5d3d0');
      if (masks.length) {
        ctx.restore();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#000000';
        for (const mask of masks) ctx.fillRect(mask.x * zoom, mask.y * zoom, mask.w * zoom, mask.h * zoom);
      }
    } else {
      if (button || card || el.fill) rect(ctx, 0, 0, w, h, el.radius ?? 12 * zoom, el.fill ?? (button ? '#171719' : '#fff'));
      if (el.lift) ctx.shadowColor = 'transparent';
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

  function drawTransition(ctx, video, transition, images) {
    const { width: w, height: h } = video;
    const { a, b, type, left, right, p, shared } = transition;
    function paint(layer, state, opacity = 1) {
      if (opacity <= 0) return;
      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.translate(layer.x + w / 2, layer.y + h / 2);
      if (layer.angle) ctx.rotate(layer.angle);
      if (layer.scale !== 1) ctx.scale(layer.scale, layer.scale);
      ctx.translate(-w / 2, -h / 2);
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, layer.radius ?? 0);
      if (layer.shadow) {
        ctx.shadowColor = 'rgba(8,12,24,' + layer.shadow * .37 + ')';
        ctx.shadowBlur = Math.min(w, h) * .056;
        ctx.shadowOffsetY = Math.min(w, h) * .021;
      }
      ctx.fillStyle = state.scene.background ?? '#fff';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.clip();
      for (const el of state.scene.elements) {
        drawElement(ctx, el, state, images);
      }
      ctx.restore();
    }
    if (type === 'shared') {
      if (!shared) {
        paint(a, left);
        paint(b, right, p);
        return;
      }
      // Preserve the subject's stack position on both sides. In particular,
      // a photo becoming the next scene's backdrop must never cover its text.
      const outgoing = 1 - ease(p, .02, .48), incoming = ease(p, .52, .98);
      ctx.fillStyle = left.scene.background ?? '#fff';
      ctx.fillRect(0,0,w,h);
      ctx.save();
      ctx.globalAlpha *= p;
      ctx.fillStyle = right.scene.background ?? '#fff';
      ctx.fillRect(0,0,w,h);
      ctx.restore();
      function stack(state, id, opacity, above) {
        if (opacity <= 0) return;
        const items = state.scene.elements;
        const index = items.findIndex(el => el.id === id);
        ctx.save();
        ctx.globalAlpha *= opacity;
        for (const el of above ? items.slice(index + 1) : items.slice(0, Math.max(0, index))) {
          drawElement(ctx, el, state, images);
        }
        ctx.restore();
      }
      stack(left, shared.src.id, outgoing, false);
      stack(right, shared.dest.id, incoming, false);
      // The mapped subject is omitted from both backgrounds. Render it
      // through a single moving box; identical subjects need one draw only.
      const { src, dest, box } = shared;
      function subject(el, state, opacity) {
        if (opacity <= 0) return;
        ctx.save();
        ctx.globalAlpha *= opacity;
        ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
        if (box.angle) ctx.rotate(box.angle);
        ctx.scale(box.w / el.w, box.h / el.h);
        drawElement(ctx, { ...el, x: -el.w / 2, y: -el.h / 2, angle: 0 }, state, images);
        ctx.restore();
      }
      const same = src.type !== 'video' && !src.mask && !dest.mask &&
        ['type','component', 'text', 'asset', 'fill', 'color', 'weight', 'align', 'arrow', 'opacity'].every(k => src[k] === dest[k]);
      if (same) {
        const u = shared.mix;
        const subjectBox = { ...src, ...box };
        const size = el => el.size ?? el.h * (el.type === 'button' ? .34 : .75);
        subjectBox.size = mix(size(src), size(dest), u);
        subjectBox.radius = mix(src.radius ?? 12 * (left.scene.camera?.zoom ?? 1),
          dest.radius ?? 12 * (right.scene.camera?.zoom ?? 1), u);
        const state = src.type === 'custom' ? {
          scene: left.scene,
          t: left.scene.start + mix(left.t - left.scene.start, right.t - right.scene.start, p),
        } : (u < .5 ? left : right);
        drawElement(ctx, subjectBox, state, images);
      } else {
        subject(src, left, 1 - shared.mix);
        subject(dest, right, shared.mix);
      }
      stack(left, src.id, outgoing, true);
      stack(right, dest.id, incoming, true);
    } else if (type === 'cover' || type === 'slide') {
      // At a subpixel seam two clipped fills can still leave 25% of the
      // previous preview frame visible. Give the cut an opaque backing.
      if (type === 'slide') {
        ctx.fillStyle = left.scene.background ?? '#fff';
        ctx.fillRect(0, 0, w, h);
      }
      paint(a, left);
      paint(b, right);
    } else {
      paint(b, right);
      paint(a, left);
    }
  }

  function draw(ctx, video, seconds, images = {}, showCaptions = true, composite, sceneOnly = false) {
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
    if (composite) ctx.drawImage(composite, 0, 0, width, height);
    else if (state.transition) drawTransition(ctx, video, state.transition, images);
    else {
      ctx.fillStyle = scene?.background ?? '#fff';
      ctx.fillRect(0, 0, width, height);
      for (const el of scene?.elements ?? []) drawElement(ctx, el, state, images);
    }
    if (sceneOnly) { ctx.restore(); return; }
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
      const style = { ...pose, theme: cursor.theme, tSec: t, scale: (pose.scale ?? 1) * state.press };
      if (globalThis.ReviewHands) globalThis.ReviewHands.draw(ctx, style, cursor.theme);
      else globalThis.drawCursor(ctx, style);
    }
    ctx.restore();
  }

  globalThis.ReviewPlayer = { draw, objects, frame, motion, path, motionRange, eventTime,
    groupBox, gripBox, transitionAt, sceneTime,
    sampleElement, projectElement, camera, cameraAt, cameraProperties, anchor, properties, components: Object.keys(components) };
})();
