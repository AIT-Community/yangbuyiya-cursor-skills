// 交付物不接触录屏原件。每处引用单独按画面采样，遮挡直接写入 RGB 像素。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cursorAPI from '../../assets/cursor/index.js';
import { convert, mediaInput, probe } from './export-media.mjs';

function masksOf(el) {
  return Array.isArray(el.mask) ? el.mask : el.mask ? [el.mask] : [];
}

// 仅保留 PNG 绘制必需的块，排除源素材元数据、缩略图与尾部附加字节。
export function pngData(png, label) {
  const signature = png.subarray(0, 8);
  if (signature.toString('hex') !== '89504e470d0a1a0a') throw Error('素材 ' + label + ' 未生成有效的 PNG');
  const parts = [signature];
  let pixels = false;
  for (let pos = 8; pos + 12 <= png.length;) {
    const end = pos + png.readUInt32BE(pos) + 12;
    if (end > png.length) break;
    const name = png.toString('ascii', pos + 4, pos + 8);
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(name)) parts.push(png.subarray(pos, end));
    if (name === 'IDAT') pixels = true;
    if (name === 'IEND' && pixels) return 'data:image/png;base64,' + Buffer.concat(parts).toString('base64');
    pos = end;
  }
  throw Error('素材 ' + label + ' 未生成完整的 PNG');
}

// 不能用可移除的上层图形代替隐私遮挡。遮挡超出已处理范围或几何变换
// 使可见区域无法核实时，保留工程，提示用户调整遮罩或选择合成输出。
function checkVisibility(video, scene, el, first, count, composite) {
  // Group membership has already been checked for cycles and duplicates.
  const targets = new Set([el.id]);
  let size;
  do {
    size = targets.size;
    for (const group of scene.groups || []) if (group.members.some(id=>targets.has(id))) targets.add(group.id);
  } while (size !== targets.size);
  const carries = video.cursor?.motions?.filter(m => m.grip && targets.has(m.target)) || [];
  const masks = masksOf(el);
  const fail = n => {
    throw Error('视频素材 ' + el.asset + '（' + el.id + '）在第 ' + n +
      ' 帧可能被裁切或遮挡。请核对可见区间和像素遮挡范围，或确认画面后导出 MP4');
  };
  for (let n = first; n < first + count; n++) {
    // Standalone HTML exposes individual frames. A transition can conceal
    // part of a clip. Do not package those frames as removable layers.
    const time = n / video.fps;
    if (globalThis.ReviewPlayer.transitionAt(video,time) ||
        carries.some(m=>m.effect==='enter'||time >= (m.at ?? m.start))) {
      if (!composite) fail(n);
      composite.add(n);
      continue;
    }
    const state = globalThis.ReviewPlayer.frame(video, n / video.fps, cursorAPI);
    const items = state.scene?.elements ?? [];
    const i = items.findIndex(e => e.id === el.id);
    const item = items[i];
    if (!item || item.angle || item.x < 0 || item.y < 0 || item.w < 1 || item.h < 1 ||
        item.x + item.w > video.width || item.y + item.h > video.height) fail(n);
    const sx = item.w / el.w, sy = item.h / el.h;
    for (const other of items.slice(i + 1)) {
      if (other.angle) fail(n);
      const x = Math.max(0, other.x - item.x), y = Math.max(0, other.y - item.y);
      const right = Math.min(item.w, other.x + other.w - item.x);
      const bottom = Math.min(item.h, other.y + other.h - item.y);
      if (x >= right || y >= bottom) continue;
      if (!masks.some(m => m.x * sx <= x && m.y * sy <= y &&
        (m.x + m.w) * sx >= right && (m.y + m.h) * sy >= bottom)) fail(n);
    }
  }
}

function maskFilters(el, width, height) {
  return masksOf(el).map(rect => {
    // 对齐到外侧像素边缘，避免非整数矩形在边缘留下部分透明的原图。
    const x = Math.floor(rect.x * width / el.w), y = Math.floor(rect.y * height / el.h);
    const w = Math.ceil((rect.x + rect.w) * width / el.w) - x;
    const h = Math.ceil((rect.y + rect.h) * height / el.h) - y;
    return 'drawbox=x=' + x + ':y=' + y + ':w=' + w + ':h=' + h + ':color=black:t=fill';
  });
}

export function videoClips(dir, file, video, asset, format, index, uses, composite) {
  const info = probe(file);
  const streams = info.streams.filter(s => s.codec_type === 'video');
  const duration = Number(streams[0]?.duration ?? info.format.duration);
  if (streams.length !== 1 || !(duration > 0))
    throw Error('录屏 ' + asset.id + ' 必须有一条可核实时长的视频流，请先处理素材');
  const clips = [];
  for (const scene of video.scenes) {
    for (const el of scene.elements) {
      if (el.type !== 'video' || el.asset !== asset.id) continue;
      const start = el.start ?? scene.start, end = el.end ?? scene.end;
      const from = el.inPoint ?? 0, until = from + end - start;
      const first = Math.ceil(start * video.fps - 1e-8);
      const count = Math.ceil(end * video.fps - 1e-8) - first;
      if (count <= 0 || until > duration + 1e-6)
        throw Error('录屏 ' + asset.id + '（' + el.id + '）裁剪范围超出可用时长');
      // 同一源帧的敏感区域不得从另一份未遮挡副本中恢复。
      const mask = JSON.stringify(masksOf(el).map(m => [m.x / el.w, m.y / el.h, m.w / el.w, m.h / el.h]));
      if (uses.some(use => use.from < until && use.until > from && use.mask !== mask))
        throw Error('录屏 ' + asset.id + ' 的多处引用使用相同素材时间但遮挡不一致，请统一遮挡后导出');
      uses.push({ from, until, mask });
      if (format === 'html') checkVisibility(video, scene, el, first, count, composite);
      const width = Math.ceil(el.w), height = Math.ceil(el.h);
      const prefix = 'clip-' + (index + clips.length) + '-';
      const filters = [
        // 限制原始 PTS，再重采样。不能让临近关键帧或上一片段的图像补入本段。
        "select='gte(t," + from + ")*lt(t," + until + ")'",
        // 让每个工程帧恰好占整数时间单位，避免 1/24 秒先舍入到微秒再向上取整丢帧。
        'settb=1/(' + video.fps + '*10000)', 'setpts=PTS-round(' + (from + first / video.fps - start) + '/TB)',
        'fps=fps=' + video.fps + ':start_time=0:round=up:eof_action=pass',
        'scale=' + width + ':' + height + ':flags=neighbor', 'format=rgb24',
        ...maskFilters(el, width, height),
      ];
      convert([...mediaInput(file), '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-vf', filters.join(','), '-frames:v', String(count), '-c:v', 'png',
        '-start_number', '0', join(dir, prefix + '%d.png')], undefined, '裁切和固化素材 ' + asset.id);
      const frames = [];
      for (let n = 0; n < count; n++) {
        let png;
        try {
          png = readFileSync(join(dir, prefix + n + '.png'));
        } catch {
          throw Error('素材 ' + asset.id + ' 的第 ' + (n + first) + ' 帧不存在，请核对裁剪范围');
        }
        if (png.length < 33 || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height || png[25] !== 2)
          throw Error('素材 ' + asset.id + ' 未生成预期的 RGB 帧');
        // 只有独立 HTML 常驻所有帧。合成任务逐帧读取，避免大素材占满 JS 字符串。
        frames.push(format === 'html' ? pngData(png, asset.id) : prefix + n + '.png');
      }
      const before = video.scenes[video.scenes.indexOf(scene)-1]?.transition;
      const after = scene.transition;
      const head = before && start === scene.start ? Math.ceil((start-before.duration/2)*video.fps-1e-8) : first;
      const tail = after && end === scene.end ? Math.ceil((end+after.duration/2)*video.fps-1e-8) : first+count;
      if (format === 'html' && composite) {
        // The incoming shot uses its first frame before the cut, while
        // the outgoing shot holds its last visible frame after the cut.
        for (let n = head; n < first; n++) composite.add(n);
        for (let n = first + count; n < tail; n++) composite.add(n);
      }
      clips.push({ id: el.id, asset: asset.id, first, frames, head, tail });
      delete el.mask;
      delete el.inPoint;
    }
  }
  return clips;
}
