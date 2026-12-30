// 仅接收服务端选定的内容快照。这里不读取 project.json 或当前编辑状态。
import { randomUUID } from 'node:crypto';
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { check } from './runtime/check.mjs';
import { legacyPlayback } from './runtime/legacy.mjs';
import { assetPath, checksum, runtimeInfo, trustedScript } from './project.mjs';
import { checkPictureLayers, convert, renderMedia, withCanvas } from './export-media.mjs';
import { mixAudio } from './export-audio.mjs';
import { pngData, videoClips } from './export-clips.mjs';
import { videoPage } from './export-player.mjs';

// 只复制绘制所需的标量和坐标。不能递归打包整个工程、审核记录或未选候选。
function fields(source, keys) {
  const result = {};
  for (const key of keys.split(' ')) {
    const value = source[key];
    if (value === undefined) continue;
    if (value && typeof value === 'object' &&
        !(Array.isArray(value) && value.flat().every(n => n === null || Number.isFinite(n))))
      throw Error('导出字段类型无效，' + key);
    result[key] = value;
  }
  return result;
}

function guard(source, acceptsMask = false) {
  if (source.private || source.trim || (source.mask && !acceptsMask) || source.crop || source.redact ||
      source.privacy || source.hidden)
    throw Error('无法安全交付素材 ' + (source.id || '') + '，请先裁切未使用的片段或固化隐私遮挡');
}

function copyKeys(source, target, keys) {
  if (!source.keyframes) return;
  target.keyframes = {};
  for (const key of keys) {
    const points = source.keyframes[key];
    if (points) target.keyframes[key] = points.map(point => fields(point, 'time value fixed'));
  }
}

function snapshot(video, format) {
  guard(video);
  const project = format === 'json';
  const info = project ? ' name locked' : '';
  const result = fields(video, 'width height fps duration audio audioVolume effectsVolume' + (project ? ' runtime' : ''));
  if (video.music) {
    guard(video.music);
    result.music = fields(video.music, 'asset start end inPoint volume fadeIn fadeOut duck');
  }
  if (video.legacy) result.legacy = legacyPlayback(video.legacy);
  if (video.audioClip) result.audioClip = fields(video.audioClip, 'start end inPoint');
  if (project && video.narration) {
    result.narration = fields(video.narration, 'voice rate');
    result.narration.lines = video.narration.lines.map(line => fields(line, 'id text'));
  }
  if (project) result.required = video.required?.filter(id => typeof id === 'string');
  result.scenes = video.scenes.map(scene => {
    guard(scene);
    const copy = fields(scene, 'id start end background' + info);
    if (scene.groups) copy.groups=scene.groups.map(g=>{
      guard(g);
      return {...fields(g,'id'+info),members:[...g.members]};
    });
    if (scene.transition) {
      guard(scene.transition);
      copy.transition=fields(scene.transition,'type direction duration guide source target');
    }
    if (scene.camera) {
      copy.camera = fields(scene.camera, 'x y zoom');
      copyKeys(scene.camera, copy.camera, ['x', 'y', 'zoom']);
    }
    copy.elements = scene.elements.map(item => {
      guard(item, item.type === 'video');
      const element = fields(item, 'id type x y w h anchor start end opacity' + info);
      copyKeys(item, element, globalThis.ReviewPlayer.properties);
      if (item.type === 'video') {
        if (item.mask) {
          const box = mask => fields(mask, 'x y w h');
          element.mask = Array.isArray(item.mask) ? item.mask.map(box) : box(item.mask);
        }
        return { ...element, ...fields(item, 'asset inPoint') };
      }
      if (item.type === 'image') {
        const first = Math.ceil((item.start ?? scene.start) * video.fps) / video.fps;
        if (format === 'html' && first >= (item.end ?? scene.end))
          throw Error('分镜 ' + scene.id + ' 没有可确认的播放帧，无法将图片 ' + item.asset + ' 导出到 HTML');
        if (format === 'html' && !scene.camera && !item.keyframes && (item.w < 1 || item.h < 1 || item.x < 0 || item.y < 0 ||
            item.x + item.w > video.width || item.y + item.h > video.height))
          throw Error('图片 ' + item.asset + '（' + item.id + '）超出画面或不足一像素，请先裁切或调整再导出 HTML');
        return { ...element, asset: item.asset };
      }
      const keys = item.type === 'custom' ? 'component fill' : 'text size weight fill color radius align arrow';
      return { ...element, ...fields(item, keys) };
    });
    return copy;
  });
  if (video.cursor) {
    const cursor = video.cursor;
    guard(cursor);
    result.cursor = fields(cursor, 'id size theme ripple gesture express' + info);
    if (cursor.tag) {
      guard(cursor.tag);
      result.cursor.tag = fields(cursor.tag, 'id text color dx dy start end' + info);
    }
    result.cursor.motions = (cursor.motions || []).map(m => {
      const move = fields(m, 'id type start at duration from to pin arc curve origin span target tilt swing settle grip physics effect landing flight gesture' +
        ' size motion path timing carry heading turnSec minScale fromTiltDeg toTiltDeg maxTiltDeg' + info);
      if (m.via) move.via = m.via.map(point => Array.isArray(point) ? point :
        fields(point, m.type === 'drag' ? 'x y hold' : 'x y at fixed'));
      if (m.bends) move.bends = m.bends.map(bend => fields(bend, 'at from to dx dy'));
      return move;
    });
    result.cursor.clicks = (cursor.clicks || []).map(c => fields(c, 'id at target ripple sound soundOffset fixed' + info));
  }
  result.cues = (video.cues || []).map(cue => {
    guard(cue);
    return fields(cue, 'id start end text' + info + (project ? ' manual' : ''));
  });
  result.assets = [];
  const used = new Map();
  for (const scene of result.scenes) {
    for (const el of scene.elements) if (el.asset) used.set(el.asset, el.type);
  }
  for (const click of result.cursor?.clicks ?? []) if (click.sound) used.set(click.sound, 'audio');
  if (result.audio) used.set(result.audio, 'audio');
  if (result.music) used.set(result.music.asset, 'audio');
  for (const [id, type] of used) {
    const asset = video.assets?.find(item => item.id === id);
    if (!asset || asset.type !== type) throw Error('缺少对应类型的素材 ' + id);
    guard(asset);
    result.assets.push(fields(asset, 'id type path sha256 duration'));
  }
  return result;
}

// 简单静态顶层图片只需检查画幅。其它情况用相同的播放器验证，测试页不带素材原件。
function needsLayerCheck(video) {
  return video.scenes.some(scene => scene.elements.some((el, i) => el.type === 'image' && (
    i < scene.elements.length - 1 || scene.groups || video.scenes.some(s=>s.transition) || video.cursor || scene.camera || el.keyframes || el.opacity !== undefined ||
    video.cues.some(c => c.start < scene.end && c.end > scene.start)
  )));
}

function assetBytes(root, asset) {
  if (!/^[a-f0-9]{64}$/.test(asset.sha256))
    throw Error('缺少原件摘要，无法核实素材 ' + asset.id + '，请先确认对应版本的文件');
  const data = readFileSync(assetPath(root, asset.path));
  if (asset.sha256 !== checksum(data))
    throw Error('素材内容已变化，请恢复当前版本对应的文件 ' + asset.id);
  return data;
}

// 仅打包用到的图像像素和混合音轨。不直接内嵌带有附加数据的原文件。
function prepareAssets(root, dir, video, format, composite) {
  const pictures = Object.create(null);
  const clips = [];
  const usesBySource = new Map();
  const sources = new Map();
  for (const asset of video.assets) {
    const path = asset.path;
    if (asset.type === 'image') {
      if (!/\.(?:png|jpg|jpeg|webp)$/i.test(path)) throw Error('当前导出只支持静态 PNG、JPEG、WebP 图像');
      const png = convert(['-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-map_metadata', '-1',
        '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], assetBytes(root, asset));
      if (!png.length) throw Error('图片无法解码 ' + asset.id);
      pictures[asset.id] = pngData(png, asset.id);
    } else if (asset.type === 'video') {
      const file = join(dir, 'video-' + clips.length + '.source');
      const bytes = assetBytes(root, asset);
      const key = asset.sha256;
      if (!usesBySource.has(key)) usesBySource.set(key, []);
      writeFileSync(file, bytes);
      clips.push(...videoClips(dir, file, video, asset, format, clips.length, usesBySource.get(key), composite));
    } else if (format !== 'png') {
      if (!/\.(?:mp3|wav|m4a|ogg|aac|flac)$/i.test(path)) throw Error('当前配音格式不受支持');
      const source = join(dir, 'input-' + sources.size + '.audio');
      writeFileSync(source, assetBytes(root, asset));
      sources.set(asset.id, source);
    }
  }
  const audioFile = sources.size ? mixAudio(dir, video, sources) : undefined;
  const audio = format === 'html' && audioFile
    ? 'data:audio/wav;base64,' + readFileSync(audioFile).toString('base64') : undefined;
  delete video.assets;
  delete video.audioClip;
  return { pictures, clips, audio, audioFile };
}

// A standalone viewer must never contain an extractable copy of a
// recording hidden by a transition or a dragged object. Bake only these
// scene frames. The cursor and switchable subtitles are drawn just once.
async function composeClips(dir, runtime, video, pictures, clips, frames, title, onProgress) {
  if (!frames.size) return;
  const composites = Object.create(null);
  const source = videoPage(runtime, {video,pictures,clips,sceneOnly:true}, title);
  const ordered = [...frames].sort((a,b)=>a-b);
  await withCanvas(dir, source, async capture => {
    for (const [index,n] of ordered.entries()) {
      const image = await capture(n);
      if (image.readUInt32BE(16) !== video.width || image.readUInt32BE(20) !== video.height)
        throw Error('未生成预期的录屏合成帧');
      composites[n]=pngData(image,'合成画面 '+n);
      if (index%10===0) onProgress?.(22+Math.floor(68*index/ordered.length),'正在固化录屏转场');
    }
  });
  for (const clip of clips) {
    for (let n=0;n<clip.frames.length;n++) if (frames.has(clip.first+n)) clip.frames[n]=null;
  }
  return composites;
}

function timestamp(seconds) {
  const ms = Math.round(seconds * 1000);
  const pair = n => String(Math.floor(n)).padStart(2, '0');
  return [pair(ms / 3600000), pair(ms / 60000 % 60), pair(ms / 1000 % 60)].join(':') +
    ',' + String(ms % 1000).padStart(3, '0');
}

export async function exportVideo(root, video, { format, preview = false, version, name, time = 0, onProgress }) {
  if (!['html', 'mp4', 'png', 'srt', 'json', 'wav'].includes(format)) throw Error('不支持的导出格式');
  if (!Number.isSafeInteger(version) || version < 1 || !Number.isFinite(time)) throw Error('版本号或时间无效');
  root = realpathSync(root);
  const report = check(video, root);
  if (!report.ok) throw Error('工程未通过交付检查，' + report.errors.join('，'));
  const copy = snapshot(structuredClone(video), format);
  onProgress?.(5, '已检查导出内容');
  const title = (name || '视频').replace(/[^a-zA-Z0-9\u3400-\u9fff_-]+/g, '_').slice(0, 48)
    + '-' + (preview ? '预览稿' : '正式版') + 'V' + version;
  const base = join(root, 'exports');
  if (!lstatSync(base, { throwIfNoEntry: false })) mkdirSync(base);
  if (!lstatSync(base).isDirectory()) throw Error('导出目录无效');
  const target = join(base, title + '-' + randomUUID().slice(0, 12) + '.' + format);
  const dir = mkdtempSync(join(base, '.render-'));
  const output = join(dir, 'output.' + format);
  try {
    if (format === 'json') {
      for (const asset of copy.assets) assetBytes(root, asset);
      writeFileSync(output, JSON.stringify(copy, null, 2) + '\n');
    } else if (format === 'wav') {
      copy.assets = copy.assets.filter(a => a.type === 'audio');
      if (!copy.assets.length) throw Error('工程没有配音、音乐或点击音效');
      const { audioFile } = prepareAssets(root, dir, copy, format);
      renameSync(audioFile, output);
    } else if (format === 'srt') {
      const lines = copy.cues.map((cue, index) => [
        index + 1, timestamp(cue.start) + ' --> ' + timestamp(cue.end), cue.text, '',
      ].join('\n'));
      writeFileSync(output, lines.join('\n'));
    } else {
      const { names, old } = runtimeInfo(root, video);
      if (old && (copy.assets.some(asset => asset.type === 'video') || copy.scenes.some(scene => scene.camera)))
        throw Error('当前运行库不能绘制视频素材或运镜，请先迁移到兼容的运行库');
      const runtime = names.map(file => trustedScript(root, file, video).toString('utf8'));
      const composite = new Set();
      const { pictures, clips, audio, audioFile } = prepareAssets(root, dir, copy, format, composite);
      onProgress?.(20, '已处理素材');
      if (format === 'html' && needsLayerCheck(copy))
        await checkPictureLayers(dir, videoPage(runtime, { video: copy, pictures: {} }, title));
      const packed = format === 'html' ? clips : clips.map(({ id, asset, first }) => ({ id, asset, first, frames: [] }));
      const composites=await composeClips(dir,runtime,copy,pictures,clips,composite,title,onProgress);
      const html = videoPage(runtime, { video: copy, pictures, clips: packed, audio, composites }, title);
      if (format === 'html') writeFileSync(output, html);
      else await renderMedia(dir, output, html, copy, format, time, audioFile, onProgress, clips);
    }
    if (realpathSync(base) !== base) throw Error('导出目录已变化');
    renameSync(output, target);
    return target;
  } catch (error) {
    if (format === 'html' && (error.code === 'ERR_STRING_TOO_LONG' || error.message === 'Invalid string length'))
      throw Error('独立 HTML 体积超出单文件生成限制，请缩短录屏片段或选择 MP4');
    throw error;
  } finally {
    if (dirname(dir) === base && realpathSync(base) === base)
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
