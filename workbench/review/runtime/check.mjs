// Tool-side validator. Never execute an external project's scripts to inspect it.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import * as cursorAPI from '../../../assets/cursor/index.js';
import { checkLegacy } from './legacy.mjs';
import { studioMap,checkStudio } from './studio-check.mjs';
import './hands.js';
import './player.js';

const player = globalThis.ReviewPlayer;
const finite = Number.isFinite;
const positive = n => finite(n) && n > 0;
const string = value => typeof value === 'string' && value.trim().length > 0;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const pair = value => Array.isArray(value) && value.length === 2 && value.every(finite);
const color = value => typeof value === 'string' && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value);
const types = new Set(['title', 'text', 'button', 'card', 'image', 'custom', 'video']);
const extensions = {
  image: /\.(?:png|jpe?g|webp)$/i,
  audio: /\.(?:mp3|wav|m4a|ogg|aac|flac)$/i,
  video: /\.(?:mp4|webm|mov|m4v|mkv)$/i,
};
const flag = value => value === undefined || typeof value === 'boolean';
const nonnegative = value => finite(value) && value >= 0;
const interval = (item, scene) => ({
  start: item.start === undefined ? scene.start : item.start,
  end: item.end === undefined ? scene.end : item.end,
});
const needsProcessing = o => o.private || o.trim || o.mask || o.crop || o.privacy || o.redact || o.hidden;
export const checksum = bytes => createHash('sha256').update(bytes).digest('hex');

function mediaProblem(asset, root) {
  if (!Object.hasOwn(extensions, asset.type)) return '仅支持图片、视频和音频素材';
  if (!string(asset.path) || !/^(assets|audio)\/[^\\:]+$/.test(asset.path) ||
      asset.path.split('/').some(s => !s || s === '.' || s === '..')) return '素材路径应在工程 assets/ 或 audio/ 内';
  if (!extensions[asset.type].test(asset.path)) return '素材格式不受支持';
  if (asset.duration !== undefined && !positive(asset.duration)) return '素材时长无效';
  if (!root) return;
  try {
    let path = realpathSync(root);
    for (const part of asset.path.split('/')) {
      path = join(path, part);
      if (lstatSync(path).isSymbolicLink()) return '不能通过符号链接读取素材';
    }
    const stat = lstatSync(path);
    if (!stat.isFile() || !stat.size) return '素材为空或不是文件';
    // A source may have no digest yet. Once pinned, every publication must
    // verify the actual bytes, including a save while the workbench stays open.
    if (asset.sha256 !== undefined && asset.sha256 !== checksum(readFileSync(path)))
      return '素材与交付时不一致，请恢复原件';
  } catch {
    return '素材缺失或不可读';
  }
}

function sourceRange(clip, asset, { start, end }) {
  const offset = clip.inPoint === undefined ? 0 : clip.inPoint;
  return nonnegative(offset) && (asset?.duration === undefined ||
    offset + end - start <= asset.duration + 1e-8);
}

function validKey(key, value) {
  if (key === 'color' || key === 'fill') return color(value);
  if (key === 'weight') return positive(value) && value <= 1000;
  if (key === 'opacity') return nonnegative(value) && value <= 1;
  if (key === 'radius') return nonnegative(value);
  if (key === 'x' || key === 'y') return finite(value);
  return positive(value);
}

function animationProblem(el, { start, end }, properties = player.properties) {
  if (el.keyframes === undefined) return;
  if (!record(el.keyframes)) return '关键帧需要按属性提供';
  for (const [key, frames] of Object.entries(el.keyframes)) {
    if (!properties.includes(key) || !Array.isArray(frames) || !frames.length)
      return key + ' 关键帧属性或列表无效';
    let previous = -Infinity;
    for (const f of frames) {
      if (!record(f) || !finite(f.time) || f.time < start - 1e-8 || f.time > end + 1e-8 ||
          f.time <= previous || !flag(f.fixed) || !validKey(key, f.value))
        return key + ' 关键帧超出片段、顺序或属性值无效';
      previous = f.time;
    }
  }
}

// Linear element tracks times linear camera zoom make quadratic projected
// edges. Check the first frame after each crossing instead of scanning a
// potentially unbounded duration, even for a fast pan through the viewport.
function appears(el, scene, { width, height, fps }) {
  const { start, end } = interval(el, scene);
  const times = new Set([start, end]);
  for (const key of ['x', 'y', 'w', 'h', 'opacity']) {
    for (const f of el.keyframes?.[key] ?? []) times.add(f.time);
  }
  for (const frames of Object.values(scene.camera?.keyframes ?? {})) {
    for (const f of frames) if (f.time > start && f.time < end) times.add(f.time);
  }
  const distances = t => {
    const { x, y, w, h, opacity } = player.projectElement(el, scene, t);
    return [width - x, height - y, x + w, y + h, opacity ?? 1];
  };
  let first = Math.round(player.eventTime(start, fps) * fps);
  for (const time of [...times].sort((a, b) => a - b)) {
    const next = Math.round(player.eventTime(time, fps) * fps);
    if (next <= first) continue;
    const last = next - 1;
    const left = distances(first / fps), right = distances(last / fps);
    if (left.every(d => d > 0) || right.every(d => d > 0)) return true;
    const mid = distances((first + last) / (2 * fps));
    for (let j = 0; j < left.length; j++) {
      const c = left[j], a = 2 * (c + right[j] - 2 * mid[j]), b = right[j] - c - a;
      const d = Math.sqrt(b * b - 4 * a * c);
      const roots = Math.abs(a) < 1e-8 ? [-c / b] : [(-b + d) / (2 * a), (-b - d) / (2 * a)];
      for (const u of roots) {
        if (!(u >= 0 && u <= 1)) continue;
        const n = first + Math.floor((last - first) * u);
        if ([n, n + 1].some(i => i <= last && distances(i / fps).every(v => v > 0))) return true;
      }
    }
    first = next;
  }
  return false;
}

function validVia(point, drag) {
  if (Array.isArray(point)) return point.length >= 2 && point.length <= 3 &&
    point.every(finite) && (!drag || point.length === 2 || point[2] >= 0);
  if (!record(point) || !finite(point.x) || !finite(point.y) || !flag(point.fixed)) return false;
  if (drag) return point.at === undefined && (point.hold === undefined || nonnegative(point.hold));
  return point.hold === undefined && (point.at === undefined ? !point.fixed : positive(point.at));
}

function validBends(m) {
  if (!Array.isArray(m.bends) || (m.type !== undefined && m.type !== 'move')) return false;
  const times = (m.via ?? []).map(p => Array.isArray(p) ? p[2] : p.at);
  return m.bends.every(b => record(b) && [b.from, b.at, b.to, b.dx, b.dy].every(finite) &&
    b.from >= 0 && b.from < b.at && b.at < b.to && b.to <= m.duration + 1e-8 &&
    !times.some(t => t > b.from + 1e-8 && t < b.to - 1e-8));
}

export function check(video, root, { requireDigest = false } = {}) {
  const errors = [], warnings = [];
  const result = () => ({ ok: !errors.length, errors, warnings });
  const identifiers = new Map(), elements = new Map(), assets = new Map();
  function id(value, label) {
    if (!string(value) || ['__proto__', 'constructor', 'prototype'].includes(value)) {
      errors.push(label + ' 需要有效的 ID');
    } else if (identifiers.has(value)) {
      errors.push(label + ' 与 ' + identifiers.get(value) + ' 的 ID 重复：' + value);
    } else identifiers.set(value, label);
  }
  function list(items, label) {
    if (!Array.isArray(items)) {
      errors.push(label + ' 需要数组');
      return [];
    }
    return items.filter((item, i) => {
      if (record(item)) return true;
      errors.push(label + ' 第 ' + (i + 1) + ' 项需要对象');
      return false;
    });
  }

  if (!record(video)) {
    errors.push('请提供视频工程对象');
    return result();
  }
  const { width, height, fps, duration, cursor } = video;
  if (needsProcessing(video)) warnings.push('视频需先处理遮挡、裁切或隐私内容再导出');
  if (![width, height].every(x => positive(x) && Number.isSafeInteger(x))) errors.push('画幅必须是正整数');
  if (![fps, duration].every(positive) || !Number.isSafeInteger(Math.ceil(fps * duration))) errors.push('帧率和时长无效');
  const range = item => finite(item.start) && finite(item.end) && item.start >= 0 &&
    item.start < item.end && item.end <= duration && player.eventTime(item.start, fps) < item.end;
  for (const asset of list(video.assets ?? [], '素材')) {
    id(asset.id, '素材');
    assets.set(asset.id, asset);
    const issue = mediaProblem(asset, root);
    if (issue) errors.push('素材 ' + asset.id + '（' + asset.path + '）' + issue);
    else if (requireDigest && asset.sha256 === undefined) errors.push('素材 ' + asset.id + '（' + asset.path + '）缺少交付时的素材摘要');
    if (needsProcessing(asset)) warnings.push('素材 ' + asset.id + ' 需先安全处理再导出');
  }
  if (video.audio != null && assets.get(video.audio)?.type !== 'audio') errors.push('找不到音频 ' + video.audio);
  const volume = value => value === undefined || (nonnegative(value) && value <= 1);
  if (!volume(video.audioVolume) || !volume(video.effectsVolume))
    errors.push('配音及点击音量需在 0 到 1 之间');
  if (video.music !== undefined) {
    const m = video.music;
    const keys = ['asset','start','end','volume','inPoint','fadeIn','fadeOut','duck'];
    if (!record(m) || !Object.keys(m).every(k => keys.includes(k)) ||
        assets.get(m.asset)?.type !== 'audio' || !range(m) || !sourceRange(m, assets.get(m.asset), m))
      errors.push('背景音乐片段缺少音源、字段无效或裁剪超出素材时长');
    else if (!volume(m.volume) || !flag(m.duck) ||
        [m.fadeIn,m.fadeOut].some(n => n !== undefined && !nonnegative(n)) ||
        (m.fadeIn ?? 0) + (m.fadeOut ?? 0) > m.end - m.start + 1e-8)
      errors.push('背景音乐音量、淡入淡出或自动避让无效');
  }
  if (video.audioClip !== undefined) {
    const clip = video.audioClip;
    if (!video.audio || !record(clip) || !range(clip) || !sourceRange(clip, assets.get(video.audio), clip))
      errors.push('音频片段缺少音源、时间无效或裁剪超出素材时长');
  }
  const scenes = list(video.scenes, '分镜');
  if (!scenes.length) errors.push('至少需要一个分镜');
  let previous;
  for (const scene of scenes) {
    const where = '分镜 ' + scene.id;
    id(scene.id, '分镜');
    if (needsProcessing(scene)) warnings.push(where + ' 需先处理遮挡、裁切或隐私内容再导出');
    if (!range(scene) || (previous && scene.start < previous.start)) errors.push(where + ' 时间范围或顺序无效');
    else if (previous && scene.start < previous.end) errors.push(where + ' 时间重叠，请核对上一分镜 ' + previous.id);
    previous = scene;
    const camera = scene.camera;
    const badCamera = camera !== undefined && (!record(camera) || video.legacy ||
      player.cameraProperties.some(k => camera[k] !== undefined && !validKey(k, camera[k])) ||
      animationProblem(camera, scene, player.cameraProperties));
    if (badCamera) errors.push(where + ' 镜头位置、缩放或关键帧无效');
    if (scene.background !== undefined && !color(scene.background)) errors.push(where + ' 背景色请使用十六进制色值');
    for (const el of list(scene.elements, where + ' 元素')) {
      const label = where + ' 的元素 ' + el.id;
      id(el.id, where);
      const span = interval(el, scene);
      const validSpan = range(span) && span.start >= scene.start && span.end <= scene.end;
      const animation = animationProblem(el, span);
      elements.set(el.id, { el, scene, span, validSpan, animation, badCamera });
      if (!validSpan) errors.push(label + ' 可见区间无效或超出分镜');
      if (animation) errors.push(label + ' ' + animation);
      if (needsProcessing(el)) warnings.push(label + ' 需先处理遮挡、裁切或隐私内容再导出');
      if (!types.has(el.type)) errors.push(label + ' 的类型不受支持');
      if (![el.x, el.y].every(finite) || ![el.w, el.h].every(positive)) errors.push(label + ' 需要有效的位置与尺寸');
      if (['title','text','button'].includes(el.type) && !string(el.text)) errors.push(label + ' 缺少可编辑文字');
      if (el.type === 'custom' && !player.components.includes(el.component)) errors.push(label + ' 未找到可用组件');
      if (el.type === 'image' && assets.get(el.asset)?.type !== 'image') errors.push(label + ' 缺少图片 ' + el.asset);
      if (el.type === 'video') {
        const asset = assets.get(el.asset);
        if (asset?.type !== 'video') errors.push(label + ' 缺少视频 ' + el.asset);
        else if (!sourceRange(el, asset, span)) errors.push(label + ' 视频入点无效或裁剪超出素材时长');
        if (el.mask !== undefined) {
          const masks = Array.isArray(el.mask) ? el.mask : [el.mask];
          if (!masks.length || masks.some(m => !record(m) || !nonnegative(m.x) || !nonnegative(m.y) ||
              !positive(m.w) || !positive(m.h) || m.x + m.w > el.w || m.y + m.h > el.h))
            errors.push(label + ' 视频遮挡应为元素框内的像素矩形');
          if (el.keyframes?.w || el.keyframes?.h) errors.push(label + ' 已遮挡视频需要固定宽高');
        }
      }
      if (el.anchor !== undefined && (!pair(el.anchor) || el.anchor.some(v => v < 0 || v > 1)))
        errors.push(label + ' 锚点应为两个 0 至 1 的相对坐标');
      if ((el.size !== undefined && !positive(el.size)) ||
          (el.radius !== undefined && (!finite(el.radius) || el.radius < 0))) errors.push(label + ' 字号或圆角无效');
      if (el.align !== undefined && !['left', 'right', 'center'].includes(el.align)) errors.push(label + ' 对齐方式无效');
      if (el.weight !== undefined && (!positive(el.weight) || el.weight > 1000)) errors.push(label + ' 字重无效');
      if ([el.fill, el.color].some(c => c !== undefined && !color(c))) errors.push(label + ' 请使用十六进制色值');
      if (el.opacity !== undefined && !validKey('opacity', el.opacity)) errors.push(label + ' 不透明度无效');
      if (!flag(el.locked)) errors.push(label + ' 锁定状态无效');
    }
  }
  const groups=studioMap(scenes,id,errors);
  if (video.required === undefined) warnings.push('未声明 required，需人工核对约定的可编辑对象');
  else if (!Array.isArray(video.required)) errors.push('required 需要元素 ID 数组');
  else for (const key of video.required) {
    const target = elements.get(key);
    if (!target || !string(key)) errors.push('缺少约定的可编辑元素 ' + key);
    else if (target.el.type === 'custom') errors.push('不能用整幅自定义动画替代可编辑元素 ' + key);
    else if (target.validSpan && !target.animation && !target.badCamera && !appears(target.el, target.scene, video))
      errors.push('分镜 ' + target.scene.id + ' 的可编辑元素 ' + key + ' 在画面外或完全透明');
  }
  let end = 0;
  for (const cue of list(video.cues ?? [], '字幕')) {
    if (cue.id !== undefined) id(cue.id, '字幕');
    if (!range(cue) || cue.start < end || !string(cue.text)) errors.push('字幕 ' + (cue.id ?? cue.start) + ' 时间、顺序或文字无效');
    if (!flag(cue.locked)) errors.push('字幕 ' + cue.id + ' 锁定状态无效');
    end = cue.end;
  }
  if (video.legacy !== undefined) {
    try {
      checkLegacy(video);
      warnings.push('旧版场景按原画面绘制，可按区域或时间标注，不能直接编辑内部图层');
    } catch (error) { errors.push('旧版场景无效：' + error.message); }
  }
  if (cursor == null) {
    checkStudio(video,scenes,elements,groups,errors,player,cursorAPI);
    return result();
  }
  if (!record(cursor)) {
    errors.push('鼠标配置无效');
    return result();
  }
  id(cursor.id, '指针');
  if (!flag(cursor.locked) || !flag(cursor.ripple)) errors.push('指针锁定或点击反馈设置无效');
  if (cursor.size !== undefined && !positive(cursor.size)) errors.push('指针尺寸无效');
  if (cursor.theme !== undefined && !Object.hasOwn(cursorAPI.CURSOR_THEMES, cursor.theme)) errors.push('指针主题无效');
  if (cursor.tag != null) {
    const tag = cursor.tag;
    id(tag.id, '名牌');
    if (!flag(tag.locked) || !range(interval(tag, { start: 0, end: duration }))) errors.push('名牌锁定或可见区间无效');
    if (!string(tag.text) || [tag.dx, tag.dy].some(n => n !== undefined && !finite(n)) ||
        (tag.color !== undefined && !color(tag.color))) errors.push('名牌文字、偏移或颜色无效');
  }
  const moves = list(cursor.motions, '鼠标动作');
  if (!moves.length) errors.push('请提供至少一个动作，或移除 cursor 使用无指针模式');
  end = 0;
  for (const m of moves) {
    const label = '动作 ' + m.id;
    id(m.id, '鼠标动作');
    const drag = m.type === 'drag', eight = m.type === 'figureEight';
    if (m.type !== undefined && m.type !== 'move' && !drag && !eight) errors.push(label + ' 类型不受支持');
    if (!flag(m.locked) || (m.size !== undefined && !positive(m.size))) errors.push(label + ' 锁定或指针尺寸无效');
    for (const ref of eight ? [m.origin] : [m.from, m.to]) {
      if (!pair(ref) && !elements.has(ref)) errors.push(label + ' 坐标或锚点无效 ' + ref);
    }
    if (m.via !== undefined && (!Array.isArray(m.via) || m.via.some(p => !validVia(p, drag)))) {
      errors.push(label + ' 途经点坐标或' + (drag ? '停留时间' : '途经时刻') + '无效');
      continue;
    }
    const span = player.motionRange(m);
    if (!nonnegative(span.start) || span.start < end - 1e-8 || !positive(m.duration) ||
        !finite(span.end) || span.end > duration + 1e-8) errors.push(label + ' 时间无效或与上一个动作重叠');
    end = span.end;
    if (m.bends !== undefined && !validBends(m)) errors.push(label + ' 拉线范围无效或跨过定时途经点');
    if (eight && (!positive(m.span) || m.via?.length)) errors.push(label + ' 八字跨度无效或含普通途经点');
    if (drag) {
      if (m.start !== undefined && m.at !== undefined && m.start !== m.at)
        errors.push(label + ' 抓取起点与开始时间不一致');
      if (m.pin !== undefined && !pair(m.pin)) errors.push(label + ' 抓取偏移需要一对坐标');
      if (m.target !== undefined) {
        const target = elements.get(m.target) ?? (groups.has(m.target) && {span:groups.get(m.target).scene});
        if (!target || m.target === m.to || target.span.start > span.start || target.span.end < span.end - 1e-8)
          errors.push(label + ' 拖拽目标不存在、不可见或循环绑定');
      }
    }
  }
  const clicks = list(cursor.clicks ?? [], '点击');
  let last = -1;
  for (const c of clicks) {
    id(c.id, '点击');
    const t = player.eventTime(c.at, fps);
    const target = elements.get(c.target);
    if (!finite(c.at) || c.at < 0 || t <= last || t >= duration) errors.push('点击 ' + c.id + ' 时间或帧顺序无效');
    if (c.target !== null && (!target || t < target.span.start || t >= target.span.end ||
        scenes.findLast(s => s.start <= t && t < s.end) !== target.scene))
      errors.push('点击 ' + c.id + ' 目标 ' + c.target + ' 不存在或在该帧不可见');
    if (![c.ripple, c.locked, c.fixed].every(flag)) errors.push('点击 ' + c.id + ' 反馈或锁定设置无效');
    if (c.sound !== undefined && assets.get(c.sound)?.type !== 'audio') errors.push('点击 ' + c.id + ' 缺少音效 ' + c.sound);
    if (c.soundOffset !== undefined && (!finite(c.soundOffset) || t + c.soundOffset < 0 || t + c.soundOffset >= duration))
      errors.push('点击 ' + c.id + ' 音效偏移无效或超出全片');
    last = t;
  }
  checkStudio(video,scenes,elements,groups,errors,player,cursorAPI);
  if (errors.length) return result();
  try {
    if (!clicks.length) player.motion(video, cursorAPI);
    for (const c of clicks) {
      const state = player.frame(video, player.eventTime(c.at, fps), cursorAPI);
      const { x, y } = state.pose;
      if (![x, y].every(finite) || x < 0 || x >= width || y < 0 || y >= height) {
        errors.push('点击 ' + c.id + ' 在画面外，未命中目标 ' + c.target);
        continue;
      }
      if (c.target === null) continue;
      const el = state.scene?.elements.find(el => el.id === c.target);
      if (!el) {
        errors.push('点击 ' + c.id + ' 目标 ' + c.target + ' 在该帧不可见');
        continue;
      }
      // A v1 click could target any point inside an element. Named motion
      // endpoints still need to hit their precise, pre-press anchor.
      const active = moves.findLast(m => player.motionRange(m).start <= state.t) ?? moves[0];
      const bound = [active.from, active.to, active.origin].includes(c.target);
      const point = player.anchor(el);
      const dx = x - el.x - el.w / 2, dy = y - el.y - el.h / 2;
      const co = Math.cos(el.angle ?? 0), si = Math.sin(el.angle ?? 0);
      if (bound ? Math.hypot(x - point.x, y - point.y) > 1e-5 :
          Math.abs(dx * co + dy * si) > el.w / 2 || Math.abs(dy * co - dx * si) > el.h / 2)
        errors.push('点击 ' + c.id + ' 未命中目标 ' + c.target);
    }
  } catch (error) {
    errors.push('鼠标轨迹无效：' + error.message);
  }
  return result();
}
