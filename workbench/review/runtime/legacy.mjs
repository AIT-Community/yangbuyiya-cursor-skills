// The creator profile is the only old scene whose drawing contract is known.
// Read plain data here. Only the trusted, bundled motion implementation runs.
import { buildMotion } from '../../motion.js';
import * as cursorAPI from '../../../assets/cursor/index.js';

const finite = Number.isFinite;
const scenePoints = new Set([
  'BTN', 'PROFILE', 'JAVA', 'PYTHON', 'JS', 'CSS', 'HTML', 'CLOUD', 'AWARD1', 'AWARD2',
  'GITEE', 'CNBLOGS', 'GRAB', 'PIN', 'TOPIC1', 'TOPIC2', 'TOPIC3', 'FORK1', 'FORK2', 'CLOSING',
]);
const motionNumbers = [
  'start', 'duration', 'at', 'size', 'span', 'arc', 'tilt', 'swing', 'settle', 'maxTiltDeg',
  'turnSec', 'minScale', 'fromTiltDeg', 'toTiltDeg',
];

// Do not spread a whole imported CFG into the public HTML. In particular,
// unrelated layout keys, notes, paths and the browser's draft stay local.
export function legacyPlayback(legacy) {
  if (legacy?.type !== 'creator-profile' || typeof legacy.fixRelease !== 'boolean' ||
      !legacy.layout || !Array.isArray(legacy.motions) || !legacy.motions.length)
    throw Error('旧场景缺少可验证的类型、布局或轨迹');
  const { type, fixRelease, clicks = [], layout, size, tag, tagRange, accent } = legacy;
  if (size !== undefined && (!finite(size) || size <= 0)) throw Error('旧版指针尺寸无效');
  if (tag !== undefined && typeof tag !== 'string') throw Error('旧版名牌文字无效');
  if (tagRange !== undefined && (!Array.isArray(tagRange) || tagRange.length !== 2 ||
      !tagRange.every(finite) || tagRange[0] < 0 || tagRange[0] >= tagRange[1]))
    throw Error('旧版名牌区间无效');
  if (accent !== undefined && (typeof accent !== 'string' ||
      !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(accent))) throw Error('旧版强调色无效');
  if (!Array.isArray(clicks) || clicks.some((t, i) => !finite(t) || t < 0 || (i > 0 && t <= clicks[i - 1])))
    throw Error('旧版点击时间或顺序无效');

  function point(ref, timeKey) {
    if (typeof ref === 'string') {
      if (!Object.hasOwn(layout, ref)) throw Error('未定义的布局锚点 ' + ref);
      if (scenePoints.has(ref)) return ref;
      ref = layout[ref];
    }
    const [x, y, time] = Array.isArray(ref) ? ref : [ref?.x, ref?.y, timeKey && ref?.[timeKey]];
    if (!finite(x) || !finite(y)) throw Error('旧版坐标无效');
    if (!timeKey || time === undefined) return [x, y];
    if (!finite(time)) throw Error('旧版途经时间无效');
    return [x, y, time];
  }
  const anchors = {};
  for (const key of scenePoints) {
    if (Object.hasOwn(layout, key)) {
      if (typeof layout[key] === 'string') throw Error('旧版锚点坐标无效 ' + key);
      anchors[key] = point(layout[key]);
    }
  }
  const ids = new Set();
  const motions = legacy.motions.map((m, index) => {
    const id = m?.id ?? 'motion-' + (index + 1);
    if (typeof id !== 'string' || !id.trim() || ids.has(id)) throw Error('旧版动作标识无效或重复');
    ids.add(id);
    const type = m?.type ?? 'move';
    if (!['move', 'figureEight', 'drag'].includes(type)) throw Error('不支持的旧版动作 ' + id);
    const item = { id, type };
    for (const key of motionNumbers) {
      const n = m[key];
      if (n === undefined) continue;
      if (!finite(n) && !(n === null && ['fromTiltDeg', 'toTiltDeg'].includes(key)))
        throw Error('旧版动作 ' + id + ' 参数无效 ' + key);
      item[key] = n;
    }
    for (const key of ['motion', 'path', 'curve', 'timing', 'heading']) {
      if (m[key] === undefined) continue;
      if (typeof m[key] !== 'string') throw Error('旧版动作 ' + id + ' 参数无效 ' + key);
      item[key] = m[key];
    }
    if (m.carry !== undefined) item.carry = point(m.carry);
    if (type === 'figureEight') item.origin = point(m.origin);
    else {
      item.from = point(m.from);
      item.to = point(m.to);
      if (m.pin !== undefined) item.pin = point(m.pin);
      if (m.via !== undefined) {
        if (!Array.isArray(m.via)) throw Error('旧版动作 ' + id + ' 途经点无效');
        item.via = m.via.map(p => point(p, type === 'drag' ? 'hold' : 'at'));
      }
    }
    return item;
  });
  return { type, fixRelease, size, tag, tagRange, accent, layout: anchors, motions, clicks };
}

export function checkLegacy(video) {
  if (video.cursor || video.scenes?.length !== 1 || video.scenes[0]?.elements?.length !== 0 ||
      video.scenes[0].start !== 0 || video.scenes[0].end !== video.duration)
    throw Error('旧版画面只支持整片绘制和标注，不能混用新版图层或鼠标');
  const legacy = legacyPlayback(video.legacy);
  const built = buildMotion({ ...video, ...legacy }, cursorAPI);
  for (const s of built.segments) {
    if (s.startSec < 0 || s.startSec >= video.duration || !finite(s.durationEnd) || s.durationEnd <= s.startSec)
      throw Error('旧版动作时间无效 ' + s.id);
  }
  if (legacy.clicks.some(t => t >= video.duration)) throw Error('旧版点击超出视频时长');
}
