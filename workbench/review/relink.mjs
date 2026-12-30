// 只恢复所选版本记录的原件。浏览器传来的名字只供比对，不参与构造写入路径。
import { randomUUID } from 'node:crypto';
import {
  linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { check, checksum } from './runtime/check.mjs';
import { requireFullEdit, runtimeInfo } from './project.mjs';
import { ensure } from './store-io.mjs';
import { convert, mediaInput, probe } from './export-media.mjs';

const stat = file => lstatSync(file, { throwIfNoEntry: false });
const validPart = s => s && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(s) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s);

function destination(root, path, create = false) {
  ensure(typeof path === 'string' && /^(assets|audio)\//.test(path), '素材应在工程 assets/ 或 audio/ 目录中');
  const parts = path.split('/');
  ensure(parts.every(validPart), '素材路径无效');
  const name = parts.pop();
  let dir = realpathSync(root);
  for (const part of parts) {
    dir = join(dir, part);
    const info = stat(dir);
    if (info) ensure(info.isDirectory() && !info.isSymbolicLink(), '素材目录包含链接或文件');
    else if (create) mkdirSync(dir);
  }
  return join(dir, name);
}

function references(video, id) {
  const clip = video.audioClip ?? { start: 0, end: video.duration };
  const sounds = (video.cursor?.clicks ?? []).filter(c => c.sound === id)
    .map(c => globalThis.ReviewPlayer.eventTime(c.at, video.fps) + (c.soundOffset ?? 0));
  return video.scenes.filter(scene => scene.elements.some(e => e.asset === id) ||
    (video.audio === id && scene.start < clip.end && scene.end > clip.start) ||
    (video.music?.asset === id && scene.start < video.music.end && scene.end > video.music.start) ||
    sounds.some(t => t >= scene.start && t < scene.end)).map(scene => scene.id);
}

function inspect(root, asset) {
  try {
    const path = destination(root, asset.path);
    const info = stat(path);
    if (info && (!info.isFile() || info.isSymbolicLink())) return ['conflict', '原路径为链接或非普通文件'];
    if (!/^[0-9a-f]{64}$/.test(asset.sha256)) return ['unverified', '版本没有可核实的 SHA-256，需人工核对'];
    if (!info) return ['missing', '素材文件缺失'];
    if (checksum(readFileSync(path)) !== asset.sha256) return ['conflict', '原路径已有不同内容，已保留该文件'];
  } catch (error) {
    return ['conflict', error.code ? '无法读取原路径，请核对目录和访问权限' : error.message];
  }
}

export function findMissing(root, video) {
  const missing = [];
  for (const asset of video.assets ?? []) {
    const issue = inspect(root, asset);
    if (issue) missing.push({ id: asset.id, path: asset.path, scenes: references(video, asset.id), reason: issue[1] });
  }
  return missing;
}

function* directory(root, prefix = '') {
  const dirs = [prefix];
  while (dirs.length) {
    const relative = dirs.pop();
    const path = join(root, relative);
    const info = stat(path);
    if (!info?.isDirectory() || info.isSymbolicLink()) continue;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !validPart(entry.name)) continue;
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) dirs.push(name);
      else if (entry.isFile()) {
        const read = () => {
          const file = join(root, name);
          ensure(stat(file)?.isFile() && realpathSync(file) === file, '候选素材路径已经变化，请重新查找');
          return readFileSync(file);
        };
        yield { name, read };
      }
    }
  }
}

function uploaded({ name, data }) {
  ensure(typeof name === 'string' && name.split('/').every(validPart), '候选文件名无效');
  ensure(typeof data === 'string' && data.length > 0 && data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data), '候选素材需要完整的 base64 数据');
  return { name, read: () => Buffer.from(data, 'base64') };
}

function candidates(files) {
  if (Array.isArray(files)) return files.map(uploaded);
  ensure(typeof files === 'string' && files.trim(), '请指定素材目录或选择本地文件');
  const dir = resolve(files);
  ensure(stat(dir)?.isDirectory() && !stat(dir).isSymbolicLink(), '素材目录不存在或为链接');
  return directory(realpathSync(dir));
}

function scan(entries, rows) {
  for (const entry of entries) {
    const hash = checksum(entry.read());
    for (const row of rows) {
      if (row.asset.sha256 === hash) row.matches.push(entry);
      else if (basename(row.asset.path).toLowerCase() === basename(entry.name).toLowerCase())
        row.different.push(entry.name);
    }
  }
}

function restore(root, asset, data) {
  ensure(checksum(data) === asset.sha256, '候选素材已经变化，请重新查找');
  const file = destination(root, asset.path, true);
  // 先持久化，再以不覆盖目标的方式发布。并发出现的同名文件也不能覆盖。
  const temp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, data, { flag: 'wx', flush: true });
  try {
    linkSync(temp, file);
  } finally {
    unlinkSync(temp);
  }
}

export function relink(root, video, files = [], { apply = false } = {}) {
  ensure(typeof apply === 'boolean', '请明确是否确认恢复');
  root = realpathSync(root);
  const rows = [];
  for (const asset of video.assets ?? []) {
    const issue = inspect(root, asset);
    if (!issue) continue;
    const [status, reason] = issue;
    const item = { id: asset.id, path: asset.path, scenes: references(video, asset.id), status, reason, candidates: [] };
    rows.push({ asset, item, matches: [], different: [] });
  }
  const missing = rows.filter(r => r.item.status === 'missing');
  if (missing.length) {
    for (const folder of ['assets', 'audio']) scan(directory(root, folder), missing);
    const unmatched = missing.filter(r => !r.matches.length);
    if (unmatched.length) scan(candidates(files), unmatched);
  }
  const restored = [];
  for (const { item, asset, matches, different } of missing) {
    item.candidates = [...matches.map(x => x.name), ...different];
    if (matches.length > 1) {
      item.status = 'ambiguous';
      item.reason = '多个候选与原件内容相同，请单独选择其中一份核对';
    } else if (different.length) {
      item.status = 'conflict';
      item.reason = '存在同名但内容不同的候选，未替换原件';
    } else if (matches.length) {
      item.match = matches[0].name;
      item.status = 'matched';
      item.reason = '内容与原件一致，等待确认恢复';
      if (apply) {
        restore(root, asset, matches[0].read());
        item.status = 'restored';
        item.reason = '已恢复原件';
        restored.push(item.id);
      }
    }
  }
  return { items: rows.map(row => row.item), restored };
}

const extensions = {
  image: ['.png', '.jpg', '.jpeg', '.webp'],
  audio: ['.mp3', '.wav', '.m4a', '.ogg', '.aac', '.flac'],
  video: ['.mp4', '.webm', '.mov', '.m4v', '.mkv'],
};

function verifyReplacement(file, asset, data, ext) {
  if (asset.type === 'image') {
    const codec = ext === '.jpg' || ext === '.jpeg' ? 'mjpeg' : ext.slice(1);
    const frame = convert(['-f', 'image2pipe', '-vcodec', codec, '-i', 'pipe:0', '-frames:v', '1',
      '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], data, '解码替换图片');
    ensure(frame.length > 32, '替换图片无法解码');
    return;
  }
  const info = probe(file);
  const tracks = info.streams.filter(s => s.codec_type === asset.type);
  ensure(tracks.length === 1 && (asset.type === 'video' || info.streams.length === 1),
    '新素材没有对应的单条媒体流，请检查类型');
  asset.duration = Number(tracks[0].duration ?? info.format.duration);
  ensure(Number.isFinite(asset.duration) && asset.duration > 0, '无法核实替换素材时长');
  const stream = asset.type === 'audio' ? '0:a:0' : '0:v:0';
  convert([...mediaInput(file), '-map', stream, '-f', 'null', '-'], undefined, '解码替换素材');
}

// Decode the selected portion to a local audio-only copy. A file name from the
// browser is never used as a path. Undo and old versions keep the previous track.
export function prepareMusic(root, video, file) {
  requireFullEdit(root, video);
  ensure(runtimeInfo(root, video).studio, '导入背景音乐需要升级副本');
  const upload = uploaded(file ?? {});
  ensure(extensions.audio.includes(extname(upload.name).toLowerCase()), '请选择音频文件');
  const input = destination(root, 'audio/' + randomUUID() + '.input', true);
  const output = input + '.wav';
  writeFileSync(input, upload.read(), { flag: 'wx' });
  try {
    const { streams } = probe(input);
    ensure(streams.length === 1 && streams[0].codec_type === 'audio', '请选择仅含一条音轨的音乐文件');
    convert([...mediaInput(input), '-map', '0:a:0', '-map_metadata', '-1', '-t', String(video.duration),
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', '-n', output], undefined, '导入背景音乐');
    const duration = Number(probe(output).streams[0].duration);
    ensure(Number.isFinite(duration) && duration >= 1 / video.fps, '背景音乐长度不足一帧');
    const sha256 = checksum(readFileSync(output));
    const asset = { id: 'music-' + sha256, type: 'audio', path: 'audio/' + sha256 + '.wav', sha256, duration };
    const next = structuredClone(video);
    next.assets ??= [];
    const prior = next.assets.find(a => a.id === asset.id);
    if (prior) ensure(prior.type === 'audio' && prior.sha256 === sha256 && prior.path === asset.path, '音乐素材标识冲突');
    else next.assets.push(asset);
    const end = Math.min(duration, next.duration);
    const fadeIn = Math.min(next.music?.fadeIn ?? .12, end / 3);
    next.music = {
      asset: asset.id, start: 0, end, inPoint: 0, volume: next.music?.volume ?? .35,
      fadeIn, fadeOut: Math.min(next.music?.fadeOut ?? .8, end - fadeIn),
      duck: next.music?.duck ?? !!next.audio,
    };
    const report = check(next);
    ensure(report.ok, '背景音乐无法导入，' + report.errors.join('，'));
    const target = destination(root, asset.path);
    const info = stat(target);
    if (info) ensure(info.isFile() && checksum(readFileSync(target)) === sha256, '音乐素材文件已被占用');
    else linkSync(output, target);
    return next;
  } finally {
    unlinkSync(input);
    if (stat(output)) unlinkSync(output);
  }
}

// 显式采用不同内容时只给出新的草稿。调用方负责按版本和手调权限保存。
export function adoptReplacement(root, video, id, file) {
  requireFullEdit(root, video);
  const original = video.assets?.find(asset => asset.id === id);
  ensure(original && !original.locked, '原素材不存在或已锁定');
  const upload = uploaded(file);
  const ext = extname(upload.name).toLowerCase();
  const type = original.type;
  ensure(extensions[type]?.includes(ext), '新素材必须与原素材类型一致');
  const data = upload.read(), sha256 = checksum(data);
  ensure(sha256 !== original.sha256, '内容属于原件，请使用恢复原件');
  const path = (type === 'audio' ? 'audio/' : 'assets/') + sha256 + ext;
  const asset = { id: 'replacement-' + sha256, path, type, sha256 };
  const next = structuredClone(video);
  next.assets = next.assets.filter(a => a.id !== id);
  const existing = next.assets.find(a => a.id === asset.id);
  if (existing) ensure(existing.sha256 === sha256 && existing.path === path && existing.type === type,
    '新素材标识与工程已有内容冲突');
  else next.assets.push(asset);
  if (next.audio === id) next.audio = asset.id;
  if (next.music?.asset === id) next.music.asset = asset.id;
  for (const scene of next.scenes) {
    for (const el of scene.elements) {
      if (el.asset !== id) continue;
      ensure(!scene.locked && !el.locked, '请先解锁引用该素材的图层 ' + el.id);
      el.asset = asset.id;
    }
  }
  for (const click of next.cursor?.clicks ?? []) {
    if (click.sound !== id) continue;
    ensure(!next.cursor.locked && !click.locked, '请先解锁引用该音效的指针或点击');
    click.sound = asset.id;
  }
  const target = destination(root, path, true);
  const temp = target + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, data, { flag: 'wx', flush: true });
  try {
    verifyReplacement(temp, asset, data, ext);
    const report = check(next);
    ensure(report.ok, '替换素材不符合当前工程，' + report.errors.join('，'));
    if (stat(target)) {
      ensure(stat(target).isFile() && checksum(readFileSync(target)) === sha256, '新素材路径已被其他内容占用');
    } else linkSync(temp, target);
  } finally {
    unlinkSync(temp);
  }
  return next;
}
