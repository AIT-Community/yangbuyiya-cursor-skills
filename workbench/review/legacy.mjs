// Import only the built-in creator profile. Archive old files as evidence,
// never as executable runtime. The normal project initializer pins the trusted
// scripts and creates a distinct version history and asset directory.
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { initProject, json, scripts } from './project.mjs';
import { legacyPlayback } from './runtime/legacy.mjs';
import { check } from './runtime/check.mjs';

export function legacyVideo(cfg, { fixRelease = false } = {}) {
  if (cfg?.format || cfg?.scenes || !cfg?.layout || !Array.isArray(cfg.motions))
    throw Error('请选择旧版工作台的 project.json 或导出的旧版 JSON');
  const { width, height, fps, duration } = cfg;
  const legacy = legacyPlayback({ ...cfg, type: 'creator-profile', fixRelease });
  if (!['BTN', 'PROFILE', 'JAVA', 'GRAB', 'CLOSING'].every(key => legacy.layout[key]))
    throw Error('无法识别旧版创作者档案布局，请保留原场景和源码');
  if (cfg.cues !== undefined && !Array.isArray(cfg.cues)) throw Error('旧版字幕列表无效');
  const cues = (cfg.cues ?? []).map(({ id, start, end, text }, i) =>
    ({ id: id ?? 'legacy-cue-' + (i + 1), start, end, text }));
  const video = { width, height, fps, duration, legacy, cues, assets: [], required: [],
    scenes: [{ id: 'legacy', name: '旧版画面', start: 0, end: duration, elements: [] }] };
  const report = check(video);
  if (!report.ok) throw Error(report.errors.join('，'));
  return video;
}

function archive(source, destination) {
  const info = lstatSync(source);
  if (info.isFile()) return copyFileSync(source, destination);
  if (!info.isDirectory()) throw Error('无法归档链接或特殊文件 ' + basename(source));
  mkdirSync(destination);
  for (const child of readdirSync(source)) archive(join(source, child), join(destination, child));
}

export function migrateLegacy(parent, name, file, { fixRelease = false, audio, draft } = {}) {
  const input = realpathSync(file);
  const source = lstatSync(input).isDirectory() ? join(input, 'project.json') : input;
  const home = dirname(source);
  if (!lstatSync(source).isFile()) throw Error('请选择旧版工程 JSON 文件');
  const disk = json(source);
  const selected = typeof draft === 'string' ? json(draft) : draft;
  const video = legacyVideo(selected ?? disk, { fixRelease });
  const runtime = ['scene.js', 'motion.js', 'runtime.bundle.js'];
  const known = runtime.filter(key => existsSync(join(home, key)));
  for (const key of known) {
    const path = join(home, key);
    if (!lstatSync(path).isFile() || !readFileSync(path).equals(readFileSync(scripts[key])))
      throw Error('旧版 ' + key + ' 包含未知定制或版本不匹配，已保留原工程，请使用原运行库');
  }
  const complete = known.length === runtime.length;
  if (known.length && !complete) throw Error('旧版运行库不完整，请找回匹配的场景、轨迹和运行库文件');
  mkdirSync(parent, { recursive: true });
  const base = realpathSync(parent);
  const stage = mkdtempSync(join(base, '.legacy-'));
  const backup = join(stage, 'legacy-source');
  try {
    mkdirSync(backup);
    archive(source, join(backup, basename(source)));
    if (selected) writeFileSync(join(backup, 'selected-draft.json'), JSON.stringify(selected), { flag: 'wx' });
    if (complete) {
      const files = [...runtime, 'index.html', 'template.html', 'project.json', 'build.mjs',
        'server.mjs', 'sketch.js', 'trajectory.js', 'verify.mjs', 'verify-route.mjs', 'exports', 'assets', 'audio'];
      for (const file of files) {
        const src = join(home, file);
        if (!existsSync(src) || src === source) continue;
        if (base === src || base.startsWith(src + (process.platform === 'win32' ? '\\' : '/')))
          throw Error('迁移目标不能位于待归档的 ' + file + ' 目录内');
        archive(src, join(backup, file));
      }
    }
    // Old narration.mp3 was a reusable filename. Only attach a recording
    // explicitly selected for this specific source. Everything else stays archived.
    if (audio) {
      const recording = resolve(audio);
      const path = 'audio/legacy' + extname(recording).toLowerCase();
      if (!lstatSync(recording).isFile()) throw Error('旧版配音文件无效');
      mkdirSync(join(stage, 'audio'));
      copyFileSync(recording, join(stage, path));
      video.audio = 'legacy-voice';
      video.assets.push({ id: video.audio, type: 'audio', path });
    }
    const project = join(stage, 'video.json');
    writeFileSync(project, JSON.stringify(video));
    const root = initProject(base, name, project);
    renameSync(backup, join(root, 'legacy-source'));
    return root;
  } finally {
    if (dirname(stage) === base) rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
